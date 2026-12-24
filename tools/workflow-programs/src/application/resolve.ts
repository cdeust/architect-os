// The resolver of the job `resolve` of pipeline-after-merge.yml: a completed gate run, review run or notice of an
// approval, to the decision on its commit and on the pull requests that have it as their head. The decision is approve or
// block; a wait writes none. A run that follows a lost one first hands on what that one merged. It writes nothing to
// GitHub: the job verdict posts the check of an approval or a block, and the job merge then merges, its head pinned, when
// nothing holds the merge (docs/design/journal/407.md, 445.md). No polling and no rule bypass.
// Sources: https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run
// https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request
import { APPROVAL_EVENT, placeOfNotice } from '#workflow-programs/domain/approval.js';
import {
  ADVANCED,
  type Place,
  isFullSha,
  numberOf,
  placeOfGate,
  pushCoversCommit,
} from '#workflow-programs/domain/gate-run.js';
import {
  type Fields,
  get,
  isPositive,
  isRecord,
  item,
  repositoryName,
} from '#workflow-programs/domain/json.js';
import {
  type ReceiptPolicy,
  VERDICT_PREDICATE,
  reviewIdentity,
  reviewReceiptOf,
  reviewSubject,
} from '#workflow-programs/domain/receipt.js';
import { Held, LostAnswer, PostMergeError, demand, isWait, said } from '#workflow-programs/domain/refusal.js';
import {
  type Latest,
  REVIEW_EVENT,
  REVIEW_PATH,
  placeOfReview,
  reviewOf,
  reviewed,
} from '#workflow-programs/domain/review.js';
import { type Reader, gateOf, gatesOf, idOf, targetOf } from '#workflow-programs/application/gates.js';
import { pullRequestsOf } from '#workflow-programs/application/pull-requests.js';
import { UNSETTLED, admitMerge, latestReview, records } from '#workflow-programs/application/reading.js';

/** What the resolver reads with. */
export interface Resolver extends Reader {
  readonly policy: ReceiptPolicy;
  /** Whether an attempt of this run came before this one: it can have merged. */
  readonly rerun: boolean;
  /** Writes what a run before this one merged and left to its next jobs, before anything else is judged. */
  readonly handOn: (outputs: Outputs, words: string) => void;
}

/** What the job writes for the next ones. */
export type Outputs = Readonly<Record<string, string>>;

/** The run that woke the resolver, and where it says to look; of the gate, that run itself, as the event carries it. */
interface Woken {
  readonly place: Place;
  readonly run: Fields;
  readonly gate: Fields | undefined;
}

/** The runs that wake the resolver after the gate may have ended, by their event: how each names its commit. */
const LATE: ReadonlyMap<unknown, (run: Fields, repository: string) => Place> = new Map([
  [REVIEW_EVENT, placeOfReview],
  [APPROVAL_EVENT, placeOfNotice],
]);

/** The number of a run, as the input of a dispatch gives it: a text. */
const RUN = /^[1-9][0-9]*$/;

/** The notice of a block: the job verdict posts its failure, and nothing merges. */
export const BLOCKED = 'merge held: Claude review verdict is block';

/** What waits: the review, the gate or the approval of this head is not there yet, or a newer head has its own run. */
export const RESOLVE_WAITING = ['merge held:', ADVANCED] as const;

/** What the resolver says of an approval whose merge starts. */
const APPROVED = 'Claude approves this head: the check of the verdict, then the merge';

/**
 * The run that woke the resolver. The event carries it, or names it: the job merge that finds main with other decisions
 * than its own starts a new run of the file with the number of the run that woke it, and a person can do the same
 * (docs/design/journal/430.md). What GitHub says of that run now is read then as the event is, and refused by the same rules.
 */
async function sourceOf(event: unknown, { forge, repository }: Resolver): Promise<Fields> {
  const inputs = get(event, 'inputs');
  if (inputs === undefined) {
    const source = get(event, 'workflow_run');
    demand(isRecord(source), 'missing workflow_run');
    return source;
  }
  const id = get(inputs, 'run');
  demand(typeof id === 'string' && RUN.test(id), 'invalid source run ID');
  const source = await forge.request('GET', `/repos/${repository}/actions/runs/${id}`);
  demand(isRecord(source) && String(get(source, 'id')) === id, 'source run identity changed');
  return source;
}

/**
 * The completed run that woke the resolver, and the commit and the branch it names, read without the gate run of that head.
 * A gate run of a pull request has them in the event; a review run names them in its title and the notice of an approval
 * is of them, the run read again by its number: the event is not required to carry its title. A block is decided from that
 * commit and its review, with no read of a gate run or its receipt.
 * source: https://docs.github.com/en/webhooks/webhook-events-and-payloads#workflow_run
 */
async function wokenBy(event: unknown, context: Resolver): Promise<Woken> {
  const { forge, repository } = context;
  demand(repositoryName(event, 'repository') === repository, 'event repository differs');
  const source = await sourceOf(event, context);
  // By the event that started the run, never by its `name`, which is the `run-name` of its file where it has one.
  const placeOf = LATE.get(get(source, 'event'));
  if (placeOf === undefined) return { place: placeOfGate(source, repository), run: source, gate: source };
  const id = idOf(source);
  const run = await forge.request('GET', `/repos/${repository}/actions/runs/${id}`);
  demand(isRecord(run) && get(run, 'id') === id, 'source run identity changed');
  return { place: placeOf(run, repository), run, gate: undefined };
}

/**
 * When the run that woke the resolver was created, in a run that follows another one of the chain, whose machine may have
 * been lost after its merge: `decide-again` or a person gave it that run, or somebody started it again. What the first one
 * merged, it merged later than that.
 */
function sinceOf(event: unknown, { run }: Woken, { rerun }: Resolver): number | undefined {
  if (!rerun && get(event, 'inputs') === undefined) return undefined;
  const since = Date.parse(String(get(run, 'created_at')));
  demand(!Number.isNaN(since), 'the source run does not say when it was created');
  return since;
}

/** The number of the pull request that the review was of: that of the branch in its title, or else the first of its commit. */
function reviewedNumber(review: Fields, open: readonly unknown[]): number {
  // `latestReview` takes only a run that `reviewed` reads.
  const { branch } = reviewed(review) as Place;
  return numberOf(open.find((pr) => get(item(pr, 'head'), 'ref') === branch) ?? open[0]);
}

/**
 * Reports the receipt of the review run that decides; requires it, and its verdict, for an approval while the policy
 * does. A block never requires it, nor an open pull request that it could name: its failure is posted whatever is said
 * here, or the success of an earlier review would stay on a blocked head.
 */
async function reviewReceipt(
  { run, verdict }: Latest,
  head: string,
  open: () => Promise<readonly unknown[]>,
  context: Resolver,
): Promise<void> {
  const { repository, log } = context;
  const required = context.policy.reviewRequired && verdict === 'approve';
  const id = String(item(run, 'id'));
  let receipt;
  try {
    demand(isPositive(get(run, 'run_attempt')), 'the review run names no attempt');
    const number = reviewedNumber(run, await open());
    const subject = reviewSubject(repository, run, head, number);
    const answers = await context.verifier.verify(subject, reviewIdentity(repository), VERDICT_PREDICATE);
    receipt = reviewReceiptOf(answers, repository, run, head, number);
  } catch (error) {
    if (required) {
      if (error instanceof LostAnswer) throw error;
      throw new PostMergeError(
        `the review run ${id} has no receipt signed by ${REVIEW_PATH} of the default branch: ${said(error)}`,
      );
    }
    log(`::notice title=Review receipt::refused (${said(error)}); observed, not required`);
    return;
  }
  const agrees = receipt.verdict === verdict;
  const detail =
    `receipt of review run ${id} attempt ${String(item(run, 'run_attempt'))} verified: ${receipt.verdict}, ` +
    `${receipt.blocker} blockers, ${receipt.note} notes, ` +
    `Codex reviews of the head ${receipt.codex === null ? 'unread' : receipt.codex}; ` +
    (agrees ? 'agrees with the step' : `disagrees with the step (${verdict})`);
  if (required) {
    demand(agrees, `the review run ${id} signed ${receipt.verdict}, its step says ${verdict}`);
    log(`::notice title=Review receipt::${detail}`);
    return;
  }
  log(`::notice title=Review receipt::${detail}; observed, not required`);
}

/** What the pull requests of the commit came to, each in its turn. */
interface Judged {
  /** Whether one of them rests on a gate of its own. */
  readonly gated: boolean;
  /** Those that the job merge asks for. */
  readonly asked: readonly number[];
  readonly held: Held;
}

/**
 * Each open pull request of the commit in its turn: its gate, then what its merge waits for. The job merge asks for those
 * that nothing known holds. It reads what is no wait again, and says it: a hold that a person put, an answer that was lost.
 */
async function judge(
  open: readonly unknown[],
  head: string,
  runs: readonly unknown[],
  context: Resolver,
): Promise<Judged> {
  const { forge, repository, log } = context;
  const held = new Held(RESOLVE_WAITING);
  const asked: number[] = [];
  let gated = false;
  for (const pr of open) {
    const number = numberOf(pr);
    let rests = false;
    try {
      await gateOf(targetOf(pr, repository), runs, context);
      rests = true;
      await admitMerge(pr as Fields, head, forge, repository);
      asked.push(number);
    } catch (error) {
      if (error instanceof LostAnswer || (rests && !isWait(error, RESOLVE_WAITING))) asked.push(number);
      held.add(number, error);
      if (open.length > 1) log(`::notice title=Pull request #${number} held::${said(error)}`);
    }
    gated ||= rests;
  }
  return { gated, asked, held };
}

/** Whether a run of the push entry of the gate judged, or is judging, the commit. */
async function hasPushRun(sha: string, context: Resolver): Promise<boolean> {
  const path = `/repos/${context.repository}/actions/workflows/gate-push.yml/runs?branch=main&head_sha=${sha}`;
  for await (const push of records(context.forge, path, 'workflow_runs'))
    if (pushCoversCommit(push, sha)) return true;
  return false;
}

/**
 * Hands on what is left of the pull requests that a run before this one merged: the test of each commit that no push run
 * of the gate covers, and the issues of each. Main has the commits, so nothing is asked again of their gates and review.
 */
async function handOn(merged: readonly unknown[], context: Resolver): Promise<void> {
  const untested: string[] = [];
  for (const pr of merged) {
    const sha = get(pr, 'merge_commit_sha');
    const comes = context.decide('tried', {
      was_merged: true,
      let_in: isFullSha(sha),
      // Stryker disable next-line BooleanLiteral: équivalent: of what was merged already the table answers the same whatever a request came to
      answered: false,
      // Stryker disable next-line BooleanLiteral: équivalent: of what was merged already the table answers the same whatever a request came to
      merged: false,
      is_last: true,
    });
    if (comes !== 'take')
      throw new LostAnswer(`GitHub does not say yet by which commit it merged #${numberOf(pr)}`);
    if (!(await hasPushRun(sha as string, context))) untested.push(sha as string);
  }
  context.handOn(
    { merged_numbers: merged.map(numberOf).join(' '), untested_shas: untested.join(' ') },
    `merged by a run before this one, ${untested.length > 0 ? `left to test: ${untested.join(' ')}` : 'and tested'}`,
  );
}

/**
 * block on the last review of the commit, whatever its pull requests and their gates are: the check is that of the commit,
 * and the review is of the commit. approve on that review once one of them rests on a gate of its own, whatever holds the
 * merge. The decision names the review it judged, and an approval the pull requests that the job merge asks for. None is
 * taken when all that is left of the commit is what a run before this one merged.
 */
export async function resolve(event: unknown, context: Resolver): Promise<Outputs | undefined> {
  const woken = await wokenBy(event, context);
  const { head } = woken.place;
  const since = sinceOf(event, woken, context);
  // First of all what a run before this one merged: nobody else hands it on, whatever becomes of the others.
  const before = since === undefined ? undefined : await pullRequestsOf(woken.place, context, since);
  if (before !== undefined && before.merged.length > 0) {
    await handOn(before.merged, context);
    if (before.open.length === 0) return undefined;
  }
  const opened = async (): Promise<readonly unknown[]> => {
    const { open, absent } = before ?? (await pullRequestsOf(woken.place, context));
    demand(open.length > 0, absent);
    return open;
  };
  // Every pull request merges on the review of its head: no path without one (docs/design/journal/219.md).
  const latest = await latestReview(context.forge, head, context.repository);
  const check = (gated: boolean): string =>
    context.decide('check', { blocks: latest.verdict === 'block', unsettled: latest.unsettled, gated });
  // Stryker disable next-line BooleanLiteral: équivalent: a failure is that of a block and a block is a failure, with a gate or without one (`a_block_is_a_failure`, `a_failure_is_a_block`)
  if (check(false) === 'failure') {
    await reviewReceipt(latest, head, opened, context);
    return { decision: 'block', head_sha: head, review: reviewOf(latest.run), reason: BLOCKED };
  }
  const open = await opened();
  await reviewReceipt(latest, head, () => Promise.resolve(open), context);
  const review = reviewOf(latest.run);
  const runs = await gatesOf(head, context, woken.gate);
  const { gated, asked, held } = await judge(open, head, runs, context);
  if (!gated) throw held.end();
  // A newer review that has not settled may block the head: the check waits for it, and the merge with it.
  demand(check(gated) === 'success', UNSETTLED);
  return {
    decision: 'approve',
    head_sha: head,
    review,
    merge: String(asked.length > 0),
    pr_numbers: asked.join(' '),
    gate: String(idOf(runs[0])),
    reason: asked.length > 0 ? APPROVED : said(held.end()),
  };
}
