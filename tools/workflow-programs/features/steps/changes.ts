// The changes the cases of the programs share: each one alters what GitHub or the event says in a base scenario.

import {
  APPROVALS,
  JOBS_OF,
  type Json,
  MERGED,
  REVIEW_LIST,
  REVIEW_PREDICATE,
  type Scenario,
  gateRun,
  page,
  pullRequest,
  reviewReceipt,
  reviewRun,
  reviewWoken,
  verdictJobs,
} from './fixtures.js';

export const merged = (): Json => ({
  ...pullRequest(),
  state: 'closed',
  merged: true,
  merge_commit_sha: MERGED,
});
export const withPr = (s: Scenario, more: Json): void => {
  s.answers['GET /repos/o/r/pulls/7'] = { ...pullRequest(), ...more };
};
/** The pull request as GitHub would answer it without this key. */
export const withoutField = (s: Scenario, field: string): void => {
  const pr = Object.entries(pullRequest()).filter(([key]) => key !== field);
  s.answers['GET /repos/o/r/pulls/7'] = Object.fromEntries(pr);
};
export const block = (s: Scenario): void => {
  s.answers[JOBS_OF(12)] = verdictJobs('Verdict block');
  s.receipts[REVIEW_PREDICATE] = [reviewReceipt({ verdict: 'block', severity: { blocker: 1, note: 0 } })];
};
export const refused = { '(http status)': 403 };
export const byReview = (s: Scenario): void => {
  s.event = reviewWoken();
};
export const byApproval = (s: Scenario): void => {
  s.event = {
    repository: { full_name: 'o/r' },
    workflow_run: { id: 70, event: 'pull_request_review', conclusion: 'success' },
  };
};
/** The gate run as the event of its own completion and as the read by its number both give it. */
export const gateIs = (s: Scenario, more: Json): void => {
  s.event = { repository: { full_name: 'o/r' }, workflow_run: gateRun(more) };
  s.answers['GET /repos/o/r/actions/runs/50'] = gateRun(more);
};
/** The gate run, sound in the event or the list, read again as something else. */
export const rereadGate = (s: Scenario, more: Json): void => {
  s.answers['GET /repos/o/r/actions/runs/50'] = gateRun(more);
};
export const decisions =
  (...given: Json[]) =>
  (s: Scenario): void => {
    s.answers[APPROVALS] = given;
  };
export const sourceOf = (s: Scenario): Json => (s.event as { workflow_run: Json }).workflow_run;

/**
 * The review runs of other pull requests since #7 opened: `foreign` of them, newest first, then run 12 of this head,
 * paged by 100 as GitHub lists them. What the programs read grows with them.
 */
export const foreignReviews =
  (foreign: number) =>
  (s: Scenario): void => {
    const runs = [
      ...Array.from({ length: foreign }, (_, index) =>
        reviewRun(1000 + index, { display_title: `PR Review other ${'2'.repeat(40)}` }),
      ),
      reviewRun(12),
    ];
    for (let start = 0, number = 1; start <= runs.length; start += 100, number += 1) {
      s.answers[page(REVIEW_LIST, number)] = { workflow_runs: runs.slice(start, start + 100) };
    }
  };
