// The job `merge` of pipeline-after-merge.yml: the pull request the resolver approved, its head pinned, merged only
// while nothing holds it, what would decide on main after it was proved together, its owner approves that head, and
// the review the decision judged is still the latest verdict of the head with no newer review unsettled; an already
// merged one passed on. A read that fails merges nothing (docs/design/journal/407.md, 430.md).
// Sources: https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request,
// https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request
import { ADVANCED, fullSha, prIdentity } from '#workflow-programs/domain/gate-run.js';
import { type Fields, get, isRecord } from '#workflow-programs/domain/json.js';
import type { Decide, Forge } from '#workflow-programs/domain/ports.js';
import { LostAnswer, demand, said } from '#workflow-programs/domain/refusal.js';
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

/**
 * A re-run replays the file of its first attempt, and keeps what the jobs it does not run decided then. It posts no check
 * and merges nothing: it asks for a new run, which reads everything again (docs/design/journal/416.md, 445.md).
 */
export const REPLAYED =
  'a re-run posts no check and merges nothing; a new run decides with what main has now';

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

/**
 * The merge, asked for once. From there on nothing is settled until the pull request says that it is merged: a refusal can
 * be that of a main that just moved, and an answer that is lost, or that GitHub does not confirm yet, can hide a merge. A
 * new run reads which.
 */
async function mergeOnce(forge: Forge, path: string, repository: string, head: string): Promise<string> {
  try {
    // `sha` pins the head: GitHub refuses the merge when the head is no longer this commit (the REST form of
    // --match-head-commit).
    const result = await forge.request('PUT', `${path}/merge`, { sha: head, merge_method: 'squash' });
    demand(isRecord(result) && get(result, 'merged') === true, 'GitHub did not confirm a completed merge');
    const sha = fullSha(get(result, 'sha'));
    // The merge constrains only the head, not the base: the pull request read again must report this exact merge commit
    // and the head decided on.
    const after = await forge.request('GET', path);
    demand(isRecord(after), 'GitHub returned no pull request');
    prIdentity(after, repository, head);
    demand(
      get(after, 'merged') === true && get(after, 'merge_commit_sha') === sha,
      'PR does not confirm the returned merge commit',
    );
    return sha;
  } catch (error) {
    throw new LostAnswer(said(error));
  }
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
  if (isRerun(environment)) return { again: 'true', reason: REPLAYED };
  demand(decision === 'approve', 'the decision is neither approve nor already-merged');
  const head = headOf(environment);
  const path = `/repos/${repository}/pulls/${number}`;
  const pr = await forge.request('GET', path);
  demand(isRecord(pr), 'GitHub returned no pull request');
  // A person merged it meanwhile: the push of that merge starts the gate on main; nothing is left to this run.
  demand(get(pr, 'merged') !== true, MERGED_MEANWHILE);
  prIdentity(pr, repository, head);
  await admitMerge(pr, head, forge, repository);
  if (isOutdated(environment, decide)) return { again: 'true', reason: OUTDATED };
  // The last read before the PUT: nothing between it and the PUT but this process. The review is read after the
  // approval, since the ruleset of main checks the approval again at the PUT and nothing there checks the review.
  const latest = await latestReview(forge, head, repository);
  demand(reviewOf(latest.run) === environment['REVIEW'], STALE);
  demand(!latest.unsettled, UNSETTLED);
  const sha = await mergeOnce(forge, path, repository, head);
  return {
    tested_sha: sha,
    run_tests: 'true',
    pr_number: number,
    reason: 'Test the confirmed protected merge commit',
  };
}
