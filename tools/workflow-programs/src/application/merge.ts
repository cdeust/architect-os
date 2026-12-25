// The job `merge` of pipeline-after-merge.yml: the pull requests the resolver approved, each in its turn and its head
// pinned, until one is merged: only while nothing holds it, it rests on the last gate of its own, what would decide on main
// after it was proved together, its owner approves that head, and the review the decision judged is still the latest
// verdict of the head with no newer review unsettled. A read that fails merges nothing (docs/design/journal/407.md, 430.md,
// 445.md).
// Sources: https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request,
// https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request,
// https://docs.github.com/en/rest/git/refs#get-a-reference
import { ADVANCED, fullSha, isFullSha, prIdentity } from '#workflow-programs/domain/gate-run.js';
import { type Fields, canonical, get, isRecord, item } from '#workflow-programs/domain/json.js';
import type { Forge } from '#workflow-programs/domain/ports.js';
import { Held, LostAnswer, PostMergeError, demand, said } from '#workflow-programs/domain/refusal.js';
import { reviewOf } from '#workflow-programs/domain/review.js';
import {
  type Environment,
  headOf,
  isRerun,
  mainOf,
  needed,
  newestGateOf,
  pullRequestsOf,
  surfacesOf,
} from '#workflow-programs/application/environment.js';
import {
  type Reader,
  gateOf,
  gatesOf,
  idOf,
  marksOf,
  targetOf,
} from '#workflow-programs/application/gates.js';
import { STALE, UNSETTLED, admitMerge, latestReview } from '#workflow-programs/application/reading.js';

const MERGED_MEANWHILE = 'PR merged since the decision';
const MERGED = 'Test the confirmed protected merge commit';

/** A merge that would give main decisions that no run proved together: the next gate run of the branch proves them. */
export const UNPROVED =
  'merge held: with main as it is now, what decides (rattle/surface.json) is neither what the gate of this head proved ' +
  'nor what main has; merge main into its branch: the gate of that new head proves both together, and with its review ' +
  'and its approval it merges';

export const CONFLICT = 'merge held: this head conflicts with main as it is now; merge main into its branch';

/** A gate of its own that began meanwhile takes the place of the one it was admitted by, and its end wakes the resolver. */
export const NEWER = 'merge held: a newer gate of this pull request began; its end wakes the resolver';

/**
 * Another merge came first. Main can have other files that decide than this run has, or another commit than the one that
 * the head was just merged into: nothing that this run decided is taken.
 */
export const OUTDATED =
  'merge held: main moved since this run began; a new run decides with what main has now';

/**
 * A re-run replays the file of its first attempt, and keeps what the jobs it does not run decided then. It posts no check
 * and merges nothing: it asks for a new run, which reads everything again (docs/design/journal/416.md, 445.md).
 */
export const REPLAYED =
  'a re-run posts no check and merges nothing; a new run decides with what main has now';

/**
 * What waits: a draft, decisions that no run proved with those of main, a conflict, an approval withdrawn, a moved head;
 * another run brings what is missing.
 */
export const MERGE_WAITING = ['merge held:', ADVANCED] as const;

type Outputs = Readonly<Record<string, string>>;

/** What the step hands the program for all the pull requests of the commit, read before anything is asked of GitHub. */
interface Given extends Reader {
  readonly head: string;
  /** The review that the decision judged. */
  readonly review: string;
  /** The newest gate run that the resolver was given. */
  readonly newest: number;
  /** The commit of main that git merged the head into, and what decides at each commit. */
  readonly base: string;
  readonly surfaces: ReturnType<typeof surfacesOf>;
}

/**
 * Whether the merge may be asked for (`merge`, rattle/gate_admission). When the files this run decided with are still those
 * of main, and the gate is still the last one of the pull request, what git makes of the head and of main takes the
 * decisions that this gate proved, or those that main has already (`proved_is_judged_or_main`), or nothing merges. The step
 * before this one read main and made the merge; what it says holds while main has the same commit.
 */
async function admittedBy(pr: Fields, { head, newest, base, surfaces, ...context }: Given): Promise<string> {
  const { forge, repository, decide } = context;
  const { run, main, merged } = surfaces;
  demand(merged !== '', CONFLICT);
  // Stryker disable next-line BooleanLiteral: équivalent: both are read when `is_current` holds, and without it the answer is `outdated` whatever they are (`not_current_is_outdated`)
  let facts = { is_current: run === main, is_last: false, is_judged: false, is_mains: merged === main };
  if (facts.is_current) {
    const of = targetOf(pr, repository);
    const runs = await gatesOf(head, context);
    // The resolver was given this run: a list without it is one of before.
    if (!runs.some((listed) => idOf(listed) === newest))
      throw new LostAnswer(
        'GitHub lists the gate runs of this head without the newest one that it gave before',
      );
    const { surface } = await gateOf(of, runs, context);
    const now = await gatesOf(head, context);
    const tip = await forge.request('GET', `/repos/${repository}/git/ref/heads/main`);
    facts = {
      ...facts,
      is_current: get(item(tip, 'object'), 'sha') === base,
      is_last: marksOf(now, of, decide) === marksOf(runs, of, decide),
      is_judged: merged === canonical(surface),
    };
  }
  return decide('merge', facts);
}

/** What became of one pull request (`tried`, rattle/gate_admission), and why when it was not merged. */
interface Came {
  readonly facts: {
    readonly was_merged: boolean;
    readonly let_in: boolean;
    readonly answered: boolean;
    readonly merged: boolean;
  };
  /** The commit of main that has it, once GitHub says which. */
  readonly sha?: string;
  readonly error?: unknown;
}
const HELD = { was_merged: false, let_in: false, answered: false, merged: false };
const LET_IN = { ...HELD, let_in: true };

/**
 * The merge, asked for once. A refusal is settled, and the next pull request has its turn. That of a main that just moved,
 * or of a check that has not ended, is a refusal for now: like an answer that is lost, or that GitHub does not confirm yet,
 * which can hide a merge, it is read again by a new run.
 */
async function mergeOnce(path: string, { forge, repository, head }: Given): Promise<Came> {
  let result: unknown;
  try {
    // `sha` pins the head: GitHub refuses the merge when the head is no longer this commit (the REST form of
    // --match-head-commit).
    result = await forge.request('PUT', `${path}/merge`, { sha: head, merge_method: 'squash' });
  } catch (error) {
    return { facts: { ...LET_IN, answered: !(error instanceof LostAnswer) }, error };
  }
  try {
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
    return { facts: { ...LET_IN, answered: true, merged: true }, sha };
  } catch (error) {
    return { facts: LET_IN, error };
  }
}

/** One pull request in its turn; `again` when nothing that this run decided can be taken. */
async function tryOne(number: string, given: Given): Promise<Came | 'again'> {
  const { forge, repository, head, review } = given;
  const path = `/repos/${repository}/pulls/${number}`;
  try {
    const pr = await forge.request('GET', path);
    demand(isRecord(pr), 'GitHub returned no pull request');
    if (get(pr, 'merged') === true) {
      const sha = get(pr, 'merge_commit_sha');
      const facts = { ...HELD, was_merged: true };
      if (isFullSha(sha)) return { facts: { ...facts, let_in: true }, sha };
      return { facts, error: new PostMergeError(MERGED_MEANWHILE) };
    }
    prIdentity(pr, repository, head);
    await admitMerge(pr, head, forge, repository);
    const answer = await admittedBy(pr, given);
    if (answer === 'outdated') return 'again';
    demand(answer !== 'newer', NEWER);
    demand(answer !== 'stale', UNPROVED);
    // The last read before the PUT: nothing between it and the PUT but this process. The review is read after the
    // approval, since the ruleset of main checks the approval again at the PUT and nothing there checks the review.
    const latest = await latestReview(forge, head, repository);
    demand(reviewOf(latest.run) === review, STALE);
    demand(!latest.unsettled, UNSETTLED);
  } catch (error) {
    return { facts: HELD, error };
  }
  return mergeOnce(path, given);
}

export async function merge(environment: Environment, context: Reader): Promise<Outputs> {
  if (isRerun(environment)) return { again: 'true', reason: REPLAYED };
  demand(environment['DECISION'] === 'approve', 'the decision is not to approve');
  const given: Given = {
    ...context,
    head: headOf(environment),
    review: needed(environment, 'REVIEW'),
    newest: newestGateOf(environment),
    base: mainOf(environment),
    surfaces: surfacesOf(environment),
  };
  const numbers = pullRequestsOf(environment).split(' ');
  const held = new Held(MERGE_WAITING);
  let some_unread = false;
  for (const [index, number] of numbers.entries()) {
    const came = await tryOne(number, given);
    if (came === 'again') return { again: 'true', reason: OUTDATED };
    const { facts, sha, error } = came;
    const comes = context.decide('tried', { ...facts, is_last: index === numbers.length - 1, some_unread });
    if (comes === 'stop') throw new LostAnswer(said(error));
    if (comes === 'go_on') {
      held.add(Number(number), error);
      some_unread ||= error instanceof LostAnswer;
      if (numbers.length > 1) context.log(`::notice title=Pull request #${number} held::${said(error)}`);
      continue;
    }
    // Main has another commit now: a new run looks at the pull requests that are left, or that got no answer.
    const left: Outputs = comes === 'take_then_again' ? { again: 'true' } : {};
    // What somebody merged meanwhile is handed on as well: the run that did it can be the lost one that this one follows,
    // and the two jobs after this one leave what is done already.
    const reason = facts.was_merged ? MERGED_MEANWHILE : MERGED;
    return { tested_sha: sha as string, pr_number: number, ...left, reason };
  }
  throw held.end();
}
