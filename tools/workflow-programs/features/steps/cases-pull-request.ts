// The cases on the pull request read again and the review runs of its head.

import { block, byReview, merged, mergedBefore, refused, withPr, withoutField } from './changes.js';
import {
  GATE_JOBS,
  GATE_LIST,
  HEAD,
  JOBS_OF,
  MERGED,
  PUSH_RUNS,
  REVIEWS,
  REVIEW_LIST,
  RUN_OF,
  filedReviews,
  REVIEW_PREDICATE,
  type Scenario,
  WOKEN,
  askedAgain,
  gateRun,
  gateWoken,
  headOn,
  page,
  reviewReceipt,
  reviewRun,
  verdictJobs,
} from './fixtures.js';

/** Each case: the base scenario with one change. */
export const PULL_REQUEST_CASES: Readonly<Record<string, (s: Scenario) => void>> = {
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
    s.pulls = [merged()];
  },
  'a merge of a run before this one': (s) => mergedBefore(s),
  'a merge of a run before this one, already tested on main': (s) => {
    mergedBefore(s);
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
  'a merge of a run before this one, whose push run judges nothing': (s) => {
    mergedBefore(s);
    s.answers[PUSH_RUNS] = { workflow_runs: [{ event: 'schedule' }] };
  },
  'a merge of a run before this one, whose gate and review cannot be read': (s) => {
    mergedBefore(s);
    s.answers[GATE_LIST] = refused;
    s.answers[GATE_JOBS] = refused;
    s.answers[REVIEWS] = refused;
    s.receipts = {};
  },
  'a merge of a run before this one, that a review woke': (s) => {
    mergedBefore(s);
    s.event = askedAgain('12');
  },
  'a merge of a run before this one, that the approval woke': (s) => {
    mergedBefore(s);
    s.event = askedAgain('70');
  },
  'a merge of an earlier attempt of this run': (s) => {
    mergedBefore(s);
    s.event = gateWoken();
    s.environment['GITHUB_RUN_ATTEMPT'] = '2';
  },
  'a merge in the second when the run that woke an earlier one began': (s) =>
    mergedBefore(s, { merged_at: WOKEN }),
  'a merge from before the run that woke an earlier one began': (s) =>
    mergedBefore(s, { merged_at: '2026-12-01T09:59:59Z' }),
  'a merge of a run before this one, whose commit GitHub does not say yet': (s) =>
    mergedBefore(s, { merge_commit_sha: null }),
  'a merge of a run before this one, given a run that does not say when it began': (s) => {
    mergedBefore(s);
    s.gates = [gateRun({ created_at: null })];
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
  'a head that moved': (s) => withPr(s, { head: headOn({ sha: '2'.repeat(40) }) }),
  'a head of a fork': (s) => withPr(s, { head: headOn({ repo: { full_name: 'fork/r' } }) }),
  'a base of another branch': (s) => withPr(s, { base: { ref: 'next', repo: { full_name: 'o/r' } } }),
  'a base of another repository': (s) => withPr(s, { base: { ref: 'main', repo: { full_name: 'x/r' } } }),
  'a head that is null': (s) => withPr(s, { head: null }),
  'a pull request refused': (s) => {
    s.answers['GET /repos/o/r/pulls/7'] = refused;
  },
  'pull requests that cannot be listed': (s) => {
    s.answers[page('/pulls?state=open&base=main&head=o:feature')] = refused;
  },
  'a block whose pull requests cannot be listed': (s) => {
    block(s);
    s.answers[page('/pulls?state=open&base=main&head=o:feature')] = refused;
  },
  'a block with no open pull request': (s) => {
    block(s);
    s.pulls = [];
  },
  'an approval of a branch with a line separator in its name': (s) => {
    Object.assign(
      s.answers,
      filedReviews(reviewRun(12, { display_title: `PR Review a\u0085b\u2028c\u00a0d ${HEAD}` })),
    );
  },
  'a review run whose title names two branches': (s) => {
    Object.assign(s.answers, filedReviews(reviewRun(12, { display_title: `PR Review a b ${HEAD}` })));
  },
  'no review run': (s) => {
    Object.assign(
      s.answers,
      filedReviews(reviewRun(12, { display_title: `PR Review feature ${'2'.repeat(40)}` })),
    );
  },
  'a review run without a verdict': (s) => {
    s.answers[JOBS_OF(12)] = verdictJobs('Verdict approve', 'skipped');
  },
  'an approval of a run that failed': (s) => {
    Object.assign(s.answers, filedReviews(reviewRun(12, { conclusion: 'failure' })));
  },
  'a newer review running': (s) => {
    Object.assign(
      s.answers,
      filedReviews(reviewRun(12), reviewRun(13, { status: 'in_progress', conclusion: null })),
    );
    s.answers[JOBS_OF(13)] = { jobs: [] };
  },
  'a newer review run again without a verdict': (s) => {
    Object.assign(s.answers, filedReviews(reviewRun(12), reviewRun(13, { run_attempt: 2 })));
    s.answers[JOBS_OF(13)] = { jobs: [] };
  },
  'an older review running': (s) => {
    Object.assign(
      s.answers,
      filedReviews(reviewRun(11, { status: 'in_progress', conclusion: null }), reviewRun(12)),
    );
    s.answers[JOBS_OF(11)] = { jobs: [] };
  },
  'a newer block over the approval': (s) => {
    Object.assign(s.answers, filedReviews(reviewRun(12), reviewRun(13, { conclusion: 'failure' })));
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
    Object.assign(s.answers, filedReviews(reviewRun(12), reviewRun(13)));
    s.answers[JOBS_OF(13)] = verdictJobs('Verdict approve');
  },
  'a review list of two pages': (s) => {
    // A run of the pull request may leave as many of this name as it wants: it is asked for once, and is no review.
    s.answers[REVIEWS] = { artifacts: Array.from({ length: 100 }, () => ({ workflow_run: { id: 11 } })) };
    s.answers[page(REVIEW_LIST, 2)] = { artifacts: [{ workflow_run: { id: 12 } }] };
    s.answers[RUN_OF(11)] = reviewRun(11, { event: 'pull_request' });
  },
  'a review list refused': (s) => {
    s.answers[REVIEWS] = { '(http status)': 500 };
  },
  'a review list that is not a list': (s) => {
    s.answers[REVIEWS] = { artifacts: {} };
  },
  'a review list whose artifact names no run': (s) => {
    s.answers[REVIEWS] = { artifacts: [{ workflow_run: {} }] };
  },
  'a review run refused': (s) => {
    s.answers[RUN_OF(12)] = { '(http status)': 500 };
  },
};
