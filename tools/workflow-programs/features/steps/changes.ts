// The changes the cases of the programs share: each one alters what GitHub or the event says in a base scenario.

import {
  APPROVALS,
  JOBS_OF,
  type Json,
  MERGED,
  MERGED_AT,
  REVIEW_PREDICATE,
  type Scenario,
  askedAgain,
  gateRun,
  pullRequest,
  reviewReceipt,
  reviewRun,
  reviewWoken,
  verdictJobs,
} from './fixtures.js';

/** A pull request once merged, by the commit MERGED unless told otherwise. */
export const merged = (pr = pullRequest()): Json => ({
  ...pr,
  state: 'closed',
  merged: true,
  merged_at: MERGED_AT,
  merge_commit_sha: MERGED,
});
export const withPr = (s: Scenario, more: Json): void => {
  s.pulls = [{ ...pullRequest(), ...more }];
};
/** A pull request that merges when nothing holds it: read again after the PUT, it is merged. */
export const mergedOnceAsked = (s: Scenario, pr = pullRequest()): void => {
  s.answers[`GET /repos/o/r/pulls/${String(pr['number'])}`] = { '(in turn)': [pr, merged(pr)] };
};
/** A new run of the file, for the gate run that woke an earlier one, which merged the pull request. */
export const mergedBefore = (s: Scenario, more: Json = {}): void => {
  s.event = askedAgain('50');
  s.pulls = [{ ...merged(), ...more }];
};
/** The pull request as GitHub would answer it without this key. */
export const withoutField = (s: Scenario, field: string): void => {
  const pr = Object.entries(pullRequest()).filter(([key]) => key !== field);
  s.pulls = [Object.fromEntries(pr)];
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
/** The gate run as the event of its own completion, the list and the read by its number all give it. */
export const gateIs = (s: Scenario, more: Json): void => {
  s.event = { repository: { full_name: 'o/r' }, workflow_run: gateRun(more) };
  s.gates = [gateRun(more)];
};
/** The gate run, sound in the event and the list, read again as something else. */
export const rereadGate = (s: Scenario, more: Json): void => {
  s.answers['GET /repos/o/r/actions/runs/50'] = gateRun(more);
};
export const decisions =
  (...given: Json[]) =>
  (s: Scenario): void => {
    s.answers[APPROVALS] = given;
  };
export const sourceOf = (s: Scenario): Json => (s.event as { workflow_run: Json }).workflow_run;
