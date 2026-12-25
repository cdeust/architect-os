// What a gate run of a pull request must be for a merge, and what its pull request must be (docs/design/journal/407.md).
// Source of the fields: https://docs.github.com/en/rest/actions/workflow-runs#get-a-workflow-run and
// https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run.
import {
  type Fields,
  get,
  isPositive,
  isRecord,
  item,
  list,
  repositoryName,
} from '#workflow-programs/domain/json.js';
import type { Decide } from '#workflow-programs/domain/ports.js';
import { ShapeError, demand } from '#workflow-programs/domain/refusal.js';

const SHA = /^[0-9a-f]{40}$/;

/** A head nothing merges: its code comes from another repository, so no review and no verdict (journal 419). */
export const FORK =
  'merge held: the head is a branch of another repository, whose commits a maintainer takes on a branch of this one';

export const isFullSha = (value: unknown): value is string => typeof value === 'string' && SHA.test(value);

export function fullSha(value: unknown): string {
  demand(isFullSha(value), 'GitHub did not return a full commit SHA');
  return value;
}

/** The entry of the gate that a pull request starts. */
const GATE = '.github/workflows/gate.yml';

/** The commit that a run is of, and the branch it was the head of. */
export interface Place {
  readonly head: string;
  readonly branch: string;
}

/** A field of a run that names its branch. */
export function branchOf(run: unknown): string {
  const branch = get(run, 'head_branch');
  demand(typeof branch === 'string' && branch !== '', 'the run names no branch');
  return branch;
}

/**
 * Where a run of the gate on a pull request says to look, whatever it came to: a run that failed can be that of another
 * pull request, for which this one waited.
 */
export function placeOfGate(run: unknown, repository: string): Place {
  demand(isRecord(run), 'missing workflow_run');
  demand(get(run, 'event') === 'pull_request' && get(run, 'path') === GATE, 'source workflow differs');
  demand(repositoryName(run, 'head_repository') === repository, FORK);
  return { head: fullSha(get(run, 'head_sha')), branch: branchOf(run) };
}

/** What a gate has to say to be that of a pull request. A branch has at most one open pull request into main. */
export interface Target extends Place {
  readonly repository: string;
  readonly number: number;
}

/**
 * Which pull request a run is the gate of (`whose`, rattle/gate_admission). GitHub gives its file, its branch and its
 * commit; the name of a run is written by the author of the pull request, and its association with one is not kept. Which
 * pull request it judged is what its receipt says, `named`: none while it has not been read, or without one.
 */
export const whose = (run: unknown, of: Target, named: number | undefined, decide: Decide): string =>
  decide('whose', {
    is_gate: get(run, 'path') === GATE && get(run, 'event') === 'pull_request',
    from_here: repositoryName(run, 'head_repository') === of.repository,
    same_branch: get(run, 'head_branch') === of.branch,
    same_head: get(run, 'head_sha') === of.head,
    names_one: named !== undefined,
    same_number: named === of.number,
  });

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

/** Whether a pull request takes a branch of this repository into its main. */
export function isIntoMain(pr: unknown, repository: string): boolean {
  const base = get(pr, 'base', {});
  return (
    repositoryName(get(pr, 'head', {}), 'repo') === repository &&
    repositoryName(base, 'repo') === repository &&
    get(base, 'ref') === 'main'
  );
}

/** The number of a pull request, as GitHub gives it. */
export function numberOf(pr: unknown): number {
  const number = get(pr, 'number');
  demand(isPositive(number), 'invalid PR number');
  return number;
}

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

/** The title that this entry gives to a run that is asked for a commit (`run-name`); a push has that of its commit. */
export const gateOfCommit = (sha: string): string => `gate of ${sha}`;

/**
 * Whether a run of that entry judged this commit of main, or is judging it (`covers`, rattle/gate_admission). GitHub lists
 * a dispatched run on the commit that main has when it begins, which may not be the one it is asked for: it then judges
 * neither. So its title says which one it judges, whatever it came to.
 */
export const coversCommit = (run: unknown, sha: string, decide: Decide): boolean =>
  decide('covers', {
    is_gate:
      get(run, 'path') === GATE_PUSH && get(run, 'head_branch') === 'main' && get(run, 'head_sha') === sha,
    was_pushed: get(run, 'event') === 'push',
    names_it: get(run, 'event') === 'workflow_dispatch' && get(run, 'display_title') === gateOfCommit(sha),
    is_running: ['queued', 'in_progress', 'waiting', 'pending', 'requested'].includes(
      get(run, 'status') as string,
    ),
    concluded:
      get(run, 'status') === 'completed' && ['success', 'failure'].includes(get(run, 'conclusion') as string),
  }) === 'covered';
