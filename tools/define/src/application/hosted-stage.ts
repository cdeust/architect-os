import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  parseDefinePlanningReply,
  parseHostedDefineReview,
  planningProof,
  type parseReviewedPlanReply,
  type AcceptedIntent,
  type SpecHostAction,
  type SpecHostJournal,
  type SpecPlanningConfig,
} from '@architect-os/contracts';

export interface HostedPlanSource {
  readonly define: string;
  readonly review: string;
}

/** Check the same binding when leaving Define and entering Plan on a new runner. */
export function checkedDefine(
  { define, review }: HostedPlanSource,
  config: SpecPlanningConfig,
  accepted: AcceptedIntent | undefined,
  grounding: string | undefined,
) {
  const { handoff } = parseDefinePlanningReply([{ type: 'text', text: define }]);
  const receipt = parseHostedDefineReview(review);
  const scope = receipt.define_review;
  if (
    handoff.run_id !== receipt.run_id ||
    receipt.step !== config.plan_step ||
    !isDeepStrictEqual(receipt.accepted_intent_v1, accepted) ||
    receipt.define_grounding_sha256 !== grounding ||
    !isDeepStrictEqual(receipt.policy_skills, planningProof(config)) ||
    scope.define_sha256 !== createHash('sha256').update(define).digest('hex') ||
    !isDeepStrictEqual(scope.drafter, config.drafter.route) ||
    !isDeepStrictEqual(scope.reviewer, config.reviewer.route)
  )
    throw Error('SPEC_DEFINE_REVIEW_MISMATCH');
  return { handoff, scope };
}

/** Keep the producer's compact JSON, including field order and the exact trailing LF. */
export function planInput(
  source: HostedPlanSource,
  config: SpecPlanningConfig,
  accepted: AcceptedIntent | undefined,
  expectedGrounding: string | undefined,
) {
  const { define, review } = source;
  try {
    const checked = checkedDefine(source, config, accepted, expectedGrounding);
    if ([define, review].every((text) => JSON.stringify(JSON.parse(text)) + '\n' === text))
      return { ...checked, files: { define_handoff_v1: define, define_review_v1: review } };
  } catch {
    // Schema diagnostics may contain fragments of a refused file.
  }
  throw Error('SPEC_PLAN_SOURCE_INVALID');
}

/** Spec plan-actions.ts uses the invocation ID for routing. The purpose is an observability label. */
export function checkPlanAction(action: SpecHostAction, config: SpecPlanningConfig) {
  if (action.kind === 'done' || action.kind === 'failed') return;
  if (action.kind === 'spawn_subagents' && action.invocations.length === 1) {
    const [invocation] = action.invocations;
    const role = action.batch_id.startsWith('spec_plan_draft_')
      ? 'drafter'
      : action.batch_id.startsWith('spec_plan_review_')
        ? 'reviewer'
        : undefined;
    if (
      role &&
      invocation!.invocation_id === action.batch_id &&
      isDeepStrictEqual(invocation!.model_route, config[role].route)
    )
      return;
  }
  throw Error('SPEC_UNEXPECTED_PLAN_ACTION');
}

/** A public projection cannot replace this transport's native draft and independent review. */
export function requirePlanTurns({ history }: SpecHostJournal, config: SpecPlanningConfig) {
  // The pending done follows the final two turns, including after a redraft.
  const drafter = history.at(-3)?.receipts[0];
  const reviewer = history.at(-2)?.receipts[0];
  if (
    !drafter ||
    !('model_receipt' in drafter) ||
    drafter.model_receipt.model !== config.drafter.route.model ||
    !reviewer ||
    !('model_receipt' in reviewer) ||
    reviewer.model_receipt.model !== config.reviewer.route.model
  )
    throw Error('SPEC_PLAN_TURNS_MISSING');
}

/** reviewedProposal has bound the projection to the approved Define's bytes, run and step. */
export function hostedPlanResult(
  source: ReturnType<typeof planInput>,
  transport_run_id: string,
  receipt: ReturnType<typeof parseReviewedPlanReply>,
  text: string,
) {
  const proposal = receipt.reviewed_plan.proposal;
  if (!isDeepStrictEqual(receipt.define_review, source.scope)) throw Error('SPEC_PLAN_REVIEW_CHANGED');
  if (
    !isDeepStrictEqual(
      proposal.acceptance_ids,
      source.handoff.acceptance.map(({ id }) => id),
    )
  )
    throw Error('PLAN_COVERAGE_INVALID');
  if (JSON.stringify(JSON.parse(text)) !== text) throw Error('SPEC_PLAN_FILE_INVALID');
  return {
    status: 'plan_reviewed' as const,
    run_id: source.handoff.run_id,
    transport_run_id,
    step: proposal.step,
    reviewed_plan: text + '\n',
  };
}
