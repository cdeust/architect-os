import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_SESSION_PROVIDER,
  localStageCommit,
  parseStepPolicy,
  pendingPlanCommit,
  readPlanningPolicy,
  recordLocalStage,
  verifyLocalStage,
  type LocalReview,
} from '@architect-os/sandbox';
import { hasAdmittedRun } from '@architect-os/sandbox/runtime-context';
import { privateStateDirectory } from '@architect-os/sandbox/state-journal';
import {
  defineGrounding,
  parsePlanPolicy,
  type DefineGrounding,
  specHostAnswer,
  type SpecHostJournal,
  specPlanningConfig,
  type SpecPlanningConfig,
} from '@architect-os/contracts';
import {
  actionDigest,
  driveHostedDefine,
  driveHostedPlan,
  driveSpec,
  type SpecHost,
} from './application/drive-spec.js';
import type { HostedPlanSource } from './application/hosted-stage.js';
import {
  hostedRequest,
  type DefineDecision,
  type DefineSettings,
  type IntentReader,
} from './infrastructure/hosted-request.js';
import type { ClaudeModelDispatcher } from './domain/dispatcher.js';
import { openPlanningJournal } from './infrastructure/planning-journal.js';
import { confirmIntent, verifyIntent, type IntentTerminal } from './infrastructure/intent-decision.js';
import { withPlanningSpec } from './infrastructure/prd-gen.js';
import { localDecisions } from './infrastructure/local-decisions.js';

export type { ClaudeModelDispatcher } from './domain/dispatcher.js';

/** The private folder of a planning session under the admitted runtime root: its journal, `define.json` and `reviewed-plan.json`. */
export const planningDirectory = (session: string) =>
  privateStateDirectory(process.env.ARCHITECT_OS_RUNTIME_ROOT!, ['spec-planning', session]);

/**
 * Refuses a run outside an admitted runtime (`RUNTIME_ENTRY_REQUIRED`) and a session name that is not one plain
 * component (`SPEC_SESSION_INVALID`), before anything is written under the runtime root.
 */
export function admittedSession(session: string): void {
  if (!hasAdmittedRun(process.env)) throw Error('RUNTIME_ENTRY_REQUIRED');
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(session)) throw Error('SPEC_SESSION_INVALID');
}

export async function runSpecPlanning(
  node: string,
  specRoot: string,
  session: string,
  request: unknown,
  model: ClaudeModelDispatcher,
  resume: boolean,
  operatorAnswer?: unknown,
  terminal: IntentTerminal = process,
) {
  admittedSession(session);
  const config = specPlanningConfig.parse(request);
  const answer = operatorAnswer === undefined ? undefined : specHostAnswer.parse(operatorAnswer);
  return withSession(node, specRoot, session, config, model, (host) =>
    driveSpec(
      { ...host, verifyIntent: () => confirmIntent(config, resume, terminal) },
      config,
      resume,
      answer,
    ),
  );
}

/** The launcher pins both producers. Only committed bytes enter the Codebase sandbox. */
export interface WorkstationGrounding {
  readonly policy: unknown;
  readonly reviewPull?: LocalReview;
  readonly resumeReviewed?: boolean;
  pages?: {
    specificationPage(define: string, review: string): string;
    planPage(define: string, proposal: string, policy: string): string;
  };
  observe(feature: string): Promise<DefineGrounding>;
  check(): void;
}

function workstationPolicy(config: SpecPlanningConfig, raw: unknown) {
  let policy: ReturnType<typeof parsePlanPolicy>;
  let step: ReturnType<typeof parseStepPolicy>;
  try {
    policy = parsePlanPolicy(raw);
    step = parseStepPolicy(policy.step);
  } catch {
    throw Error('SPEC_GROUNDING_POLICY_INVALID');
  }
  const provider = config.drafter.route.provider;
  if (
    policy.grounding ||
    config.reviewer.route.provider !== provider ||
    (config.panel_reviewer && config.panel_reviewer.route.provider !== provider) ||
    (step.freshInputs?.enabled && provider !== DEFAULT_SESSION_PROVIDER) ||
    [step.build, ...step.reviews, ...step.scouts].some(
      (role) => (('provider' in role && role.provider) || DEFAULT_SESSION_PROVIDER) !== provider,
    )
  )
    throw Error('SPEC_GROUNDING_POLICY_INVALID');
  return policy;
}

/** Only a completed journal is eligible. Never repeat a submission or reserve another turn. */
function completedStage(host: SpecHost, state: SpecHostJournal): SpecHost {
  const refuse = (): never => {
    throw Error('SPEC_RUN_JOURNAL_MISMATCH');
  };
  const last = state.history.at(-1);
  if (
    state.history.slice(0, -1).some((entry) => entry.phase !== 'acknowledged') ||
    last?.phase !== 'pending' ||
    last.action.kind !== 'done' ||
    last.action.outcome.status !== 'passed' ||
    last.reservations.length ||
    last.receipts.length ||
    last.result
  )
    refuse();
  return {
    load: () => state,
    readPolicy: host.readPolicy,
    readArtifact: host.readArtifact,
    writeArtifact(name, text) {
      if (!Buffer.from(host.readArtifact(name)).equals(Buffer.from(text)))
        throw Error('SPEC_ARTIFACT_CONFLICT');
    },
    call: refuse,
    checkStartup: refuse,
    save: refuse,
    authorize: refuse,
    invoke: refuse,
  };
}

// The producer can expire its transient run while GitHub is still judging the page. Only
// the already committed handoff and review are eligible. No producer RPC on this path.
function completedDefine(host: SpecHost, home: string, state: SpecHostJournal): SpecHost {
  return {
    ...completedStage(host, state),
    readCommittedDefine() {
      const read = (name: string) => Buffer.from(host.readArtifact(name)).toString('utf8');
      const define = read('define.json');
      const review = read('define-review.json');
      verifyLocalStage(
        home,
        'spec',
        { 'spec.md': read('spec.md'), 'define.json': define, 'define-review.json': review },
        localStageCommit(home, 'intent'),
        localStageCommit(home, 'spec'),
      );
      return { define, review };
    },
  };
}

/** Even a proposal with the same files needs its own decision. */
export function requirePendingRevision(home: string, commit: string): void {
  if (pendingPlanCommit(home) !== commit) throw Error('LOCAL_STAGE_INVALID');
}

/** Recheck the proposed revision on both sides of the remote reviews. The sealed page may
 * predate a clarification displayed by the Plan command, but its original bytes must survive. */
export function retainedPlan(journal: ReturnType<typeof openPlanningJournal>) {
  const { home } = journal;
  const commit = pendingPlanCommit(home);
  const spec = localStageCommit(home, 'spec');
  const read = (file: string) => journal.readArtifact(file).toString('utf8');
  const files = {
    'plan.md': read('plan.md'),
    'reviewed-plan.json': read('reviewed-plan.json'),
    'grounded-policy.json': read('grounded-policy.json'),
  };
  const verify = () => {
    for (const [file, text] of Object.entries(files))
      if (!journal.readArtifact(file).equals(Buffer.from(text))) throw Error('SPEC_ARTIFACT_CONFLICT');
    verifyLocalStage(home, 'plan', files, spec, commit);
    requirePendingRevision(home, commit);
  };
  verify();
  return {
    async review(approveSpec: () => Promise<{ verify(): unknown } | undefined>) {
      verify();
      const approved = await approveSpec();
      if (!approved) throw Error('SPEC_REVIEW_PULL_REFUSED');
      approved.verify();
      verify();
    },
    host(next: SpecHost) {
      const state = next.load();
      const proposal = files['reviewed-plan.json'];
      if (!state || !proposal.endsWith('\n')) throw Error('SPEC_RUN_JOURNAL_MISMATCH');
      return {
        ...completedStage(next, state),
        readCommittedPlan: () => proposal.slice(0, -1),
      };
    },
  };
}

/** The producer lease ends before the Plan command starts. Hold a new one through the
 * GitHub decision so a second launcher cannot wait on the same review and start another Build. */
export async function withPendingPlanReview(session: string, approve: () => Promise<number>) {
  admittedSession(session);
  const journal = openPlanningJournal(planningDirectory(session));
  try {
    pendingPlanCommit(journal.home);
    return await approve();
  } finally {
    journal.release();
  }
}

/** One local request and quota, separate human decisions and independent producer homes. */
export async function runGroundedPlanning(
  node: string,
  specRoot: string,
  session: string,
  config: SpecPlanningConfig,
  model: ClaudeModelDispatcher,
  terminal: IntentTerminal,
  grounding: WorkstationGrounding,
) {
  admittedSession(session);
  const target = config.policy_source;
  if (!target || !config.intent_source || !config.prd_context) throw Error('SPEC_DEFINE_INPUT_REQUIRED');
  const policy = workstationPolicy(config, grounding.policy);
  grounding.check();
  return withSession(
    node,
    specRoot,
    session,
    config,
    model,
    async (host, journal) => {
      const local = config.drafter.route.provider === 'openai';
      const pages = local ? grounding.pages : undefined;
      if (local && !pages) throw Error('SPEC_LOCAL_PAGES_REQUIRED');
      const existing = local && grounding.reviewPull ? journal.load() : undefined;
      if (grounding.resumeReviewed && !existing) throw Error('SPEC_RUN_JOURNAL_MISMATCH');
      if (existing) {
        const planStarted = !!lstatSync(join(journal.home, 'plan'), { throwIfNoEntry: false });
        if (planStarted !== !!grounding.resumeReviewed) throw Error('SPEC_RUN_JOURNAL_MISMATCH');
      }
      const producer = existing ? completedDefine(host, journal.home, existing) : host;
      const retained = grounding.resumeReviewed ? retainedPlan(journal) : undefined;
      const resumeDefine = Boolean(existing);
      const decisions =
        pages && localDecisions(journal, config, terminal, grounding.reviewPull, resumeDefine);
      const result = await driveHostedDefine(
        {
          ...producer,
          verifyIntent: decisions?.confirm ?? (() => confirmIntent(config, false, terminal)),
          readGrounding: async (feature) => {
            const packet = defineGrounding.parse(await grounding.observe(feature));
            if (!packet.matched_symbols.length) throw Error('SPEC_GROUNDING_EMPTY');
            grounding.check();
            verifyIntent(config);
            producer.writeArtifact('grounding.json', JSON.stringify(packet));
            return packet;
          },
        },
        config,
        resumeDefine,
      );
      if (result.status !== 'define_reviewed') return result;
      const state = existing ?? journal.load()!;
      const digest = state.define_grounding_sha256;
      const packet = defineGrounding.parse(JSON.parse(journal.readArtifact('grounding.json').toString()));
      if (digest !== actionDigest(packet)) throw Error('SPEC_GROUNDING_JOURNAL_MISMATCH');
      producer.writeArtifact('define.json', result.define);
      producer.writeArtifact('define-review.json', result.review);
      grounding.check();
      const approveSpec = async () => {
        const decision = await decisions?.specification(
          pages!.specificationPage(result.define, result.review),
          result.define,
          result.review,
        );
        if (decision) grounding.check();
        return decision;
      };
      // Validate every retained source and receipt before contacting the forge. A new Plan
      // always waits for Spec approval before contacting its producer.
      const decision = retained ? undefined : await approveSpec();
      const plan = await withSession(
        node,
        specRoot,
        session,
        config,
        model,
        (next) =>
          driveHostedPlan(
            {
              ...(retained ? retained.host(next) : next),
              verifyIntent: async () => (decision ? decision.verify() : verifyIntent(config)),
              priorReservations: state.history.flatMap((entry) => entry.reservations),
            },
            config,
            result,
            !!retained,
            undefined,
            digest,
          ),
        'plan',
        join(journal.home, 'plan'),
      );
      if (plan.status !== 'plan_reviewed') return plan;
      grounding.check();
      if (decision) decision.verify();
      else verifyIntent(config);
      const reviewed_plan_sha256 = createHash('sha256').update(plan.reviewed_plan).digest('hex');
      const evidence = {
        packet,
        define_review_v1: result.review,
        reviewed_plan_sha256,
        target_sha256: target.proof.target_sha256,
      };
      const grounded = JSON.stringify({ ...policy, grounding: evidence }, null, 2) + '\n';
      const files = { 'reviewed-plan.json': plan.reviewed_plan, 'grounded-policy.json': grounded };
      for (const [name, text] of Object.entries(files))
        (retained ? producer : journal).writeArtifact(name, text);
      if (retained) await retained.review(approveSpec);
      else if (decision) {
        const page = pages!.planPage(result.define, plan.reviewed_plan, grounded);
        journal.writeArtifact('plan.md', page);
        const commit = recordLocalStage(journal.home, 'plan', { ...files, 'plan.md': page }, decision.spec);
        if (!grounding.reviewPull)
          terminal.stderr.write(
            '\nReviewed Plan commit: ' + commit + '\nRead the Plan and run plan-approve separately.\n',
          );
      }
      return {
        status: 'reviewed' as const,
        run_id: plan.run_id,
        transport_run_id: plan.transport_run_id,
        step: plan.step,
        define_grounding_sha256: digest,
        policy: join(journal.home, 'grounded-policy.json'),
      };
    },
    'define',
  );
}

/** The trusted job supplies the decision and settings separately. There is no terminal or interactive resume. */
export async function runHostedDefine(
  node: string,
  specRoot: string,
  session: string,
  decision: DefineDecision,
  reader: IntentReader,
  settings: DefineSettings,
  model: ClaudeModelDispatcher,
) {
  return runHosted(node, specRoot, session, decision, reader, settings, model, 'define');
}

/** Only this admitted job can explicitly reread the projection after a completed Plan review. */
export async function runHostedPlan(
  node: string,
  specRoot: string,
  session: string,
  decision: DefineDecision,
  reader: IntentReader,
  settings: DefineSettings,
  model: ClaudeModelDispatcher,
  { define, review }: HostedPlanSource,
  mode: 'start' | 'resume_projection' = 'start',
) {
  if (mode !== 'start' && mode !== 'resume_projection') throw Error('SPEC_PLAN_MODE_INVALID');
  const binding = actionDigest([
    process.env.ARCHITECT_OS_ADMISSION_BINDING,
    decision.execution_sha,
    node,
    specRoot,
  ]);
  return runHosted(node, specRoot, session, decision, reader, settings, model, {
    source: { define, review },
    binding,
    resume: mode === 'resume_projection',
  });
}

async function runHosted(
  node: string,
  specRoot: string,
  session: string,
  decision: DefineDecision,
  reader: IntentReader,
  settings: DefineSettings,
  model: ClaudeModelDispatcher,
  input: 'define' | { source: HostedPlanSource; binding: string; resume: boolean },
) {
  admittedSession(session);
  const expected = decision.define_grounding_sha256;
  const packet = decision.grounding && defineGrounding.parse(decision.grounding);
  if (input === 'define') {
    if (packet && packet.commit !== decision.execution_sha) throw Error('SPEC_GROUNDING_INVALID');
    if ((packet && actionDigest(packet)) !== expected) throw Error('SPEC_GROUNDING_INVALID');
  } else if (packet !== undefined) throw Error('SPEC_GROUNDING_INVALID');
  const { config, accepted, source } = await hostedRequest(
    decision,
    reader,
    settings,
    planningDirectory(session),
  );
  if (
    [config.drafter, config.reviewer, config.panel_reviewer].some(
      (role) => role && role.billing !== model.billing,
    )
  )
    throw Error('SPEC_BILLING_MISMATCH');
  return withSession(
    node,
    specRoot,
    session,
    config,
    model,
    async (host, journal) => {
      journal.storeMergedIntent(source);
      const verified = { ...host, verifyIntent: async () => accepted };
      return input === 'define'
        ? driveHostedDefine({ ...verified, ...(packet && { readGrounding: async () => packet }) }, config)
        : driveHostedPlan(verified, config, input.source, input.resume, input.binding, expected);
    },
    input === 'define' ? 'define' : 'plan',
  );
}

async function withSession<T>(
  node: string,
  specRoot: string,
  session: string,
  config: SpecPlanningConfig,
  model: ClaudeModelDispatcher,
  drive: (host: SpecHost, journal: ReturnType<typeof openPlanningJournal>) => Promise<T>,
  stage?: 'define' | 'plan',
  home = planningDirectory(session),
) {
  const journal = openPlanningJournal(home);
  try {
    return await withPlanningSpec(
      node,
      specRoot,
      journal.home,
      process.env.TMPDIR!,
      config,
      (call, checkStartup) =>
        drive(
          {
            ...journal,
            call,
            checkStartup,
            readPolicy: readPlanningPolicy,
            authorize: (account) => model.authorize(account),
            ...(model.reserveBatch && { reserveBatch: model.reserveBatch.bind(model) }),
            invoke: (invocation, account) => model.invoke(invocation, account),
          },
          journal,
        ),
      stage,
    );
  } finally {
    journal.release();
  }
}
