import { readPlanningPolicy } from '@architect-os/sandbox';
import { hasAdmittedRun } from '@architect-os/sandbox/runtime-context';
import { privateStateDirectory } from '@architect-os/sandbox/state-journal';
import {
  defineGrounding,
  specHostAnswer,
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
import { confirmIntent, type IntentTerminal } from './infrastructure/intent-decision.js';
import { withPlanningSpec } from './infrastructure/prd-gen.js';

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

/**
 * The trusted job supplies the decision and settings separately. There is no terminal. A run that paused (`RunPaused`)
 * resumes with the turns that wait.
 */
export async function runHostedDefine(
  node: string,
  specRoot: string,
  session: string,
  decision: DefineDecision,
  reader: IntentReader,
  settings: DefineSettings,
  model: ClaudeModelDispatcher,
  mode: 'start' | 'resume' = 'start',
) {
  return runHosted(node, specRoot, session, decision, reader, settings, model, { resume: mode === 'resume' });
}

/**
 * Only this admitted job can explicitly reread the projection after a completed Plan review. Another job goes on with a
 * run that had stopped because the model was unavailable.
 */
export async function runHostedPlan(
  node: string,
  specRoot: string,
  session: string,
  decision: DefineDecision,
  reader: IntentReader,
  settings: DefineSettings,
  model: ClaudeModelDispatcher,
  { define, review }: HostedPlanSource,
  mode: 'start' | 'resume' = 'start',
) {
  if (mode !== 'start' && mode !== 'resume') throw Error('SPEC_PLAN_MODE_INVALID');
  return runHosted(node, specRoot, session, decision, reader, settings, model, {
    source: { define, review },
    resume: mode === 'resume',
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
  { source: plan, resume }: { source?: HostedPlanSource; resume: boolean },
) {
  admittedSession(session);
  const expected = decision.define_grounding_sha256;
  const packet = decision.grounding && defineGrounding.parse(decision.grounding);
  if (!plan) {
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
      if (!plan)
        return driveHostedDefine(
          { ...verified, ...(packet && { readGrounding: async () => packet }) },
          config,
          resume,
        );
      const bound = {
        binding: actionDigest([decision.execution_sha, node, specRoot]),
        admission_sha256: actionDigest(process.env.ARCHITECT_OS_ADMISSION_BINDING),
      };
      return driveHostedPlan(verified, config, plan, resume, bound, expected);
    },
    plan ? 'plan' : 'define',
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
) {
  const journal = openPlanningJournal(planningDirectory(session));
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
