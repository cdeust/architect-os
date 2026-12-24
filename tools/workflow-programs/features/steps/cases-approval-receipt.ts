// The cases on the owner's approval, the receipts, and the wake by a review.

import { block, byApproval, byReview, decisions, refused, withPr } from './changes.js';
import {
  APPROVALS,
  GATE_JOBS,
  GATE_RECEIPT,
  OLD_PREDICATE,
  REVIEW_PREDICATE,
  type Scenario,
  decision,
  filedReviews,
  gateJob,
  gateReceipt,
  gateRun,
  headOn,
  notice,
  page,
  pullRequest,
  reviewReceipt,
  reviewRun,
} from './fixtures.js';

/** Each case: the base scenario with one change. */
export const APPROVAL_RECEIPT_CASES: Readonly<Record<string, (s: Scenario) => void>> = {
  'the approval of the owner': byApproval,
  'the approval of the owner on a blocked head': (s) => {
    block(s);
    byApproval(s);
  },
  'an approval that came before the gate began': (s) => {
    byApproval(s);
    s.gates = [];
  },
  'an approval that came before the gate ended': (s) => {
    byApproval(s);
    s.gates = [gateRun({ status: 'in_progress', conclusion: null })];
  },
  'an approval that came before the review': (s) => {
    byApproval(s);
    Object.assign(s.answers, filedReviews());
  },
  'a notice of another file': (s) => {
    byApproval(s);
    s.answers['GET /repos/o/r/actions/runs/70'] = notice({ path: '.github/workflows/other.yml' });
  },
  'a notice of another event': (s) => {
    byApproval(s);
    s.answers['GET /repos/o/r/actions/runs/70'] = notice({ event: 'pull_request' });
  },
  'a notice that has not completed': (s) => {
    byApproval(s);
    s.answers['GET /repos/o/r/actions/runs/70'] = notice({ status: 'in_progress' });
  },
  'a notice that was skipped': (s) => {
    byApproval(s);
    s.answers['GET /repos/o/r/actions/runs/70'] = notice({ conclusion: 'skipped' });
  },
  'a notice on a head of a fork': (s) => {
    byApproval(s);
    s.answers['GET /repos/o/r/actions/runs/70'] = notice({ head_repository: { full_name: 'fork/r' } });
  },
  'a notice whose head is short': (s) => {
    byApproval(s);
    s.answers['GET /repos/o/r/actions/runs/70'] = notice({ head_sha: 'abc' });
  },
  'a notice that claims an approval nobody gave': (s) => {
    byApproval(s);
    s.answers['GET /repos/o/r/actions/runs/70'] = notice({ approved: true });
    s.answers[APPROVALS] = [];
  },
  'no approval': decisions(),
  'an approval of an older head': decisions(decision({ commit_id: '2'.repeat(40) })),
  'an approval of another account': decisions(decision({ user: { login: 'x', type: 'User' } })),
  'an approval of an App named as the owner': decisions(decision({ user: { login: 'o', type: 'Bot' } })),
  'an approval of an account that is gone': decisions(decision({ user: null })),
  'an approval, then changes requested': decisions(decision(), decision({ state: 'CHANGES_REQUESTED' })),
  'an approval, then dismissed': decisions(decision(), decision({ state: 'DISMISSED' })),
  'changes requested, then an approval': decisions(decision({ state: 'CHANGES_REQUESTED' }), decision()),
  'an approval, then a comment': decisions(
    decision(),
    decision({ state: 'COMMENTED', commit_id: '2'.repeat(40) }),
  ),
  'an approval, then changes another account requests': decisions(
    decision(),
    decision({ user: { login: 'x', type: 'User' }, state: 'CHANGES_REQUESTED' }),
  ),
  'an approval on the second page': (s) => {
    s.answers[APPROVALS] = Array.from({ length: 100 }, () => decision({ state: 'COMMENTED' }));
    s.answers[page('/pulls/7/reviews', 2)] = [decision()];
  },
  'a pull request the owner opened': (s) => withPr(s, { user: { login: 'o', type: 'User' } }),
  'a pull request whose author is gone': (s) => withPr(s, { user: null }),
  'the approvals refused': (s) => {
    s.answers[APPROVALS] = refused;
  },
  'a block whose required receipt is refused': (s) => {
    block(s);
    s.reviewRequired = true;
    s.receipts[REVIEW_PREDICATE] = { '(refusal)': 'gh attestation verify did not complete' };
  },
  'a block whose required receipt disagrees': (s) => {
    block(s);
    s.reviewRequired = true;
    s.receipts[REVIEW_PREDICATE] = [reviewReceipt()];
  },
  'a block whose required receipt agrees': (s) => {
    block(s);
    s.reviewRequired = true;
  },
  'a gate whose macOS job failed': (s) => {
    s.answers[GATE_JOBS] = {
      jobs: [gateJob(1, 'gate-linux'), gateJob(2, 'gate-macos', { conclusion: 'failure' })],
    };
  },
  'a gate whose Linux job is running again': (s) => {
    s.answers[GATE_JOBS] = {
      jobs: [gateJob(1, 'gate-linux', { status: 'in_progress' }), gateJob(2, 'gate-macos')],
    };
  },
  'a gate without its Linux job': (s) => {
    s.answers[GATE_JOBS] = { jobs: [gateJob(2, 'gate-macos')] };
  },
  'a gate run without a receipt': (s) => {
    delete s.receipts[GATE_RECEIPT];
  },
  'a gate receipt the verifier did not complete': (s) => {
    s.receipts[GATE_RECEIPT] = { '(refusal)': 'gh attestation verify did not complete' };
  },
  'a gate receipt that no verified answer gives': (s) => {
    s.receipts[GATE_RECEIPT] = [];
  },
  'a gate receipt from before the pull requests were named': (s) => {
    delete s.receipts[GATE_RECEIPT];
    s.receipts[OLD_PREDICATE] = [gateReceipt({}, {}, { predicateType: OLD_PREDICATE })];
  },
  'a gate receipt from before, that did not come': (s) => {
    delete s.receipts[GATE_RECEIPT];
    s.receipts[OLD_PREDICATE] = { '(lost)': 'the words of the network' };
  },
  'a gate receipt that names no pull request': (s) => {
    s.receipts[GATE_RECEIPT] = [gateReceipt({ pull_request: null })];
  },
  'a gate receipt without the proof of the commit': (s) => {
    s.receipts[GATE_RECEIPT] = [gateReceipt({ tested_sha: '9'.repeat(40) })];
  },
  'two gate receipts, the second alone with the proof of the commit': (s) => {
    s.receipts[GATE_RECEIPT] = [gateReceipt({ tested_sha: '9'.repeat(40) }), gateReceipt()];
  },
  'a gate receipt of a merge into another branch': (s) => {
    s.receipts[GATE_RECEIPT] = [gateReceipt({ base_ref: 'step/x' })];
  },
  'a review woken on a review not completed': (s) => {
    byReview(s);
    s.answers['GET /repos/o/r/actions/runs/12'] = reviewRun(12, { status: 'in_progress' });
  },
  'a review woken on a run of a fork': (s) => {
    byReview(s);
    s.answers['GET /repos/o/r/actions/runs/12'] = reviewRun(12, { head_repository: { full_name: 'fork/r' } });
  },
  'a review woken on a run of another file': (s) => {
    byReview(s);
    s.answers['GET /repos/o/r/actions/runs/12'] = reviewRun(12, { path: '.github/workflows/other.yml' });
  },
  'a review woken on a run read again with another id': (s) => {
    byReview(s);
    s.answers['GET /repos/o/r/actions/runs/12'] = reviewRun(13);
  },
  'a review woken without an id': (s) => {
    s.event = { repository: { full_name: 'o/r' }, workflow_run: { id: 0, event: 'workflow_run' } };
  },
  'a review woken on a head whose pull requests are elsewhere': (s) => {
    byReview(s);
    s.pulls = [
      { ...pullRequest(), number: 8, head: headOn({ sha: '2'.repeat(40) }) },
      { ...pullRequest(), number: 9, head: headOn({ repo: { full_name: 'fork/r' } }) },
      { ...pullRequest(), number: 10, base: { ref: 'next', repo: { full_name: 'o/r' } } },
      { ...pullRequest(), number: 11, base: { ref: 'main', repo: { full_name: 'x/r' } } },
      pullRequest(),
    ];
  },
  'a review receipt refused': (s) => {
    s.receipts[REVIEW_PREDICATE] = { '(refusal)': 'gh attestation verify refused the receipt' };
  },
  'a review receipt that did not come': (s) => {
    s.receipts[REVIEW_PREDICATE] = { '(lost)': 'the words of the network' };
  },
  'a review receipt required that did not come': (s) => {
    s.reviewRequired = true;
    s.receipts[REVIEW_PREDICATE] = { '(lost)': 'the words of the network' };
  },
  'a gate receipt that did not come': (s) => {
    s.receipts[GATE_RECEIPT] = { '(lost)': 'the words of the network' };
  },
  'a review receipt that disagrees': (s) => {
    s.receipts[REVIEW_PREDICATE] = [
      reviewReceipt({ verdict: 'block', severity: { blocker: 2, note: 3 }, codex: null }),
    ];
  },
  'a review receipt required and verified': (s) => {
    s.reviewRequired = true;
  },
  'a review receipt required and refused': (s) => {
    s.reviewRequired = true;
    s.receipts[REVIEW_PREDICATE] = [];
  },
  'a review receipt required that disagrees': (s) => {
    s.reviewRequired = true;
    s.receipts[REVIEW_PREDICATE] = [reviewReceipt({ verdict: 'block', severity: { blocker: 1, note: 0 } })];
  },
  'a review run that names no attempt': (s) => {
    Object.assign(s.answers, filedReviews(reviewRun(12, { run_attempt: null })));
  },
};
