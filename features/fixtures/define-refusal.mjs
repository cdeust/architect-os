import { publicGenerationError, requireReviewedDefine } from '../../scripts/define-refusal.mjs';

const trial = process.argv[2];
const activity = { last_batch: 'judge', reserved: 4, received: 3, account_refused: 2, receipt_refused: 1 };
const secret = 'SPEC_PRIVATE_CONTENT';
const failure = {
  budget: 'review_budget_exceeded: ' + secret,
  capacity: 'review_share: ' + secret,
  route: 'route_refused (reply_error): ' + secret,
  'unknown failure': secret,
}[trial];
const reasons = {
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
try {
  if (trial === 'plan review') throw Error('PLAN_REVIEW_REQUIRED');
  if (trial === 'unknown plan error') throw Error('PLAN_PRIVATE_TEXT');
  if (trial === 'private exception') throw Error(secret);
  if (trial === 'no exception text') throw null;
  if (failure)
    requireReviewedDefine({ status: 'failed', action: { reason: failure, step: secret }, activity });
  else if (reasons)
    requireReviewedDefine({
      status: 'needs_attention',
      action: { summary: secret, outcome: { reasons } },
      activity,
    });
  else requireReviewedDefine({ status: trial === 'reviewed' ? 'define_reviewed' : secret });
  console.log('publish');
} catch (error) {
  console.error(publicGenerationError(error));
  process.exitCode = 1;
}
