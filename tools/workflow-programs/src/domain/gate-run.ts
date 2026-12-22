// What a gate run of a pull request must be for a merge, and what its pull request must be (docs/design/journal/407.md).
// Source of the fields: https://docs.github.com/en/rest/actions/workflow-runs#get-a-workflow-run and
// https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run.
import {
  type Fields,
  get,
  isEmpty,
  isPositive,
  isRecord,
  item,
  list,
  repositoryName,
} from '#workflow-programs/domain/json.js';
import { ShapeError, demand } from '#workflow-programs/domain/refusal.js';

const SHA = /^[0-9a-f]{40}$/;

/** A head nothing merges: its code comes from another repository, so no review and no verdict (journal 419). */
export const FORK =
  'merge held: the head is a branch of another repository, whose commits a maintainer takes on a branch of this one';

export function fullSha(value: unknown): string {
  demand(typeof value === 'string' && SHA.test(value), 'GitHub did not return a full commit SHA');
  return value;
}

/** A completed, successful run of this repository's gate.yml on a pull request branch, with an id and an attempt. */
export function validateRun(run: unknown, repository: string): asserts run is Fields {
  demand(isRecord(run), 'missing workflow_run');
  demand(get(run, 'event') === 'pull_request', 'source event is not pull_request');
  demand(
    get(run, 'status') === 'completed' && get(run, 'conclusion') === 'success',
    'source Pipeline did not complete successfully',
  );
  demand(repositoryName(run, 'head_repository') === repository, FORK);
  demand(
    get(run, 'path') === '.github/workflows/gate.yml' && get(run, 'name') === 'gate',
    'source workflow differs',
  );
  const branch = get(run, 'head_branch');
  demand(
    !(branch === undefined || branch === null || branch === '' || branch === 'main'),
    'source must be a PR branch outside main',
  );
  demand(isPositive(get(run, 'id')), 'invalid source run ID');
  demand(isPositive(get(run, 'run_attempt')), 'invalid source run attempt');
  fullSha(get(run, 'head_sha'));
}

/**
 * The pull requests into main GitHub binds the run to, none when it names no pull request at all. A run bound to pull
 * requests into other branches alone (a stage of the loop) is a wait: a person merges those, and its receipt names the
 * branch it was judged against.
 */
export function boundToMain(run: unknown): readonly unknown[] {
  const listed = get(run, 'pull_requests');
  const bound = isEmpty(listed) ? [] : list(listed);
  const main = bound.filter((pr) => get(get(pr, 'base', {}), 'ref') === 'main');
  demand(
    bound.length === 0 || main.length > 0,
    'merge held: the pull request goes to another branch than main',
  );
  return main;
}

/** The jobs of the gate a merge requires: one of each name, completed in success (owner rule 2026-10-29). */
export const REQUIRED_JOBS = ['gate-linux', 'gate-macos'] as const;

export function validateJobs(jobs: readonly Fields[]): void {
  for (const name of REQUIRED_JOBS) {
    const matching = jobs.filter((job) => get(job, 'name') === name);
    demand(matching.length === 1, `source merge gate requires exactly one ${name} job`);
    const job = matching[0];
    demand(
      get(job, 'status') === 'completed' && get(job, 'conclusion') === 'success',
      `source merge gate requires completed ${name}`,
    );
  }
}

/**
 * The latest attempt of each job of a run, added one row at a time as GitHub pages them: the list with filter=all holds
 * the jobs kept from earlier attempts (https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run).
 * Each job is of this run and its head, has its own id, and at most one job of a name per attempt.
 */
export class EffectiveJobs {
  readonly #run: Fields;
  readonly #attempts = new Map<string, Map<number, Fields>>();
  readonly #identities = new Set<number>();

  constructor(run: Fields) {
    this.#run = run;
  }

  add(job: unknown): void {
    const attempt = get(job, 'run_attempt');
    const identity = get(job, 'id');
    const name = get(job, 'name');
    demand(
      isPositive(attempt) && attempt <= (item(this.#run, 'run_attempt') as number),
      'invalid job attempt',
    );
    demand(isPositive(identity) && !this.#identities.has(identity), 'invalid or duplicate job identity');
    demand(
      get(job, 'run_id') === item(this.#run, 'id') && get(job, 'head_sha') === item(this.#run, 'head_sha'),
      'job source identity differs',
    );
    demand(typeof name === 'string', 'invalid job name');
    this.#identities.add(identity);
    const attempts = this.#attempts.get(name) ?? new Map<number, Fields>();
    demand(!attempts.has(attempt), 'duplicate job name in one attempt');
    this.#attempts.set(name, attempts.set(attempt, job as Fields));
  }

  get jobs(): Fields[] {
    return [...this.#attempts.values()].map(
      (attempts) => attempts.get(Math.max(...attempts.keys())) as Fields,
    );
  }
}

/** A newer commit is the head: its own runs decide, and this one waits for nothing. */
export const ADVANCED = 'PR head advanced after testing';

/** The pull request of this repository's main whose head is still the commit decided on. */
export function prIdentity(pr: unknown, repository: string, head: string): void {
  demand(repositoryName(get(pr, 'head', {}), 'repo') === repository, 'PR head repository differs');
  const base = get(pr, 'base', {});
  demand(
    repositoryName(base, 'repo') === repository && get(base, 'ref') === 'main',
    'PR base is not this main',
  );
  demand(get(get(pr, 'head', {}), 'sha') === head, ADVANCED);
}

// The title of a pull request without one, and the name of a label without one: they hold nothing.
// Stryker disable next-line StringLiteral: équivalent: a text that is none of the words `hold` refuses holds nothing, the empty one or another
const UNNAMED = '';

/**
 * What a pull request in hand says against its merge. It holds the merge alone: the check of the verdict is posted
 * whatever it says. Closed and not merged: nothing will wake the resolver to merge it, a failure, not a wait. A
 * draft waits: marking it ready asks for its review, whose completion wakes the resolver again.
 */
export function hold(pr: unknown): void {
  demand(get(pr, 'state') === 'open', 'PR is closed');
  demand(get(pr, 'draft') !== true, 'merge held: PR is a draft');
  demand(get(pr, 'draft') === false, 'PR draft state is not a boolean');
  demand(!lower(get(pr, 'title', UNNAMED)).includes('do not merge'), 'PR title holds merge');
  demand(
    !list(get(pr, 'labels', [])).some((label) =>
      ['hold', 'do-not-merge'].includes(lower(get(label, 'name', UNNAMED))),
    ),
    'PR label holds merge',
  );
}

function lower(value: unknown): string {
  if (typeof value !== 'string') throw new ShapeError('a title or a label name that is not text');
  return value.toLowerCase();
}

/** The push entry of the gate, which judges a commit of main. */
export const GATE_PUSH = '.github/workflows/gate-push.yml';

/**
 * Whether a run of the push entry judged, or is judging, this commit of main. A push run judged it whatever it
 * concluded; a dispatched run that failed may have been refused for another commit, so it covers nothing.
 */
export function pushCoversCommit(push: unknown, sha: string): boolean {
  const event = get(push, 'event');
  if (!(
    (event === 'push' || event === 'workflow_dispatch') &&
    get(push, 'head_sha') === sha &&
    get(push, 'path') === GATE_PUSH &&
    get(push, 'head_branch') === 'main'
  )) {
    return false;
  }
  const judged = event === 'push' ? ['success', 'failure'] : ['success'];
  const status = get(push, 'status');
  return (
    ['queued', 'in_progress', 'waiting', 'pending', 'requested'].includes(status as string) ||
    (status === 'completed' && judged.includes(get(push, 'conclusion') as string))
  );
}
