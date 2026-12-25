// The job `merge` of pipeline-after-merge.yml: the pull request the resolver approved, its head pinned, merged only
// while nothing holds it, what would decide on main after it was proved together, its owner approves that head, and
// the review the decision judged is still the latest verdict of the head with no newer review unsettled; an already
// merged one passed on. A read that fails merges nothing (docs/design/journal/407.md, 430.md).
// Sources: https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request,
// https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request
import { ADVANCED, fullSha, prIdentity } from '#workflow-programs/domain/gate-run.js';
import { type Fields, get, isRecord, repositoryName } from '#workflow-programs/domain/json.js';
import type { Decide, Forge } from '#workflow-programs/domain/ports.js';
import { demand } from '#workflow-programs/domain/refusal.js';
import { reviewOf } from '#workflow-programs/domain/review.js';
import {
  type Environment,
  headOf,
  isRerun,
  pullRequestOf,
  repositoryOf,
  surfacesOf,
  testedOf,
} from '#workflow-programs/application/environment.js';
import { STALE, UNSETTLED, admitMerge, latestReview } from '#workflow-programs/application/reading.js';

const MERGED_MEANWHILE = 'PR merged since the decision';

/** A merge that would give main decisions that no run proved together: the next gate run of the branch proves them. */
export const UNPROVED =
  'merge held: with main as it is now, what decides (rattle/surface.json) is neither what the gate of this head proved ' +
  'nor what main has; merge main into its branch: the gate of that new head proves both together, and with its review ' +
  'and its approval it merges';

export const CONFLICT = 'merge held: this head conflicts with main as it is now; merge main into its branch';

/** A merge whose turn came after another one changed what decides: nothing that this run decided is taken. */
export const OUTDATED =
  'merge held: what decides (rattle/surface.json) changed on main since this run decided; a new run decides with what ' +
  'main has now';

/** A re-run that finds the pull request merged otherwise than its own run decided: that commit is on main all the same. */
export const NOT_THIS_MERGE =
  'a re-run passes on the merge of its own head into main, and GitHub gives another: start gate-push.yml ' +
  'on main with that commit, unless a run judged it';

/** What waits: a draft, decisions that no run proved with those of main, a conflict, an approval withdrawn, a moved head, a merge made meanwhile; another run brings what is missing. */
export const MERGE_WAITING = ['merge held:', ADVANCED, MERGED_MEANWHILE] as const;

/** What the resolver confirmed of a pull request already merged: its commit, and whether to test it. */
function confirmed(environment: Environment, number: string): Readonly<Record<string, string>> {
  const sha = testedOf(environment);
  const runTests = environment['RUN_TESTS'];
  demand(runTests === 'true' || runTests === 'false', 'the resolver did not say whether to test');
  return {
    tested_sha: sha,
    run_tests: runTests,
    pr_number: number,
    reason: 'Already merged, confirmed by the resolver',
  };
}

/**
 * Whether GitHub gives this pull request as the merge that was asked for: this commit, of the head decided on, into main
 * (`confirmed_has_all`, rattle/gate_admission/proofs/Properties.antt). It is asked once GitHub says that the merge is
 * made. Nothing waits any more then: another head, which `prIdentity` lets wait before a merge, is a failure after it
 * (`another_head_is_unconfirmed`; docs/design/journal/429.md).
 */
function isConfirmed(pr: Fields, sha: string, repository: string, head: string, decide: Decide): boolean {
  const from = get(pr, 'head', {});
  const into = get(pr, 'base', {});
  const answer = decide('confirmation', {
    is_merged: get(pr, 'merged') === true,
    this_commit: get(pr, 'merge_commit_sha') === sha,
    this_head: repositoryName(from, 'repo') === repository && get(from, 'sha') === head,
    into_main: repositoryName(into, 'repo') === repository && get(into, 'ref') === 'main',
  });
  return answer === 'confirmed';
}

/**
 * A re-run posts no check and merges nothing. It is started when an earlier attempt failed, and that one may have merged
 * before it did (its answer lost, or the read that confirms it): the commit on main is then passed on to its test.
 * Anything else is red, a decision to block too: a job that failed before it, re-run, left the head without its check.
 */
function mergedBefore(
  pr: Fields,
  repository: string,
  head: string,
  number: string,
  decide: Decide,
): Readonly<Record<string, string>> {
  demand(
    get(pr, 'merged') === true,
    'a re-run posts no check and merges nothing: start pipeline-after-merge.yml on main with the number of the run that ' +
      'woke it, or approve the head again',
  );
  // The answer of the PUT is lost with the attempt that had it: the commit is the one that the pull request gives.
  const sha = fullSha(get(pr, 'merge_commit_sha'));
  demand(isConfirmed(pr, sha, repository, head, decide), NOT_THIS_MERGE);
  return {
    tested_sha: sha,
    run_tests: 'true',
    pr_number: number,
    reason: 'Test the commit an earlier attempt merged',
  };
}

/**
 * Whether the files this run decided with are still those of main, which one with other files has to decide again when they
 * are not (`not_current_is_outdated`, rattle/gate_admission/proofs/Properties.antt). When they are, what git makes of the
 * head and of main as it is now takes the decisions that the gate proved, or those that main has already
 * (`proved_is_judged_or_main`), or nothing merges. The step before this one reads main and makes the merge.
 */
function isOutdated(environment: Environment, decide: Decide): boolean {
  const { run, proved, main, merged } = surfacesOf(environment);
  demand(merged !== '', CONFLICT);
  const answer = decide('merge', {
    is_current: run === main,
    is_judged: merged === proved,
    is_mains: merged === main,
  });
  demand(answer !== 'stale', UNPROVED);
  return answer !== 'proved';
}

export async function merge(
  environment: Environment,
  forge: Forge,
  decide: Decide,
): Promise<Readonly<Record<string, string>>> {
  const repository = repositoryOf(environment);
  const number = pullRequestOf(environment);
  const decision = environment['DECISION'];
  if (decision === 'already-merged') return confirmed(environment, number);
  const rerun = isRerun(environment);
  demand(
    decision === 'approve' || (rerun && decision === 'block'),
    'the decision is neither approve nor already-merged',
  );
  const head = headOf(environment);
  const path = `/repos/${repository}/pulls/${number}`;
  const pr = await forge.request('GET', path);
  demand(isRecord(pr), 'GitHub returned no pull request');
  if (rerun) return mergedBefore(pr, repository, head, number, decide);
  // A person merged it meanwhile: the push of that merge starts the gate on main; nothing is left to this run.
  demand(get(pr, 'merged') !== true, MERGED_MEANWHILE);
  prIdentity(pr, repository, head);
  await admitMerge(pr, head, forge, repository);
  if (isOutdated(environment, decide)) return { again: 'true', reason: OUTDATED };
  // The last read before the PUT: nothing between it and the PUT but this process. The review is read after the
  // approval, since the ruleset of main checks the approval again at the PUT and nothing there checks the review.
  const latest = await latestReview(forge, pr, head, repository);
  demand(reviewOf(latest.run) === environment['REVIEW'], STALE);
  demand(!latest.unsettled, UNSETTLED);
  // `sha` pins the head: GitHub refuses the merge when the head is no longer this commit (the REST form of
  // --match-head-commit).
  const result = await forge.request('PUT', `${path}/merge`, { sha: head, merge_method: 'squash' });
  demand(isRecord(result) && get(result, 'merged') === true, 'GitHub did not confirm a completed merge');
  const sha = fullSha(get(result, 'sha'));
  // The merge constrains only the head, not the base: the pull request read again must report this exact merge commit,
  // the head decided on and main.
  const after = await forge.request('GET', path);
  demand(isRecord(after), 'GitHub returned no pull request');
  demand(isConfirmed(after, sha, repository, head, decide), 'PR does not confirm the returned merge commit');
  return {
    tested_sha: sha,
    run_tests: 'true',
    pr_number: number,
    reason: 'Test the confirmed protected merge commit',
  };
}
