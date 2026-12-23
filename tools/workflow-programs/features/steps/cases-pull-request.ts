// The cases on the pull request read again and the review runs of its head.

import {
  block,
  byReview,
  foreignReviews,
  merged,
  refused,
  undatedReviews,
  withPr,
  withoutField,
} from './changes.js';
import {
  GATE_JOBS,
  HEAD,
  JOBS_OF,
  MERGED,
  PUSH_RUNS,
  REVIEWS,
  REVIEW_LIST,
  REVIEW_PREDICATE,
  type Scenario,
  gateRun,
  page,
  reviewReceipt,
  reviewRun,
  verdictJobs,
} from './fixtures.js';

/** Each case: the base scenario with one change. */
export const PULL_REQUEST_CASES: Readonly<Record<string, (s: Scenario) => void>> = {
  '99 review runs of other pull requests': foreignReviews(99),
  '199 review runs of other pull requests': foreignReviews(199),
  '1099 review runs of other pull requests': foreignReviews(1099),
  '998 review runs of other pull requests': foreignReviews(998),
  '999 review runs of other pull requests': foreignReviews(999),
  '2199 review runs of other pull requests': foreignReviews(2199),
  'a thousand review runs without a date': undatedReviews(),
  'a thousand review runs of one second': undatedReviews('2026-12-20T00:00:00Z'),
  'a thousand review runs whose date adds to the query': undatedReviews('2026&x=1'),
  'the base': () => undefined,
  'a block': block,
  'a block whose gate run is refused': (s) => {
    block(s);
    s.answers['GET /repos/o/r/actions/runs/50'] = refused;
    s.answers[GATE_JOBS] = refused;
  },
  'a block woken by its review': (s) => {
    block(s);
    byReview(s);
  },
  'an approval woken by its review': byReview,
  'a merged pull request': (s) => {
    s.answers['GET /repos/o/r/pulls/7'] = merged();
    s.event = { repository: { full_name: 'o/r' }, workflow_run: gateRun({ pull_requests: [] }) };
  },
  'a merged pull request already tested on main': (s) => {
    s.answers['GET /repos/o/r/pulls/7'] = merged();
    // The first row of a full page covers the commit: the next page is never read.
    s.answers[PUSH_RUNS] = {
      workflow_runs: [
        {
          event: 'push',
          head_sha: MERGED,
          path: '.github/workflows/gate-push.yml',
          head_branch: 'main',
          status: 'completed',
          conclusion: 'failure',
        },
        ...Array.from({ length: 99 }, () => ({ event: 'schedule' })),
      ],
    };
  },
  'a merged pull request whose push run judges nothing': (s) => {
    s.answers['GET /repos/o/r/pulls/7'] = merged();
    s.answers[PUSH_RUNS] = { workflow_runs: [{ event: 'schedule' }] };
  },
  'a merged pull request whose review woke the resolver': (s) => {
    s.answers['GET /repos/o/r/pulls/7'] = merged();
    byReview(s);
  },
  'a merged pull request whose merge commit is short': (s) => {
    s.answers['GET /repos/o/r/pulls/7'] = { ...merged(), merge_commit_sha: 'abc' };
  },
  'a draft': (s) => withPr(s, { draft: true }),
  'a draft that blocks': (s) => {
    block(s);
    withPr(s, { draft: true });
  },
  'a draft with a label that holds the merge': (s) => withPr(s, { draft: true, labels: [{ name: 'hold' }] }),
  'a closed draft': (s) => withPr(s, { state: 'closed', merged: false, draft: true }),
  'a pull request without its draft state': (s) => withoutField(s, 'draft'),
  'a draft state that is text': (s) => withPr(s, { draft: 'true' }),
  'a closed pull request': (s) => withPr(s, { state: 'closed', merged: false }),
  'a draft state that is not a boolean': (s) => withPr(s, { draft: null }),
  'a title that holds the merge': (s) => withPr(s, { title: 'WIP: Do Not Merge yet' }),
  'a label that holds the merge': (s) => withPr(s, { labels: [{ name: 'other' }, { name: 'Do-Not-Merge' }] }),
  'a label named hold': (s) => withPr(s, { labels: [{ name: 'HOLD' }] }),
  'a title that is not text': (s) => withPr(s, { title: 7 }),
  'a pull request without its title': (s) => withoutField(s, 'title'),
  'a pull request without its labels': (s) => withoutField(s, 'labels'),
  'a label without its name': (s) => withPr(s, { labels: [{ id: 1 }] }),
  'labels that are not a list': (s) => withPr(s, { labels: 'hold' }),
  'a head that moved': (s) => withPr(s, { head: { sha: '2'.repeat(40), repo: { full_name: 'o/r' } } }),
  'a head of a fork': (s) => withPr(s, { head: { sha: HEAD, repo: { full_name: 'fork/r' } } }),
  'a base of another branch': (s) => withPr(s, { base: { ref: 'next', repo: { full_name: 'o/r' } } }),
  'a base of another repository': (s) => withPr(s, { base: { ref: 'main', repo: { full_name: 'x/r' } } }),
  'a head that is null': (s) => withPr(s, { head: null }),
  'a pull request refused': (s) => {
    s.answers['GET /repos/o/r/pulls/7'] = refused;
  },
  'no review run': (s) => {
    s.answers[REVIEWS] = {
      workflow_runs: [reviewRun(12, { display_title: `PR Review feature ${'2'.repeat(40)}` })],
    };
  },
  'a review run without a verdict': (s) => {
    s.answers[JOBS_OF(12)] = verdictJobs('Verdict approve', 'skipped');
  },
  'an approval of a run that failed': (s) => {
    s.answers[REVIEWS] = { workflow_runs: [reviewRun(12, { conclusion: 'failure' })] };
  },
  'a newer review running': (s) => {
    s.answers[REVIEWS] = {
      workflow_runs: [reviewRun(12), reviewRun(13, { status: 'in_progress', conclusion: null })],
    };
    s.answers[JOBS_OF(13)] = { jobs: [] };
  },
  'a newer review run again without a verdict': (s) => {
    s.answers[REVIEWS] = { workflow_runs: [reviewRun(12), reviewRun(13, { run_attempt: 2 })] };
    s.answers[JOBS_OF(13)] = { jobs: [] };
  },
  'an older review running': (s) => {
    s.answers[REVIEWS] = {
      workflow_runs: [reviewRun(11, { status: 'in_progress', conclusion: null }), reviewRun(12)],
    };
    s.answers[JOBS_OF(11)] = { jobs: [] };
  },
  'a newer block over the approval': (s) => {
    s.answers[REVIEWS] = { workflow_runs: [reviewRun(12), reviewRun(13, { conclusion: 'failure' })] };
    s.answers[JOBS_OF(13)] = verdictJobs('Verdict block');
    s.receipts[REVIEW_PREDICATE] = [
      reviewReceipt(
        { run_id: 13, verdict: 'block', severity: { blocker: 1, note: 0 } },
        {
          runInvocationURI: 'https://github.com/o/r/actions/runs/13/attempts/1',
        },
      ),
    ];
  },
  'a newer approval over the block': (s) => {
    block(s);
    s.answers[REVIEWS] = { workflow_runs: [reviewRun(12), reviewRun(13)] };
    s.answers[JOBS_OF(13)] = verdictJobs('Verdict approve');
  },
  'a review list of two pages': (s) => {
    const others = Array.from({ length: 100 }, (_, index) =>
      reviewRun(index + 100, { display_title: `PR Review feature ${'2'.repeat(40)}` }),
    );
    s.answers[REVIEWS] = { workflow_runs: others };
    s.answers[page(REVIEW_LIST, 2)] = { workflow_runs: [reviewRun(12)] };
  },
  'a review list refused': (s) => {
    s.answers[REVIEWS] = { '(http status)': 500 };
  },
  'a review list that is not a list': (s) => {
    s.answers[REVIEWS] = { workflow_runs: {} };
  },
  'a creation date that is not a date': (s) => withPr(s, { created_at: '2026-12-01 09:00' }),
  'a creation date that is a number': (s) => withPr(s, { created_at: 20261201 }),
  'a pull request without its creation date': (s) => withoutField(s, 'created_at'),
  'a creation date that adds to the query': (s) => withPr(s, { created_at: '2026&x=1' }),
};
