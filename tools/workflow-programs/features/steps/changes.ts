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
  reviewsUntil,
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
 * The review runs of other pull requests since #7 opened: `foreign` of them, one a minute, newest first, then run 12 of
 * this head. GitHub lists the first thousand of a search by pages of 100, then empty pages, and `A..B` holds both ends
 * (read on this repository on 23 December 2026: page 11 of a search of 2,500 runs is empty).
 */
export const foreignReviews =
  (foreign: number) =>
  (s: Scenario): void => {
    const runs = [
      ...Array.from({ length: foreign }, (_, index) =>
        reviewRun(1000 + index, {
          display_title: `PR Review other ${'2'.repeat(40)}`,
          created_at: new Date(Date.UTC(2026, 11, 20) - index * 60_000).toISOString().replace('.000', ''),
        }),
      ),
      reviewRun(12, { created_at: '2026-12-01T09:05:00Z' }),
    ];
    for (let from = 0, search = REVIEW_LIST; from < runs.length; from += 999) {
      const found = runs.slice(from, from + 1000);
      for (let number = 1; number <= 11; number += 1)
        s.answers[page(search, number)] = { workflow_runs: found.slice(number * 100 - 100, number * 100) };
      search = reviewsUntil(found.at(-1)!['created_at'] as string);
    }
  };
/** A thousand review runs that `date` each one gives, so that nothing says where an older one would be. */
export const undatedReviews =
  (date?: string) =>
  (s: Scenario): void => {
    const run = reviewRun(1000, date === undefined ? {} : { created_at: date });
    const searches = [REVIEW_LIST, reviewsUntil(date ?? '')];
    for (const search of searches)
      for (let number = 1; number <= 11; number += 1)
        s.answers[page(search, number)] = { workflow_runs: number > 10 ? [] : Array(100).fill(run) };
  };
