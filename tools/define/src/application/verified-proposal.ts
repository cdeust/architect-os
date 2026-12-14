import { createHash } from 'node:crypto';
import {
  parseDefinePlanningReply,
  type parseReviewedPlanReply,
  parseVerifiedPlanReply,
} from '@architect-os/contracts';

function digest(bytes: Uint8Array | string) {
  return createHash('sha256').update(bytes).digest('hex');
}
function jsonFile(value: unknown) {
  return JSON.stringify(value) + '\n';
}

type ReviewedReply = ReturnType<typeof parseReviewedPlanReply>;
type VerifiedPlan = ReturnType<typeof parseVerifiedPlanReply>['verified_plan'];

function readDefine(bytes: Uint8Array) {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const { handoff } = parseDefinePlanningReply([{ type: 'text', text }]);
  return { run_id: handoff.run_id, sha256: digest(bytes) };
}

/** The same byte binding, after each projection has passed its own schema. */
function boundProposal(
  define: ReturnType<typeof readDefine>,
  runId: string,
  step: string,
  plan: VerifiedPlan & Pick<ReviewedReply['reviewed_plan'], 'policy_skills'>,
  mismatch?: string,
) {
  const proposal = jsonFile(plan.proposal);
  const binding = {
    version: plan.version,
    run_id: runId,
    define_sha256: define.sha256,
    proposal_sha256: digest(proposal),
    // JSON omits undefined: a plan without a policy keeps its original digest.
    policy_skills: plan.policy_skills,
  };
  if (
    define.run_id !== runId ||
    plan.run_id !== runId ||
    plan.proposal.step !== step ||
    plan.define_sha256 !== binding.define_sha256 ||
    plan.proposal_sha256 !== binding.proposal_sha256 ||
    plan.plan_sha256 !== digest(jsonFile(binding))
  )
    throw new Error(mismatch);
  return proposal;
}

/** Verify the file bytes the downstream Plan command will actually consume. */
export function verifiedProposal(
  define: Uint8Array,
  runId: string,
  step: string,
  content: readonly unknown[],
): string {
  const source = readDefine(define);
  const { verified_plan } = parseVerifiedPlanReply(content);
  return boundProposal(source, runId, step, verified_plan);
}

/** Bind both independent verdicts to the exact Define and proposal consumed downstream. */
export function reviewedProposal(
  define: Uint8Array,
  runId: string,
  step: string,
  receipt: ReviewedReply,
): string {
  boundProposal(readDefine(define), runId, step, receipt.reviewed_plan, 'PLAN_REVIEW_EVIDENCE_MISMATCH');
  return jsonFile(receipt);
}
