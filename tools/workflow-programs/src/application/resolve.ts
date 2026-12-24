// The resolver of the job `resolve` of pipeline-after-merge.yml: a completed gate run, review run or notice of an
// approval, to the decision on its pull request. The decision is approve, block or already-merged, with the pull request
// and its head; a wait writes nothing. It writes nothing to GitHub: the job verdict posts the check of an approval or a
// block, and the job merge then merges, its head pinned, when nothing holds the merge (docs/design/journal/407.md). No
// polling and no rule bypass.
// Sources: https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run
// https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request
import { APPROVAL_EVENT, headOfNotice } from '#workflow-programs/domain/approval.js';
import {
  ADVANCED,
  EffectiveJobs,
  boundToMain,
  fullSha,
  prIdentity,
  pushCoversCommit,
  validateJobs,
  validateRun,
} from '#workflow-programs/domain/gate-run.js';
import {
  type Fields,
  canonical,
  get,
  isInteger,
  isPositive,
  isRecord,
  item,
  repositoryName,
} from '#workflow-programs/domain/json.js';
import type { AttestationVerifier, Decide, Forge, Log } from '#workflow-programs/domain/ports.js';
import {
  type Proved,
  RECEIPT_PREDICATE,
  RECEIPT_SIGNER,
  type ReceiptPolicy,
  VERDICT_PREDICATE,
  gateIdentity,
  provedBy,
  receiptSubject,
  reviewIdentity,
  reviewReceiptOf,
  reviewSubject,
} from '#workflow-programs/domain/receipt.js';
import { LostAnswer, PostMergeError, demand, isWait, said } from '#workflow-programs/domain/refusal.js';
import {
  REVIEW_EVENT,
  REVIEW_PATH,
  type Verdict,
  headOfReview,
  reviewOf,
} from '#workflow-programs/domain/review.js';
import { UNSETTLED, admitMerge, latestReview, records } from '#workflow-programs/application/reading.js';

/** What the resolver reads with, and how it says what it found. */
export interface Resolver {
  readonly forge: Forge;
  readonly repository: string;
  /** The decisions that `rattle/gate_admission` proves. */
  readonly decide: Decide;
  readonly verifier: AttestationVerifier;
  readonly log: Log;
  readonly policy: ReceiptPolicy;
}

/** The head of the run that woke the resolver; for the gate, that run itself, as the event carries it. */
type Woken =
  { readonly head: string; readonly gate: Fields } | { readonly head: string; readonly gate: undefined };

/** The runs that wake the resolver after the gate may have ended, by their event: how each names its head. */
const LATE: ReadonlyMap<unknown, (run: Fields, repository: string) => string> = new Map([
  [REVIEW_EVENT, headOfReview],
  [APPROVAL_EVENT, headOfNotice],
]);

/** The number of a run, as the input of a dispatch gives it: a text. */
const RUN = /^[1-9][0-9]*$/;

/** The notice of a block: the job verdict posts its failure, and nothing merges. */
export const BLOCKED = 'merge held: Claude review verdict is block';

/** What waits: the review, the gate or the approval of this head is not there yet, or a newer head has its own run. */
export const RESOLVE_WAITING = ['merge held:', ADVANCED] as const;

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
 * The head of the completed run that woke the resolver, read without the gate run of that head. A gate run of a pull
 * request names its head in the event, checked as a successful gate run of this repository; a review run names it in its
 * title and the notice of an approval in its commit, the run read again by its number: the event is not required to carry
 * its title. A block is decided from that head and its review, with no read of the gate run or its receipt; a merge then
 * requires them (sourceRun).
 * source: https://docs.github.com/en/webhooks/webhook-events-and-payloads#workflow_run
 */
async function wokenHead(event: unknown, context: Resolver): Promise<Woken> {
  const { forge, repository } = context;
  demand(repositoryName(event, 'repository') === repository, 'event repository differs');
  const source = await sourceOf(event, context);
  // By the event that started the run, never by its `name`, which is the `run-name` of its file where it has one.
  const headOf = LATE.get(get(source, 'event'));
  if (headOf === undefined) {
    validateRun(source, repository);
    return { head: item(source, 'head_sha') as string, gate: source };
  }
  const id = get(source, 'id');
  demand(isPositive(id), 'invalid source run ID');
  const waker = await forge.request('GET', `/repos/${repository}/actions/runs/${id}`);
  demand(isRecord(waker) && get(waker, 'id') === id, 'source run identity changed');
  return { head: headOf(waker, repository), gate: undefined };
}

/**
 * The newest gate run of the head that succeeded, for a review or an approval that came after it (ADR-1127). Without one
 * the merge is held, and the gate's own completion wakes the resolver.
 */
async function gateOfHead(head: string, context: Resolver): Promise<Fields> {
  const path = `/repos/${context.repository}/actions/workflows/gate.yml/runs`;
  const runs = new Map<number, Fields>();
  for await (const run of records(
    context.forge,
    `${path}?head_sha=${head}&event=pull_request&status=success`,
    'workflow_runs',
  )) {
    const id = get(run, 'id');
    if (get(run, 'head_sha') === head && isInteger(id)) runs.set(id, run as Fields);
  }
  const newest = runs.get(Math.max(...runs.keys()));
  demand(newest !== undefined, 'merge held: Pipeline has not succeeded on this head');
  return newest;
}

/** What the gate run proved, from its receipt; without one, or with one that names no proof, nothing merges. */
async function gateReceipt(run: Fields, context: Resolver): Promise<Proved> {
  const { repository, decide, log } = context;
  const of = `run ${String(item(run, 'id'))} attempt ${String(item(run, 'run_attempt'))}`;
  try {
    const answers = await context.verifier.verify(
      receiptSubject(repository, run),
      gateIdentity(repository),
      RECEIPT_PREDICATE,
    );
    const proved = provedBy(answers, repository, run, decide);
    log(`::notice title=Gate receipt::receipt of ${of} verified, with the proof of its decisions`);
    return proved;
  } catch (error) {
    if (error instanceof LostAnswer) throw error;
    throw new PostMergeError(
      `the gate ${of} has no receipt signed by ${RECEIPT_SIGNER} of the default branch that names the proof of its ` +
        `decisions: ${said(error)}`,
    );
  }
}

/**
 * What the gate run of the head proved, the run read again with its jobs and its receipt: what a merge needs, never a
 * block. Woken by the gate, it is the run of the event; woken later, the newest gate run of the head that succeeded.
 */
async function sourceRun(woken: Woken, context: Resolver): Promise<Proved> {
  const { forge, repository } = context;
  const prefix = `/repos/${repository}`;
  const source = woken.gate ?? (await gateOfHead(woken.head, context));
  const run = await forge.request('GET', `${prefix}/actions/runs/${String(item(source, 'id'))}`);
  validateRun(run, repository);
  demand(
    item(run, 'id') === item(source, 'id') && item(run, 'head_sha') === item(source, 'head_sha'),
    'source run identity changed',
  );
  demand(get(run, 'run_attempt') === get(source, 'run_attempt'), 'source run has a newer attempt');
  // Before the receipt, which names the base the run was judged against.
  boundToMain(run);
  const jobs = new EffectiveJobs(run);
  for await (const job of records(
    forge,
    `${prefix}/actions/runs/${String(item(run, 'id'))}/jobs?filter=all`,
    'jobs',
  )) {
    jobs.add(job);
  }
  validateJobs(jobs.jobs);
  return gateReceipt(run, context);
}

/**
 * The pull requests of this repository's main whose head is this commit. When there is none but one holds the commit
 * under a newer head, the commit was superseded, and the runs of the newer head decide: a wait. GitHub lists a pull
 * request for each of its commits, not for its head alone (read on #390, #392, #393 and #394, docs/design/journal/416.md).
 */
async function pullRequestsOf(head: string, context: Resolver): Promise<readonly unknown[]> {
  const { forge, repository } = context;
  const found: unknown[] = [];
  let superseded = false;
  for await (const pr of records(forge, `/repos/${repository}/commits/${head}/pulls`)) {
    const from = get(pr, 'head', {});
    const base = get(pr, 'base', {});
    if (
      repositoryName(from, 'repo') === repository &&
      get(base, 'ref') === 'main' &&
      repositoryName(base, 'repo') === repository
    ) {
      if (get(from, 'sha') === head) found.push(pr);
      else superseded = true;
    }
  }
  demand(found.length > 0 || !superseded, ADVANCED);
  return found;
}

/** The one open or merged pull request of this repository's main on the head, read again by its number. */
async function pullRequest(woken: Woken, context: Resolver): Promise<{ number: number; pr: Fields }> {
  const { forge, repository } = context;
  // The association of a gate run can be empty, and a review or a notice has none: accept only one exact
  // same-repository head.
  const bound = woken.gate === undefined ? [] : boundToMain(woken.gate);
  const associations = bound.length > 0 ? bound : await pullRequestsOf(woken.head, context);
  // No pull request into main: the gate run of the head says whether that is a wait (a fork, another base branch).
  if (associations.length === 0) await sourceRun(woken, context);
  demand(associations.length === 1, 'source run must identify exactly one PR');
  const number = get(associations[0], 'number');
  demand(isPositive(number), 'invalid PR number');
  const pr = await forge.request('GET', `/repos/${repository}/pulls/${number}`);
  prIdentity(pr, repository, woken.head);
  return { number, pr: pr as Fields };
}

/**
 * Reports the receipt of the review run that decides; requires it, and its verdict, for an approval while the policy
 * does. A block never requires it: its failure is posted whatever the verification says, or the success of an earlier
 * review would stay on a blocked head.
 */
async function reviewReceipt(
  run: Fields,
  head: string,
  pr: Fields,
  verdict: Verdict,
  context: Resolver,
): Promise<void> {
  const { repository, log } = context;
  const required = context.policy.reviewRequired && verdict === 'approve';
  const id = String(item(run, 'id'));
  let receipt;
  try {
    demand(isPositive(get(run, 'run_attempt')), 'the review run names no attempt');
    const subject = reviewSubject(repository, run, head, get(pr, 'number'));
    const answers = await context.verifier.verify(subject, reviewIdentity(repository), VERDICT_PREDICATE);
    receipt = reviewReceiptOf(answers, repository, run, head, get(pr, 'number'));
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

/** What the merge of an approved head waits for, or nothing. */
async function awaited(pr: Fields, head: string, context: Resolver): Promise<string | undefined> {
  try {
    await admitMerge(pr, head, context.forge, context.repository);
    return undefined;
  } catch (error) {
    // What is no wait (a hold a person put, a read refused) is said by the job merge, which reads it again and fails.
    return isWait(error, RESOLVE_WAITING) ? said(error) : undefined;
  }
}

/**
 * block on the review of its head whatever holds it or its gate run; approve on that review and on a gate run of its
 * head that holds its receipt, whatever holds the merge. The decision names the review it judged, and an approval what
 * was proved and whether the job merge starts.
 */
async function decideOpenPr(pr: Fields, woken: Woken, context: Resolver): Promise<Outputs> {
  // Every pull request merges on the review of its head: no path without one (docs/design/journal/219.md).
  const latest = await latestReview(context.forge, woken.head, context.repository);
  await reviewReceipt(latest.run, woken.head, pr, latest.verdict, context);
  const review = reviewOf(latest.run);
  if (latest.verdict === 'block') return { decision: 'block', review, reason: BLOCKED };
  const proved = await sourceRun(woken, context);
  // A newer review that has not settled may block the head: the check waits for it, and the merge with it.
  demand(!latest.unsettled, UNSETTLED);
  const wait = await awaited(pr, woken.head, context);
  return {
    decision: 'approve',
    review,
    merge: String(wait === undefined),
    proved_surface: canonical(proved.surface),
    reason: wait ?? 'Claude approves this head: the check of the verdict, then the merge',
  };
}

/** Whether a run of the push entry of the gate judged, or is judging, the commit. */
async function hasPushRun(sha: string, context: Resolver): Promise<boolean> {
  const path = `/repos/${context.repository}/actions/workflows/gate-push.yml/runs?branch=main&head_sha=${sha}`;
  for await (const push of records(context.forge, path, 'workflow_runs'))
    if (pushCoversCommit(push, sha)) return true;
  return false;
}

/** The outputs of the job. */
export type Outputs = Readonly<Record<string, string>>;

/**
 * What is left of a pull request already merged is the test of its commit, which the job merge passes on. A new run of the
 * file can follow one that merged and stopped before that test, so it passes it on whatever woke that one.
 */
async function passOn(pr: Fields, woken: Woken, context: Resolver, isNewRun: boolean): Promise<Outputs> {
  // Its gate run and receipt are required, as for a merge.
  await sourceRun(woken, context);
  const sha = fullSha(get(pr, 'merge_commit_sha'));
  const merged = { decision: 'already-merged', tested_sha: sha };
  if (await hasPushRun(sha, context)) {
    return { ...merged, run_tests: 'false', reason: 'An exact-SHA main push Pipeline already exists' };
  }
  // The completion of the gate merged this pull request, and tests the merge commit.
  if (woken.gate === undefined && !isNewRun) {
    return { ...merged, run_tests: 'false', reason: 'Already merged when the review or the approval came' };
  }
  return { ...merged, run_tests: 'true', reason: 'Test the confirmed protected merge commit' };
}

export async function resolve(event: unknown, context: Resolver): Promise<Outputs> {
  const woken = await wokenHead(event, context);
  const { number, pr } = await pullRequest(woken, context);
  const isNewRun = get(event, 'inputs') !== undefined;
  const decided =
    get(pr, 'merged') === true
      ? await passOn(pr, woken, context, isNewRun)
      : await decideOpenPr(pr, woken, context);
  return { pr_number: String(number), head_sha: woken.head, ...decided };
}
