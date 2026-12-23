// The reads the programs share: the pages of a list of GitHub, the review runs of one head, and what holds a merge.
// Sources: https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api,
// https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow,
// https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run,
// https://docs.github.com/en/rest/pulls/reviews#list-reviews-for-a-pull-request,
// https://docs.github.com/en/rest/git/trees#get-a-tree.
import { type Fields, get, isInteger, isRecord, item } from '#workflow-programs/domain/json.js';
import type { Decide, Forge } from '#workflow-programs/domain/ports.js';
import type { Proved } from '#workflow-programs/domain/receipt.js';
import { approves, decidesForOwner, notOpenedByOwner } from '#workflow-programs/domain/approval.js';
import { hold } from '#workflow-programs/domain/gate-run.js';
import { PostMergeError, demand } from '#workflow-programs/domain/refusal.js';
import {
  type Judged,
  type Latest,
  REVIEW_BRANCH,
  REVIEW_EVENT,
  type Verdict,
  afterSearch,
  latestOf,
  onlyVerdict,
  reviewedHead,
  stepVerdicts,
} from '#workflow-programs/domain/review.js';

/** A date as GitHub writes one, safe to put in a query. */
const isInstant = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9TZ:-]+$/.test(value);

/** The REST maximum of `per_page`. */
const PAGE = 100;

/**
 * The rows of a list, one page at a time, read only as far as the reader goes: pagination only, no retry and no
 * polling. With a key, each page is an object that holds the list under it; without, the page is the list.
 */
export async function* records(forge: Forge, path: string, key?: string): AsyncGenerator<unknown> {
  const separator = path.includes('?') ? '&' : '?';
  for (let page = 1; ; page += 1) {
    const data = await forge.request('GET', `${path}${separator}per_page=${PAGE}&page=${page}`);
    const rows = key === undefined ? data : get(data, key);
    if (!Array.isArray(rows)) throw new PostMergeError('GitHub returned an invalid record list');
    yield* rows as unknown[];
    if (rows.length < PAGE) return;
  }
}

/** The most runs GitHub lists for one search by date, event or branch, whatever its `total_count` says. */
const SEARCHED = 1000;

/**
 * Every review run created since `since`, the newest first. GitHub gives the first thousand of a search, then empty
 * pages: the search goes on with what is older than the last run read. Each one ends earlier than the one before and
 * none starts before `since`, so they are finite; a run created in the same second as that last one is given twice.
 */
async function* reviewRuns(forge: Forge, prefix: string, since: string): AsyncGenerator<unknown> {
  const listed = `${prefix}/actions/workflows/claude-review.yml/runs?event=${REVIEW_EVENT}&branch=${REVIEW_BRANCH}&created=`;
  for (let until: unknown, created = `%3E%3D${since}`; ; created = `${since}..${String(until)}`) {
    const before = until;
    let read = 0;
    for await (const run of records(forge, `${listed}${created}`, 'workflow_runs')) {
      read += 1;
      until = get(run, 'created_at');
      yield run;
    }
    const next = afterSearch({ full: read >= SEARCHED, dated: isInstant(until), older: until !== before });
    if (next === 'end') return;
    demand(next === 'older', 'GitHub does not say which review runs are older');
  }
}

/** The verdict a review run gave, read from all the pages of its jobs. */
async function verdictOf(forge: Forge, prefix: string, run: Fields): Promise<Verdict | undefined> {
  const given: Verdict[] = [];
  for await (const job of records(forge, `${prefix}/actions/runs/${String(item(run, 'id'))}/jobs`, 'jobs')) {
    given.push(...stepVerdicts(job));
  }
  return onlyVerdict(given);
}

/**
 * The run of the latest verdict of this exact head, that verdict, and whether a newer review is unsettled. A verdict
 * counts only from a run of the default branch's claude-review.yml whose title names this head: a review of an older
 * head names another commit, and a run of a pull request's own copy of the workflow has another event. The jobs
 * `verdict` and `merge` each read it again just before they act.
 */
export async function latestReview(
  forge: Forge,
  pr: unknown,
  head: string,
  repository: string,
): Promise<Latest> {
  const prefix = `/repos/${repository}`;
  const since = get(pr, 'created_at');
  demand(isInstant(since), 'invalid PR creation date');
  const runs: Fields[] = [];
  for await (const run of reviewRuns(forge, prefix, since)) {
    if (reviewedHead(run) === head && isInteger(get(run, 'id'))) runs.push(run as Fields);
  }
  demand(runs.length > 0, 'merge held: no Claude review ran on this head');
  const judged: Judged[] = [];
  for (const run of runs) judged.push({ run, verdict: await verdictOf(forge, prefix, run) });
  return latestOf(judged);
}

/** A merge that would give main decisions that no run proved together: the next gate run of the branch proves them. */
export const UNPROVED =
  'merge held: main has other decisions of rattle/ than those this pull request was proved with; merge main into its ' +
  'branch, and its gate proves both together';

/** The folder `rattle/` that main has now, as git names it; empty without one. */
async function decisionsOfMain(forge: Forge, repository: string): Promise<string> {
  const root = await forge.request('GET', `/repos/${repository}/git/trees/main`);
  const entries = get(root, 'tree');
  demand(Array.isArray(entries) && get(root, 'truncated') === false, 'GitHub gave no whole tree of main');
  const folder = (entries as unknown[]).find((entry) => isRecord(entry) && entry['path'] === 'rattle');
  return folder === undefined ? '' : String(item(folder as Fields, 'sha'));
}

/** What a merge reads: GitHub, the repository, and the decisions that `rattle/gate_admission` proves. */
export interface Merging {
  readonly forge: Forge;
  readonly repository: string;
  readonly decide: Decide;
}

/**
 * What a merge needs of its pull request beyond the gate and the review: nothing on it holds the merge, the decisions
 * it gives main were proved together (docs/design/journal/430.md), and the last decision of the owner approves this
 * exact head (docs/design/journal/404.md). The ruleset of main requires that approval too and refuses the merge without
 * it: read first, a missing one is a wait and not a refused call. The resolver reads it to know whether to start the job
 * merge, and that job again before the PUT: one function for both.
 */
export async function admitMerge(pr: Fields, head: string, proved: Proved, context: Merging): Promise<void> {
  const { forge, repository, decide } = context;
  hold(pr);
  notOpenedByOwner(pr, repository);
  const now = await decisionsOfMain(forge, repository);
  const merged = decide('merge', {
    brings_decisions: proved.tree !== proved.destination,
    main_moved: now !== proved.destination,
  });
  demand(merged === 'proved', UNPROVED);
  // The list is chronological: the last decision stands.
  let decision: unknown;
  for await (const review of records(
    forge,
    `/repos/${repository}/pulls/${String(item(pr, 'number'))}/reviews`,
  )) {
    if (decidesForOwner(review, repository)) decision = review;
  }
  demand(approves(decision, head), 'merge held: the owner has not approved this head');
}

/** A merge waits while a newer review of the head may still block it: its completion wakes the resolver again. */
export const UNSETTLED = 'merge held: a newer review of this head is running, or ran again without a verdict';

/** A decision is stale once a newer review of the head gave a verdict, or the review it judged ran again. */
export const STALE = 'merge held: a newer review of this head decides';
