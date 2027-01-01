import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import {
  defineGrounding,
  type DefineGrounding,
  parseReviewedPlanReply,
  specActionPage,
  specPlanningConfig,
  specReceipt,
  specRunId,
  type AcceptedIntent,
  planningProof,
  type PolicySnapshot,
  type SpecAccount,
  type SpecHostAction,
  type SpecHostAnswer,
  type SpecHostJournal,
  type SpecHostResult,
  type SpecInvocation,
  type SpecPlanningConfig,
  type SpecReceipt,
  type SpecRoute,
} from '@architect-os/contracts';
import type { ClaudeModelDispatcher } from '../domain/dispatcher.js';
import { reviewedProposal } from './verified-proposal.js';
import {
  checkedDefine,
  checkPlanAction,
  hostedPlanResult,
  planInput,
  requirePlanTurns,
  type HostedPlanSource,
} from './hosted-stage.js';

type Tool = 'start_pipeline' | 'submit_action_result' | 'get_pipeline_state';
type Entry = SpecHostJournal['history'][number];
type Batch = Extract<SpecHostAction, { kind: 'spawn_subagents' }>;
type Write = Extract<SpecHostAction, { kind: 'write_file' }>;
type ShaPage = ReturnType<typeof specActionPage.parse>;
type ReadPage = (offset: { invocation_offset: number } | { content_offset: number }) => Promise<ShaPage>;

// A known, terminal pre-run refusal, unlike a lost start response.
export class SpecPolicyBudgetRefusal extends Error {
  constructor() {
    super('SPEC_POLICY_TOO_LARGE: reduce the declared policy and start a new session');
  }
}

// The host drives Spec through its dispatcher. The billing it pays by is checked before Spec starts
// (`runPlanSpec`), so the driver does not carry it.
export interface SpecHost extends Omit<ClaudeModelDispatcher, 'billing'> {
  checkStartup(): Promise<void>;
  verifyIntent?(): Promise<AcceptedIntent>;
  readGrounding?(feature: string): Promise<DefineGrounding>;
  /** Available only when both Define projections were already committed for a workstation review. */
  readCommittedDefine?(): HostedPlanSource;
  /** A fully committed, still undecided workstation Plan. No producer RPC on this path. */
  readCommittedPlan?(): string;
  /** One workstation request has one allowance, even across two separate producer homes. */
  readonly priorReservations?: readonly string[];
  readPolicy?(
    path: string,
    worktree: string,
  ):
    | { proof: NonNullable<SpecPlanningConfig['policy_source']>['proof']; snapshot?: PolicySnapshot }
    | undefined;
  call(tool: Tool, args: Record<string, unknown>): Promise<string>;
  load(): SpecHostJournal | undefined;
  save(state: SpecHostJournal): void;
  readArtifact(path: string): Uint8Array;
  writeArtifact(path: string, content: string): void;
}

export const actionDigest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fileDigest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const matches = (a: SpecRoute, b: SpecRoute) => a.provider === b.provider && a.model === b.model;
const accountKey = ({ route, account }: SpecAccount) => JSON.stringify([route.provider, account]);

function runId(reply: { run_id?: unknown } | null) {
  return specRunId.parse(reply?.run_id);
}

async function readWrite(request: ReadPage, first: ShaPage, write: Write): Promise<Write> {
  const { run_id, __page: initial } = first;
  if (write.content_sha256 === undefined) {
    // Older pinned producers describe every unsliced non-batch action with zero units.
    if (
      initial.action_sha256 !== undefined ||
      initial.count !== 0 ||
      initial.total !== 0 ||
      initial.next_offset !== null
    )
      throw Error('SPEC_ACTION_PAGE_INVALID');
    return write;
  }
  if (initial.action_sha256 === undefined) throw Error('SPEC_ACTION_PAGE_INVALID');
  const chunks: string[] = [];
  let page = first;
  let offset = 0;
  for (;;) {
    const { action, __page: cursor } = page;
    if (
      page.run_id !== run_id ||
      cursor.action_sha256 !== initial.action_sha256 ||
      cursor.total !== initial.total ||
      cursor.offset !== offset
    )
      throw Error('SPEC_ACTION_PAGE_CHANGED');
    switch (action.kind) {
      case 'write_file':
        if (action.path !== write.path || action.content_sha256 !== write.content_sha256)
          throw Error('SPEC_ACTION_PAGE_CHANGED');
        if (cursor.count !== action.content.length) throw Error('SPEC_ACTION_PAGE_INVALID');
        chunks.push(action.content);
        break;
      default:
        throw Error('SPEC_ACTION_PAGE_CHANGED');
    }
    const end = offset + cursor.count;
    const next = cursor.next_offset;
    if (next === null) {
      if (end !== initial.total) throw Error('SPEC_ACTION_PAGE_INVALID');
      break;
    }
    if (next <= offset || next >= initial.total || next !== end) throw Error('SPEC_ACTION_PAGE_INVALID');
    offset = next;
    page = await request({ content_offset: offset });
  }
  const content = chunks.join('');
  if (fileDigest(content) !== write.content_sha256) throw Error('SPEC_WRITE_DIGEST_MISMATCH');
  return { ...write, content };
}

async function pendingAction(host: SpecHost, run_id: string): Promise<SpecHostAction> {
  const request: ReadPage = async (offset) =>
    specActionPage.parse(
      JSON.parse(await host.call('get_pipeline_state', { run_id, format: 'action', ...offset })),
    );
  // Zero invocation offset is understood by both generations, even before we know the action kind.
  const page = await request({ invocation_offset: 0 });
  if (page.run_id !== run_id || page.__page.offset !== 0) throw Error('SPEC_ACTION_RUN_MISMATCH');
  if (page.action.kind === 'write_file') return readWrite(request, page, page.action);
  if (page.action.kind !== 'spawn_subagents') {
    if (page.__page.next_offset !== null) throw Error('SPEC_ACTION_PAGE_INVALID');
    return page.action;
  }
  const batch = { ...page.action, invocations: [] as SpecInvocation[] };
  const total = page.__page.total;
  let action = page.action;
  let paging = page.__page;
  for (;;) {
    if (paging.count !== action.invocations.length || paging.total !== total)
      throw Error('SPEC_ACTION_PAGE_INVALID');
    batch.invocations.push(...action.invocations);
    const offset = paging.next_offset;
    if (offset === null) break;
    if (offset !== batch.invocations.length || offset >= total) throw Error('SPEC_ACTION_PAGE_INVALID');
    const next = await request({ invocation_offset: offset });
    if (
      next.run_id !== run_id ||
      next.__page.offset !== offset ||
      next.__page.action_sha256 !== page.__page.action_sha256
    )
      throw Error('SPEC_ACTION_PAGE_CHANGED');
    switch (next.action.kind) {
      case 'spawn_subagents':
        if (next.action.batch_id !== batch.batch_id || next.action.purpose !== batch.purpose)
          throw Error('SPEC_ACTION_PAGE_CHANGED');
        action = next.action;
        paging = next.__page;
        break;
      default:
        throw Error('SPEC_ACTION_PAGE_CHANGED');
    }
  }
  if (
    batch.invocations.length !== total ||
    new Set(batch.invocations.map((item) => item.invocation_id)).size !== total
  )
    throw Error('SPEC_ACTION_PAGE_INVALID');
  return batch;
}

function authorizedAccounts(config: SpecPlanningConfig) {
  const accounts = [
    config.drafter,
    config.reviewer,
    ...(config.panel_reviewer ? [config.panel_reviewer] : []),
  ];
  const limits = new Map<string, number>();
  for (const account of accounts) {
    const key = accountKey(account);
    if (limits.has(key) && limits.get(key) !== account.quota) throw Error('SPEC_ACCOUNT_QUOTA_CONFLICT');
    limits.set(key, account.quota);
  }
  return { accounts, limits };
}

/** Spec's `sharesSession`: a session of the run that already answered under another model cannot answer again. */
function servedAnotherModel(state: SpecHostJournal, { session_id, model }: SpecReceipt) {
  return state.history.some(({ receipts }) =>
    receipts.some(
      (prior) =>
        'model_receipt' in prior &&
        prior.model_receipt.session_id === session_id &&
        prior.model_receipt.model !== model,
    ),
  );
}

// The host reserves the whole batch or none. Only dispatched turns can have receipts (§381).
function batchActivity({ history }: SpecHostJournal) {
  const activity = {
    last_batch: 'none',
    reserved: 0,
    received: 0,
    account_refused: 0,
    last_batch_refused: 0,
    receipt_refused: 0,
  };
  for (const { action, reservations, receipts } of history) {
    if (action.kind !== 'spawn_subagents') continue;
    activity.last_batch = action.purpose;
    activity.reserved += reservations.length;
    activity.last_batch_refused = action.invocations.length - reservations.length;
    activity.account_refused += activity.last_batch_refused;
    for (const response of receipts) {
      if ('model_receipt' in response) activity.received++;
      else activity.receipt_refused++;
    }
  }
  return activity;
}

function quotaRefusals(action: Batch) {
  return action.invocations.map(({ invocation_id }) => ({
    invocation_id,
    error: 'SPEC_ACCOUNT_OR_QUOTA_REFUSED',
  }));
}

function orderedReceipts(action: Batch, receipts: Entry['receipts']) {
  const byId = new Map(receipts.map((receipt) => [receipt.invocation_id, receipt]));
  if (receipts.length !== action.invocations.length) throw Error('SPEC_INVOCATION_OUTCOME_UNKNOWN');
  return action.invocations.map((invocation) => {
    const receipt = byId.get(invocation.invocation_id);
    if (!receipt) throw Error('SPEC_INVOCATION_OUTCOME_UNKNOWN');
    if (
      'model_receipt' in receipt &&
      (invocation.model !== receipt.model_receipt.model ||
        !matches(receipt.model_receipt, invocation.model_route))
    )
      throw Error('SPEC_NATIVE_RECEIPT_REFUSED');
    return receipt;
  });
}

/** The journal decoder verifies receipt shapes. Bind persisted responses to the action that produced them. */
function verifyRecoveredEntry(entry: Entry) {
  const { action, result, receipts, phase } = entry;
  if (action.kind !== 'spawn_subagents') {
    if (receipts.length || result?.kind === 'subagent_batch_result')
      throw Error('SPEC_SAVED_RESULT_MISMATCH');
    return;
  }
  if (
    new Set(action.invocations.map(({ invocation_id }) => invocation_id)).size !== action.invocations.length
  )
    throw Error('SPEC_SAVED_RESULT_MISMATCH');
  if (phase === 'pending' && (receipts.length || entry.reservations.length))
    throw Error('SPEC_SAVED_RESULT_MISMATCH');
  if (!result && phase !== 'dispatching') {
    if (phase !== 'pending') throw Error('SPEC_SAVED_RESULT_MISMATCH');
    return;
  }
  // A denied batch saves its result before dispatch, with neither a reservation nor a native receipt.
  const native = phase === 'dispatching' || entry.reservations.length || receipts.length;
  const expected = {
    kind: 'subagent_batch_result' as const,
    batch_id: action.batch_id,
    responses: native ? orderedReceipts(action, receipts) : quotaRefusals(action),
  };
  if (result && !isDeepStrictEqual(result, expected)) throw Error('SPEC_SAVED_RESULT_MISMATCH');
  // A crash after the last receipt can precede the first result save. Reassemble without spending again.
  entry.result = expected;
}

async function dispatchBatch(
  host: SpecHost,
  state: SpecHostJournal,
  entry: Entry,
  action: Batch,
  { accounts, limits }: ReturnType<typeof authorizedAccounts>,
): Promise<SpecHostResult> {
  const selected = action.invocations.map((item) =>
    item.model === item.model_route.model
      ? accounts.find((account) => matches(account.route, item.model_route))
      : undefined,
  );
  const checked = selected.filter((account): account is SpecAccount => account !== undefined);
  const counts = new Map<string, number>();
  for (const key of [
    ...(host.priorReservations ?? []),
    ...state.history.flatMap((record) => record.reservations),
    ...checked.map(accountKey),
  ])
    counts.set(key, (counts.get(key) ?? 0) + 1);
  const refused =
    checked.length !== selected.length ||
    [...counts].some(([key, count]) => count > (limits.get(key) ?? 0)) ||
    !(await Promise.all(checked.map((account) => host.authorize(account).catch(() => undefined)))).every(
      Boolean,
    );
  // The account allowance is a separate bound. A grant must also reserve every counted
  // prompt before the first one leaves. Neither a missing port nor a rejected reservation can fall back to invoke.
  const grant = checked.some((account) => account.billing === 'api-grant');
  const reserved =
    !refused && grant
      ? await host
          .reserveBatch?.(
            action.invocations.map((invocation, index) => ({ invocation, account: checked[index]! })),
          )
          .catch(() => undefined)
      : undefined;
  if (
    refused ||
    (grant &&
      (reserved?.length !== checked.length ||
        checked.some((_, index) => typeof reserved[index] !== 'function')))
  )
    return {
      kind: 'subagent_batch_result',
      batch_id: action.batch_id,
      responses: quotaRefusals(action),
    };
  entry.phase = 'dispatching';
  entry.reservations = checked.map(accountKey);
  host.save(state);
  let journalFailure: { error: unknown } | undefined;
  const turns = action.invocations.map(async (invocation, index) => {
    const account = checked[index]!;
    const response: Entry['receipts'][number] = await Promise.resolve()
      .then(() => (reserved ? reserved[index]!() : host.invoke(invocation, account)))
      .then((reply) => {
        const receipt = { ...reply.route, session_id: reply.session_id };
        if (
          reply.account !== account.account ||
          reply.billing !== account.billing ||
          !matches(reply.route, account.route) ||
          !reply.text.trim() ||
          !specReceipt.safeParse(receipt).success
        )
          return { invocation_id: invocation.invocation_id, error: 'SPEC_NATIVE_RECEIPT_REFUSED' };
        return {
          invocation_id: invocation.invocation_id,
          raw_text: reply.text,
          model_receipt: receipt,
        };
      })
      .catch(() => ({ invocation_id: invocation.invocation_id, error: 'SPEC_NATIVE_RECEIPT_REFUSED' }));
    // Judged when it is recorded, in the same turn: every reply recorded before it, of this batch too, is compared.
    const recorded =
      'model_receipt' in response && servedAnotherModel(state, response.model_receipt)
        ? { invocation_id: invocation.invocation_id, error: 'SPEC_NATIVE_RECEIPT_REFUSED' }
        : response;
    if (!journalFailure) {
      entry.receipts.push(recorded);
      try {
        host.save(state);
      } catch (error) {
        journalFailure = { error };
      }
    }
    return recorded;
  });
  // The journal owns the whole batch even if one turn rejects; wait for every turn before returning its error.
  await Promise.allSettled(turns);
  if (journalFailure) throw journalFailure.error;
  return { kind: 'subagent_batch_result', batch_id: action.batch_id, responses: await Promise.all(turns) };
}

function artifactPath(run: string, path: string) {
  const parts = path.split('/');
  if (
    parts.length !== 3 ||
    parts[0] !== 'prd-output' ||
    parts[1] !== run.slice(0, 8) ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(parts[2]!)
  )
    throw Error('SPEC_ARTIFACT_PATH_REFUSED');
  return parts[2]!;
}

function confirmWrite(host: SpecHost, run: string, action: Write, saved?: SpecHostResult) {
  const path = artifactPath(run, action.path);
  const expected = action.content_sha256 ?? fileDigest(action.content);
  if (!saved) host.writeArtifact(path, action.content);
  const bytes = host.readArtifact(path);
  const result = {
    kind: 'file_written' as const,
    path: action.path,
    bytes: bytes.byteLength,
    content_sha256: fileDigest(bytes),
  };
  if (result.content_sha256 !== expected) throw Error('SPEC_WRITE_ARTIFACT_MISMATCH');
  if (!saved) return result;
  switch (saved.kind) {
    case 'file_written':
      if (
        saved.path === result.path &&
        saved.bytes === result.bytes &&
        (saved.content_sha256 === result.content_sha256 ||
          (saved.content_sha256 === undefined && action.content_sha256 === undefined))
      )
        return result;
  }
  throw Error('SPEC_SAVED_RESULT_MISMATCH');
}

function retryableWrite(action: SpecHostAction, result: SpecHostResult | undefined) {
  switch (action.kind) {
    case 'write_file':
      return action.content_sha256 !== undefined && result?.kind === 'file_written';
  }
  return false;
}

// The host compares a fresh reading of the pinned target at every entry, even on a terminal resume.
function checkedPolicy(host: SpecHost, source: NonNullable<SpecPlanningConfig['policy_source']>) {
  if (!host.readPolicy) throw Error('SPEC_POLICY_UNAVAILABLE');
  try {
    const current = host.readPolicy(source.path, source.worktree);
    if (current && isDeepStrictEqual(current.proof, source.proof)) {
      if (source.proof.skills === 'none') return undefined;
      if (current.snapshot) return current.snapshot;
    }
  } catch {
    // A changed target, missing declaration or unreadable blob all require a new request.
  }
  throw Error('SPEC_POLICY_CHANGED');
}

/**
 * One job per accepted intent. Only the same job holds the journal and producer state for a retry. It cannot
 * supply an operator answer, resume an interactive run or issue a Plan receipt.
 */
export async function driveHostedDefine(host: SpecHost, request: unknown, resume = false) {
  const config = specPlanningConfig.parse(request);
  if (!config.intent_source || !config.prd_context) throw Error('SPEC_DEFINE_INPUT_REQUIRED');
  return drive(host, config, resume, { stage: 'define' });
}

/** A new transport for the reviewed files, never a continuation of the Define journal. */
export async function driveHostedPlan(
  host: SpecHost,
  request: unknown,
  { define, review }: HostedPlanSource,
  resume = false,
  binding?: string,
  expectedGrounding?: string,
) {
  const config = specPlanningConfig.parse(request);
  if (!config.intent_source || !config.prd_context) throw Error('SPEC_PLAN_INPUT_REQUIRED');
  return drive(host, config, resume, {
    stage: 'plan',
    source: { define, review },
    binding,
    expectedGrounding,
  });
}

export async function driveSpec(
  host: SpecHost,
  config: SpecPlanningConfig,
  resume: boolean,
  answer?: SpecHostAnswer,
) {
  return drive(host, config, resume, undefined, answer);
}

async function drive(
  host: SpecHost,
  config: SpecPlanningConfig,
  resume: boolean,
  input?:
    | { stage: 'define' }
    | {
        stage: 'plan';
        source: HostedPlanSource;
        binding: string | undefined;
        expectedGrounding: string | undefined;
      },
  answer?: SpecHostAnswer,
) {
  const authority = authorizedAccounts(config);
  const stage = input?.stage;
  const digest = actionDigest(input ? { ...input, config } : config);
  const existing = host.load();
  if (Boolean(existing) !== resume || (existing && existing.config_sha256 !== digest))
    throw Error('SPEC_RUN_JOURNAL_MISMATCH');
  if (stage === 'plan' && existing) {
    // Only the pending terminal action can be replayed. A different producer action fails the
    // pending digest check before authorization, model dispatch or submission.
    const last = existing.history.at(-1);
    if (last?.phase !== 'pending' || last.action.kind !== 'done' || last.action.outcome.status !== 'passed')
      throw Error('SPEC_PLAN_PROJECTION_NOT_PENDING');
  }
  const state: SpecHostJournal = existing ?? { version: 1, config_sha256: digest, history: [] };
  if (!existing) await host.checkStartup();
  const proof = planningProof(config);
  if (existing && !isDeepStrictEqual(existing.policy_skills, proof))
    throw Error('SPEC_POLICY_JOURNAL_MISMATCH');
  if (state.start_refusal) {
    if (!proof || state.run_id || state.terminal || state.history.length)
      throw Error('SPEC_POLICY_JOURNAL_MISMATCH');
    throw new SpecPolicyBudgetRefusal();
  }
  const accepted = config.intent_source && (await host.verifyIntent?.());
  if (
    config.intent_source &&
    (!accepted ||
      accepted.source_sha256 !== config.intent_source.source_sha256 ||
      accepted.feature_sha256 !== fileDigest(config.feature_description))
  )
    throw Error('SPEC_INTENT_CHANGED');
  if (existing && !isDeepStrictEqual(existing.accepted_intent_v1, accepted))
    throw Error('SPEC_INTENT_JOURNAL_MISMATCH');
  const policy_skills = config.policy_source && checkedPolicy(host, config.policy_source);
  const grounding =
    stage === 'define' && host.readGrounding
      ? defineGrounding.parse(await host.readGrounding(config.feature_description))
      : undefined;
  const groundingDigest = grounding && actionDigest(grounding);
  const planSource =
    input?.stage === 'plan' ? planInput(input.source, config, accepted, input.expectedGrounding) : undefined;
  if (existing && existing.define_grounding_sha256 !== groundingDigest)
    throw Error('SPEC_GROUNDING_JOURNAL_MISMATCH');
  if (!existing) {
    // Only an accepted, attempted start can leave a journal whose outcome is unknown.
    if (accepted) state.accepted_intent_v1 = accepted;
    if (groundingDigest) state.define_grounding_sha256 = groundingDigest;
    if (proof) state.policy_skills = proof;
    host.save(state);
    const { feature_description, plan_step, prd_context, request_size } = config;
    let start: string;
    try {
      start = await host.call('start_pipeline', {
        ...(stage === 'define' && { planning_stage: stage }),
        ...(planSource && { reviewed_define_v1: planSource.files }),
        ...(grounding && { define_grounding_v1: grounding }),
        ...(accepted && { accepted_intent_v1: accepted }),
        ...(policy_skills && { policy_skills }),
        feature_description,
        plan_step,
        prd_context,
        request_size,
        cortex_enabled: false,
      });
    } catch (error) {
      // Only a positively identified refusal can supersede the durable start intent.
      if (error instanceof SpecPolicyBudgetRefusal) {
        state.start_refusal = 'plan_policy_too_large';
        host.save(state);
      }
      throw error;
    }
    const reply = JSON.parse(start);
    const summary = reply?.state_summary;
    if (accepted && !isDeepStrictEqual(summary?.accepted_intent_v1, accepted))
      throw Error('SPEC_INTENT_ACK_MISMATCH');
    if (!isDeepStrictEqual(summary?.policy_skills, proof)) throw Error('SPEC_POLICY_ACK_MISMATCH');
    if (summary?.planning_stage !== stage) throw Error('SPEC_STAGE_ACK_MISMATCH');
    if (summary?.define_grounding_sha256 !== groundingDigest) throw Error('SPEC_GROUNDING_ACK_MISMATCH');
    state.run_id = runId(reply);
    host.save(state);
  }
  if (!state.run_id) throw Error('SPEC_START_OUTCOME_UNKNOWN');
  if (existing) existing.history.forEach(verifyRecoveredEntry);
  const run_id = state.run_id;
  if (run_id === planSource?.handoff.run_id) throw Error('SPEC_PLAN_RUN_REUSED');
  const reviewedOutcome = { status: 'reviewed' as const, run_id, step: config.plan_step };
  if (state.terminal) {
    if (stage) throw Error('SPEC_RUN_JOURNAL_MISMATCH');
    if (
      fileDigest(host.readArtifact('define.json')) !== state.terminal.define_sha256 ||
      fileDigest(host.readArtifact('reviewed-plan.json')) !== state.terminal.reviewed_plan_sha256
    ) {
      throw Error('SPEC_TERMINAL_ARTIFACT_CHANGED');
    }
    return reviewedOutcome;
  }
  const reviewedDefine = ({ define, review }: HostedPlanSource) => {
    const { handoff } = checkedDefine({ define, review }, config, accepted, groundingDigest);
    if (handoff.run_id !== run_id) throw Error('SPEC_DEFINE_REVIEW_MISMATCH');
    return { status: 'define_reviewed' as const, run_id, step: config.plan_step, define, review };
  };
  if (host.readCommittedDefine) {
    const last = existing?.history.at(-1);
    if (
      stage !== 'define' ||
      last?.phase !== 'pending' ||
      last.action.kind !== 'done' ||
      last.action.outcome.status !== 'passed'
    )
      throw Error('SPEC_RUN_JOURNAL_MISMATCH');
    return reviewedDefine(host.readCommittedDefine());
  }
  const retained = host.readCommittedPlan && existing?.history.at(-1)?.action;
  if (host.readCommittedPlan) {
    if (!planSource || retained?.kind !== 'done') throw Error('SPEC_RUN_JOURNAL_MISMATCH');
    for (const entry of state.history.slice(0, -1)) {
      if (entry.action.kind !== 'spawn_subagents') throw Error('SPEC_UNEXPECTED_PLAN_ACTION');
      checkPlanAction(entry.action, config);
    }
  }
  for (;;) {
    const action = retained ?? (await pendingAction(host, run_id));
    if (stage && action.kind === 'ask_user') throw Error('SPEC_UNEXPECTED_QUESTION');
    if (planSource) checkPlanAction(action, config);
    const sha = actionDigest(action);
    let entry = state.history.at(-1);
    if (entry?.phase === 'submitting') {
      if (actionDigest(entry.action) !== sha) entry.phase = 'acknowledged';
      // A digest-bearing write is safe to submit again only while that same action is pending.
      // confirmWrite below verifies the recorded result and the stored bytes; it does not rewrite.
      else if (!retryableWrite(action, entry.result)) throw Error('SPEC_SUBMISSION_OUTCOME_UNKNOWN');
    }
    if (!entry || entry.phase === 'acknowledged') {
      // A new entry follows acknowledgment of its predecessor. An earlier matching batch cannot run again.
      if (
        action.kind === 'spawn_subagents' &&
        state.history.some(({ action: prior }) => actionDigest(prior) === sha)
      ) {
        throw Error('SPEC_ACKNOWLEDGED_BATCH_REISSUED');
      }
      entry = { action, phase: 'pending', reservations: [], receipts: [] };
      state.history.push(entry);
      host.save(state);
    } else if (actionDigest(entry.action) !== sha) {
      throw Error('SPEC_PENDING_ACTION_CHANGED');
    }

    if (action.kind === 'failed')
      return { status: 'failed' as const, run_id, action, ...(stage && { activity: batchActivity(state) }) };
    if (action.kind === 'done') {
      if (action.outcome.status === 'needs_attention')
        return {
          status: 'needs_attention' as const,
          run_id,
          action,
          ...(stage && { activity: batchActivity(state) }),
        };
      if (planSource) requirePlanTurns(state, config);
      // Spec signs the compact JSON file with its LF, while the MCP text part omits the LF.
      const define =
        retained && planSource
          ? planSource.files.define_handoff_v1
          : (await host.call('get_pipeline_state', { run_id, format: 'define_handoff_v1' })) + '\n';
      if (stage === 'define') {
        const review =
          (await host.call('get_pipeline_state', {
            run_id,
            format: 'define_review_v1',
            plan_step: config.plan_step,
          })) + '\n';
        return reviewedDefine({ define, review });
      }
      if (planSource && define !== planSource.files.define_handoff_v1)
        throw Error('SPEC_PLAN_DEFINE_CHANGED');
      const proposal = host.readCommittedPlan
        ? host.readCommittedPlan()
        : await host.call('get_pipeline_state', {
            run_id,
            format: 'reviewed_plan_v1',
            plan_step: config.plan_step,
          });
      const receipt = parseReviewedPlanReply([{ type: 'text', text: proposal }]);
      const { reviewed_plan: plan, define_review: scope } = receipt;
      if (!isDeepStrictEqual(plan.policy_skills, proof)) throw Error('SPEC_POLICY_PLAN_MISMATCH');
      if (
        !matches(plan.drafter, config.drafter.route) ||
        !matches(plan.reviewer, config.reviewer.route) ||
        !matches(scope.drafter, config.drafter.route) ||
        !matches(scope.reviewer, config.reviewer.route)
      ) {
        throw Error('SPEC_PROJECTION_ROUTE_MISMATCH');
      }
      const sourceRun = planSource?.handoff.run_id ?? run_id;
      const reviewed = reviewedProposal(Buffer.from(define), sourceRun, config.plan_step, receipt);
      if (planSource) return hostedPlanResult(planSource, run_id, receipt, proposal);
      host.writeArtifact('define.json', define);
      host.writeArtifact('reviewed-plan.json', reviewed);
      state.terminal = {
        define_sha256: fileDigest(define),
        reviewed_plan_sha256: fileDigest(reviewed),
      };
      host.save(state);
      return reviewedOutcome;
    }

    let result = entry.result;
    if (action.kind === 'write_file') {
      result = confirmWrite(host, run_id, action, result);
    } else if (!result) {
      if (action.kind === 'ask_user') {
        if (!answer) return { status: 'question' as const, run_id, action_sha256: sha, action };
        if (answer.run_id !== run_id || answer.action_sha256 !== sha) throw Error('SPEC_ANSWER_MISMATCH');
        result = {
          kind: 'user_answer',
          question_id: action.question_id,
          selected: answer.selected,
          freeform: answer.freeform,
        };
        answer = undefined;
      } else {
        result = await dispatchBatch(host, state, entry, action, authority);
      }
    }
    entry.result = result;
    host.save(state);
    entry.phase = 'submitting';
    host.save(state);
    const submitted = await host.call('submit_action_result', { run_id, result });
    if (runId(JSON.parse(submitted)) !== run_id) throw Error('SPEC_ACTION_RUN_MISMATCH');
    entry.phase = 'acknowledged';
    host.save(state);
  }
}
