// What a run of the Claude review is, what binds it to a head, and what verdict it gave (docs/design/journal/201.md,
// 407.md). The title is written by the default branch's claude-review.yml (`run-name`) from the head branch and the
// head commit of the request. One text for the three programs.
import {
  type Fields,
  get,
  isEmpty,
  isPositive,
  item,
  list,
  repositoryName,
} from '#workflow-programs/domain/json.js';
import { demand } from '#workflow-programs/domain/refusal.js';

export const REVIEW_PATH = '.github/workflows/claude-review.yml';
export const REVIEW_EVENT = 'workflow_run';
export const REVIEW_BRANCH = 'main';
const REVIEW_TITLE = /^PR Review \S+ ([0-9a-f]{40})$/;
export const VERDICT_JOB = 'Claude review verdict';
const VERDICT_STEPS: ReadonlyMap<unknown, Verdict> = new Map([
  ['Verdict approve', 'approve'],
  ['Verdict block', 'block'],
]);

export type Verdict = 'approve' | 'block';

/** The head commit a run of the default branch's review file reviewed, or undefined for any other run. */
export function reviewedHead(run: unknown): string | undefined {
  if (
    get(run, 'path') !== REVIEW_PATH ||
    get(run, 'event') !== REVIEW_EVENT ||
    get(run, 'head_branch') !== REVIEW_BRANCH
  ) {
    return undefined;
  }
  const title = get(run, 'display_title');
  return typeof title === 'string' ? REVIEW_TITLE.exec(title)?.[1] : undefined;
}

/**
 * The head a completed review run reviewed. A review that failed or was cancelled names one too: a block counts once its
 * step is marked, whatever the run ends in (journal 407).
 */
export function headOfReview(review: Fields, repository: string): string {
  const head = reviewedHead(review);
  demand(
    head !== undefined && get(review, 'status') === 'completed',
    "merge held: the review that woke the resolver is not a completed run of the default branch's file",
  );
  demand(repositoryName(review, 'head_repository') === repository, 'source head repository differs');
  return head;
}

/**
 * The verdicts one job of a review run gave: the steps of the verdict job that GitHub marked in success. GitHub writes
 * the conclusion of a step; no account, no comment and no pull request does.
 */
export function stepVerdicts(job: unknown): Verdict[] {
  if (get(job, 'name') !== VERDICT_JOB) return [];
  const steps = get(job, 'steps');
  const given: Verdict[] = [];
  for (const step of isEmpty(steps) ? [] : list(steps)) {
    const verdict = VERDICT_STEPS.get(get(step, 'name'));
    if (verdict !== undefined && get(step, 'conclusion') === 'success') given.push(verdict);
  }
  return given;
}

/**
 * The verdict of a run, from the verdicts of all its jobs: one, or none. A run that skipped the review, whose answer
 * was refused or whose comment could not be posted has neither step in success, and gives no verdict.
 */
export const onlyVerdict = (given: readonly Verdict[]): Verdict | undefined =>
  new Set(given).size === 1 ? given[0] : undefined;

/** What a decision is bound to: the review run it judged and the attempt of that run, `id/attempt`. */
export function reviewOf(run: Fields): string {
  demand(isPositive(get(run, 'run_attempt')), 'the review run names no attempt');
  return `${String(item(run, 'id'))}/${String(item(run, 'run_attempt'))}`;
}

const REVIEW = /^[1-9][0-9]{0,19}\/[1-9][0-9]{0,4}$/;

/** Whether a text one job hands the next names a review, as `reviewOf` writes it. */
export const isReview = (value: string): boolean => REVIEW.test(value);

/** What follows one search of the review runs, from yes and no alone: GitHub gives a search a thousand runs at most. */
export function afterSearch(facts: {
  /** The search gave as many as it can. */
  readonly full: boolean;
  /** The last run it gave says when it was created. */
  readonly dated: boolean;
  /** That is before the last run of the search before it. */
  readonly older: boolean;
}): 'end' | 'older' | 'refuse' {
  if (!facts.full) return 'end';
  return facts.dated && facts.older ? 'older' : 'refuse';
}

/** A review run of the head, read with the verdict its jobs gave. */
export interface Judged {
  readonly run: Fields;
  readonly verdict: Verdict | undefined;
}

/** The latest verdict of the head, its run, and whether a newer review of the head is unsettled. */
export interface Latest {
  readonly run: Fields;
  readonly verdict: Verdict;
  readonly unsettled: boolean;
}

/**
 * The latest verdict of the review runs of one head. A block counts as soon as its step is marked, whatever the run
 * ends in; an approval counts only from a run that succeeded. A newer run of the head is unsettled while it has not
 * completed, or once it ran again: GitHub lists the jobs of the latest attempt alone, so a block of an earlier attempt
 * is hidden (journal 407). A merge waits for it; a block does not.
 */
export function latestOf(judged: readonly Judged[]): Latest {
  const decided = new Map<number, Verdict>();
  for (const { run, verdict } of judged) {
    if (!(verdict === 'block' || (verdict === 'approve' && get(run, 'conclusion') === 'success'))) continue;
    const id = item(run, 'id') as number;
    // A run listed twice, as the pages of a list that moves can hold it, blocks as soon as one row of it does.
    if (decided.get(id) !== 'block') decided.set(id, verdict);
  }
  const newest = Math.max(...decided.keys());
  const verdict = decided.get(newest);
  demand(verdict !== undefined, 'merge held: Claude has given no verdict on this head');
  const unsettled = judged.some(
    ({ run }) =>
      (item(run, 'id') as number) > newest &&
      (get(run, 'status') !== 'completed' || get(run, 'run_attempt') !== 1),
  );
  // The first run of that id, as the list gives it.
  const run = (judged.find((each) => item(each.run, 'id') === newest) as Judged).run;
  return { run, verdict, unsettled };
}

/** Whether the latest verdict, `latest`, is an approval newer than the review a block judged, both `id/attempt`. */
export function approvesSince(latest: Latest, judged: string): boolean {
  const [id, attempt] = reviewOf(latest.run).split('/').map(BigInt) as [bigint, bigint];
  const [judgedId, judgedAttempt] = judged.split('/').map(BigInt) as [bigint, bigint];
  return latest.verdict === 'approve' && (id > judgedId || (id === judgedId && attempt > judgedAttempt));
}
