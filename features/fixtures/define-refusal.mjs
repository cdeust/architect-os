import { publicGenerationError, requireReviewedDefine } from '../../scripts/define-refusal.mjs';

const trial = process.argv[2];
const activity = {
  last_batch: 'judge',
  reserved: 4,
  received: 3,
  account_refused: 2,
  last_batch_refused: trial === 'route' ? 0 : 2,
  receipt_refused: 1,
};
const secret = 'SPEC_PRIVATE_CONTENT';
const failure = {
  budget: 'review_budget_exceeded: ' + secret,
  capacity: 'review_share: ' + secret,
  reply: 'judge_reply_unreadable: ' + secret,
  route: 'route_refused (reply_error): ' + secret,
  'refused by the host': 'route_refused (reply_error): ' + secret,
  'unknown failure': secret,
}[trial];
const claim = {
  claim_type: 'acceptance_criteria_completeness',
  claim_id: 'AC-002',
  ordinal: 2,
  verdict: 'FAIL',
};
const blocked = {
  blocked_claims: [claim, { claim_type: 'test_coverage', claim_id: null, ordinal: 3, verdict: 'FAIL' }],
};
const policy = 'The current verification policy requires attention.';
const blockedReasons = ['2 claim(s) carry a blocked verdict (FAIL): AC-002, ' + secret, policy];
const reasons = {
  'blocked claims': blockedReasons,
  'unsafe reference': blockedReasons,
  'extra details': blockedReasons,
  'misleading policy': [policy + secret],
  'scope and sections': [
    'semantic_review: ' + secret,
    '2 section(s) failed validation',
    '1 critical deterministic violation(s)',
    'hard-output score is 0.00',
  ],
  judgments: [
    '2 claim(s) carry a blocked verdict (FAIL): ' + secret,
    '1 claim(s) show cross-model judge disagreement: ' + secret,
    'Only 50% of subjective claims received a judge verdict (threshold: 100%).',
    secret,
    secret,
    'semantic_review\n::warning::' + secret,
  ],
  'no reason': [],
}[trial];
const define_refusal_v1 = {
  'blocked claims': blocked,
  'unsafe reference': { blocked_claims: [claim, { ...claim, claim_id: 'AC-003\n::warning::' + secret }] },
  'extra details': { ...blocked, rationale: secret },
}[trial];
try {
  if (trial === 'plan review') throw Error('PLAN_REVIEW_REQUIRED');
  if (trial === 'unknown plan error') throw Error('PLAN_PRIVATE_TEXT');
  if (trial === 'private exception') throw Error(secret);
  if (trial === 'no exception text') throw null;
  if (failure)
    requireReviewedDefine({
      status: 'failed',
      action: { reason: failure, step: secret, define_refusal_v1: blocked },
      activity,
    });
  else if (reasons)
    requireReviewedDefine({
      status: 'needs_attention',
      action: { summary: secret, outcome: { reasons }, define_refusal_v1 },
      activity,
    });
  else requireReviewedDefine({ status: trial === 'reviewed' ? 'define_reviewed' : secret });
  console.log('publish');
} catch (error) {
  console.error(publicGenerationError(error));
  process.exitCode = 1;
}
