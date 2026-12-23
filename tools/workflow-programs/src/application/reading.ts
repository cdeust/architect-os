// The reads the programs share: the pages of a list of GitHub, the review runs of one head, and what holds a merge.
// Sources: https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api,
// https://docs.github.com/en/rest/actions/artifacts#list-artifacts-for-a-repository,
// https://docs.github.com/en/rest/actions/workflow-runs#get-a-workflow-run,
// https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run,
// https://docs.github.com/en/rest/pulls/reviews#list-reviews-for-a-pull-request.
import { type Fields, get, isPositive, item } from '#workflow-programs/domain/json.js';
import type { Forge } from '#workflow-programs/domain/ports.js';
import { approves, decidesForOwner, notOpenedByOwner } from '#workflow-programs/domain/approval.js';
import { hold } from '#workflow-programs/domain/gate-run.js';
import { PostMergeError, demand } from '#workflow-programs/domain/refusal.js';
import {
  type Judged,
  type Latest,
  type Verdict,
  filedUnder,
  latestOf,
  onlyVerdict,
  reviewedHead,
  stepVerdicts,
} from '#workflow-programs/domain/review.js';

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

/** The verdict a review run gave, read from all the pages of its jobs. */
async function verdictOf(forge: Forge, prefix: string, run: Fields): Promise<Verdict | undefined> {
  const given: Verdict[] = [];
  for await (const job of records(forge, `${prefix}/actions/runs/${String(item(run, 'id'))}/jobs`, 'jobs')) {
    given.push(...stepVerdicts(job));
  }
  return onlyVerdict(given);
}

/**
 * The run of the latest verdict of this exact head, that verdict, and whether a newer review is unsettled. The reviews
 * of the head are found by the artifact each left under it, whatever the number of reviews of the repository. A verdict
 * counts only from a run of the default branch's claude-review.yml whose title names this head: any run can leave an
 * artifact of that name, a review of an older head names another commit, and a run of a pull request's own copy of the
 * workflow has another event. The jobs `verdict` and `merge` each read it again just before they act.
 */
export async function latestReview(forge: Forge, head: string, repository: string): Promise<Latest> {
  const prefix = `/repos/${repository}`;
  const ids = new Set<unknown>();
  for await (const left of records(
    forge,
    `${prefix}/actions/artifacts?name=${filedUnder(head)}`,
    'artifacts',
  )) {
    const id = get(get(left, 'workflow_run'), 'id');
    demand(isPositive(id), 'an artifact of the Claude review names no run');
    ids.add(id);
  }
  const judged: Judged[] = [];
  for (const id of ids) {
    const run = await forge.request('GET', `${prefix}/actions/runs/${String(id)}`);
    if (reviewedHead(run) !== head) continue;
    judged.push({ run: run as Fields, verdict: await verdictOf(forge, prefix, run as Fields) });
  }
  demand(judged.length > 0, 'merge held: no Claude review ran on this head');
  return latestOf(judged);
}

/**
 * What a merge needs of its pull request beyond the gate and the review: nothing on it holds the merge, and the last
 * decision of the owner approves this exact head (docs/design/journal/404.md). The ruleset of main requires that
 * approval too and refuses the merge without it: read first, a missing one is a wait and not a refused call. The resolver
 * reads it to know whether to start the job merge, and that job again before the PUT: one function for both.
 */
export async function admitMerge(pr: Fields, head: string, forge: Forge, repository: string): Promise<void> {
  hold(pr);
  notOpenedByOwner(pr, repository);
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
