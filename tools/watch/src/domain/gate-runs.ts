// What one run of the gate says about its commit (journal, §406). The rate counts commits the gate judged and refused.
// A run nobody let finish, a job no runner took and a dispatch for another commit judged nothing: they are counted
// apart and said, never read as a pass or as a failure.
import { BandsRefusal, type Metric } from './bands.js';
import type { Decide } from './decision.js';

export interface GateRun {
  readonly id: string;
  readonly sha: string;
  /** Where the commit of the run lives, as `owner/name`; empty when GitHub no longer has that repository. */
  readonly repository: string;
  readonly branch: string;
  readonly event: string;
  readonly createdAt: string;
  /** When its last change was: a run can be started again long after it was created. */
  readonly updatedAt: string;
  readonly status: string;
  /** The conclusion of the latest attempt; null while it runs. */
  readonly conclusion: string | null;
  readonly attempts: number;
}

export interface GateJob {
  readonly name: string;
  readonly attempt: number;
  readonly conclusion: string | null;
  /** 0 when no runner took the job. */
  readonly runner: number;
  readonly startedAt: string;
  readonly completedAt: string | null;
  readonly steps: readonly { readonly name: string; readonly conclusion: string | null }[];
}

/**
 * The jobs that ran. "Re-run failed jobs" lists again, under the new attempt, the jobs it did not run: a copy ended
 * when a job of an earlier attempt did, and it called nobody. A job that has not ended is no copy.
 */
export const jobsThatRan = (jobs: readonly GateJob[]): GateJob[] =>
  jobs.filter(
    ({ attempt, completedAt }) =>
      completedAt === null || !jobs.some((job) => job.attempt < attempt && job.completedAt === completedAt),
  );

/**
 * Whether a run was started from the workflow file of the branch itself. A pull request may rewrite that file, and one
 * of a fork may come from a branch of the same name: GitHub lists such a run under the same workflow, and its author
 * chose what it says. `decide` is that of `rattle/scan_rhythm`.
 */
export const madeBy = (
  decide: Decide,
  run: GateRun,
  { repository, branch }: Pick<Metric, 'repository' | 'branch'>,
  events: readonly string[],
): boolean =>
  decide('origin', {
    same_repository: run.repository === repository,
    same_branch: run.branch === branch,
    known_event: events.includes(run.event),
  }) === 'counted';

export type Unjudged = 'cancelled' | 'no-runner' | 'other-commit';
export type Judgement =
  | { readonly kind: 'passed' }
  | { readonly kind: 'failed'; readonly completedAt: string }
  | { readonly kind: 'unjudged'; readonly reason: Unjudged };

const BROKEN: readonly (string | null)[] = ['failure', 'cancelled', 'timed_out'];

/**
 * What the conclusion of an attempt says by itself. Undefined for a red one: it has more than one meaning, and its
 * jobs tell them apart (`judgeJobs`).
 */
export function judgeConclusion(conclusion: string | null): Judgement | undefined {
  switch (conclusion) {
    case 'success':
      return { kind: 'passed' };
    case 'cancelled':
      return { kind: 'unjudged', reason: 'cancelled' };
    case 'failure':
    case 'timed_out':
      return undefined;
    default:
      // A conclusion this rule was not written for (`startup_failure`, `stale`, a new one) is decided by a person.
      throw new BandsRefusal('BANDS_CONCLUSION_UNKNOWN', String(conclusion));
  }
}

const lastCompletion = (jobs: readonly GateJob[]): string => {
  const times = jobs.map(({ completedAt }) => completedAt).filter((time) => time !== null);
  const last = times.sort().at(-1);
  if (last === undefined) throw new BandsRefusal('BANDS_FAILURE_UNDATED');
  return last;
};

/** One red attempt, by its own jobs. */
export function judgeJobs(
  jobs: readonly GateJob[],
  { refusals, derived }: Pick<Metric, 'refusals' | 'derived'>,
): Judgement {
  const broken = (job: GateJob) => job.steps.filter((step) => BROKEN.includes(step.conclusion));
  if (jobs.some((job) => broken(job).some(({ name }) => refusals.includes(name))))
    return { kind: 'unjudged', reason: 'other-commit' };
  // A failure of its own wins over a job no runner took: the commit was judged on that part, and refused.
  const failed = jobs.filter((job) => broken(job).some(({ name }) => !derived.includes(name)));
  if (failed.length > 0) return { kind: 'failed', completedAt: lastCompletion(failed) };
  if (jobs.some((job) => job.runner === 0 && job.conclusion === 'cancelled'))
    return { kind: 'unjudged', reason: 'no-runner' };
  // Red with nothing that explains it: read as a failure, the reading that asks a person to look.
  return { kind: 'failed', completedAt: lastCompletion(jobs) };
}

/** A commit the gate refused, with the attempt that refused it. */
export interface Failure {
  readonly run: string;
  readonly attempt: number;
  readonly sha: string;
  readonly completedAt: string;
  /** Whether the gate had let the commit before it through: the failures begin with this one. */
  readonly first: boolean;
}

/** A commit the gate judged, by the run that judged it. */
export interface Commit {
  readonly run: string;
  readonly sha: string;
}

/** One UTC day of the metric: the commits judged that day, and those refused. */
export interface Point {
  readonly day: string;
  readonly commits: readonly Commit[];
  readonly failures: readonly Failure[];
}

export interface Judged extends Commit {
  readonly day: string;
  readonly failure?: Failure;
}

/** The points of the metric, oldest first. A day with no judged commit has no point: nothing was measured. */
export function pointsOf(judged: readonly Judged[]): Point[] {
  const days = [...new Set(judged.map(({ day }) => day))].sort();
  return days.map((day) => {
    const commits = judged.filter((commit) => commit.day === day);
    return {
      day,
      commits: commits.map(({ run, sha }) => ({ run, sha })),
      failures: commits.flatMap(({ failure }) => (failure === undefined ? [] : [failure])),
    };
  });
}

export const rateOf = (point: Point): number => point.failures.length / point.commits.length;
