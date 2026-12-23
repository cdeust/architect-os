import { specDefineRefusal } from '@architect-os/contracts';

// Match only known categories from the pinned Spec producer (§381). No producer text is public.
function category(reason, activity) {
  if (reason.startsWith('review_budget_exceeded:')) return 'verdict_budget';
  if (reason.startsWith('review_share:')) return 'review_capacity';
  // The producer names every failed batch a refused route. The counters of the driver tell a batch the host refused
  // before any call (its turns are spent, or the route is not the policy's) from an answer without a receipt (§425).
  if (reason.startsWith('route_refused ('))
    return activity.account_refused > 0 ? 'host_limit' : 'model_route';
  if (reason.startsWith('semantic_review:')) return 'scope_review';
  if (reason === 'The current verification policy requires attention.') return 'verification_policy';
  if (reason === 'hard-output score is 0.00') return 'hard_output';
  if (/^[0-9]+ section\(s\) failed validation$/.test(reason)) return 'section_validation';
  if (/^[0-9]+ critical deterministic violation\(s\)$/.test(reason)) return 'critical_violation';
  if (/^[0-9]+ claim\(s\) carry a blocked verdict /.test(reason)) return 'blocked_verdict';
  if (/^[0-9]+ claim\(s\) show cross-model judge disagreement:/.test(reason)) return 'judge_disagreement';
  if (/^Only [0-9]+% of subjective claims received a judge verdict /.test(reason)) return 'judge_coverage';
  return 'unclassified';
}

export function requireReviewedDefine({ status, action, activity }) {
  if (status === 'define_reviewed') return;
  if (status !== 'failed' && status !== 'needs_attention') throw Error('SPEC_GENERATION_FAILED');
  const reasons = status === 'failed' ? [action.reason] : action.outcome.reasons;
  const categories = [...new Set(reasons.map((reason) => category(reason, activity)))];
  // The trusted driver constructs activity from its own reservations and validated receipt variants.
  // Validate again at the public sink. Never copy a producer object or a parser error into stderr.
  const diagnostic = status === 'needs_attention' && specDefineRefusal.safeParse(action.define_refusal_v1);
  const define_refusal_v1 = diagnostic && diagnostic.success ? diagnostic.data : undefined;
  console.error(JSON.stringify({ activity, categories, define_refusal_v1 }));
  throw Error(status === 'failed' ? 'SPEC_DEFINE_FAILED' : 'SPEC_DEFINE_NEEDS_ATTENTION');
}

const publicCodes = new Set([
  'LOOP_NATIVE_CLI_UNAVAILABLE',
  'LOOP_SUBSCRIPTION_TOKEN_INVALID',
  'PLAN_DECISION_INVALID',
  'PLAN_POLICY_INVALID',
  'PLAN_REVIEW_REQUIRED',
  'PLAN_SPEC_FILE_INVALID',
  'SPEC_ACCOUNT_REFUSED',
  'SPEC_ATTEMPT_MISMATCH',
  'SPEC_DECISION_INVALID',
  'SPEC_DEFINE_FAILED',
  'SPEC_DEFINE_NEEDS_ATTENTION',
  'SPEC_GROUNDING_INVALID',
  'SPEC_STAGE_INVALID',
  'SPEC_HOST_UNAVAILABLE',
  'SPEC_INTENT_CHANGED',
  'SPEC_INTENT_FILE_INVALID',
  'SPEC_MODEL_UNAVAILABLE',
  'SPEC_PROPOSAL_EXISTS',
  'SPEC_TARGET_UNSUPPORTED',
  'SPEC_TIME_SPENT',
  'SPEC_UNEXPECTED_QUESTION',
  'SPEC_WORKTREE_FAILED',
  'STAGE_HISTORY_UNREAD',
  'STAGE_SESSION_WITHHELD',
]);

export function publicGenerationError(error) {
  // What follows the code in a message of the host is for the operator of a workstation.
  const [code] = String(error?.message).split(': ');
  return publicCodes.has(code) ? code : 'SPEC_GENERATION_FAILED';
}
