// The pull requests of this repository into its main whose head is the commit that woke the resolver: that of the branch the
// waker names, then the others that share the commit, or those that an attempt before this one merged
// (docs/design/journal/445.md). `rattle/gate_admission` decides when each has its turn. A branch has at most one open pull
// request into main, and a commit can be the head of several branches.
// Sources: https://docs.github.com/en/rest/pulls/pulls#list-pull-requests (`head`, "in the format of `user:ref-name`"),
// https://docs.github.com/en/rest/commits/commits#list-pull-requests-associated-with-a-commit
import { ownerOf } from '#workflow-programs/domain/approval.js';
import { ADVANCED, type Place, isIntoMain, numberOf } from '#workflow-programs/domain/gate-run.js';
import { get, item } from '#workflow-programs/domain/json.js';
import type { Reader } from '#workflow-programs/application/gates.js';
import { records } from '#workflow-programs/application/reading.js';

/** The commit has no open pull request: opening one, or opening it again, runs its gate, which wakes the resolver. */
export const NONE_OPEN = 'merge held: no open pull request into main has this commit as its head';

export interface PullRequests {
  /** Those merged since the waker began, in a run that follows one that may have stopped after the merge: handed on. */
  readonly merged: readonly unknown[];
  /** Those a merge is judged for, in the order of their turns. */
  readonly open: readonly unknown[];
  /** What the merge waits for when there is none. */
  readonly absent: string;
}

/** A time as GitHub writes it, in milliseconds; not a number for what is none. */
const timeOf = (value: unknown): number => Date.parse(String(value));

/**
 * What GitHub gives of the commit, asked by the branch and by the commit: a pull request is listed for each of its commits,
 * not for its head alone (read on #390, #392, #393 and #394, docs/design/journal/416.md). When none has it as its head and
 * one holds it under a newer head, the commit was superseded, and the runs of the newer head decide.
 *
 * `since` is when the waker began, in a run that follows another one: what was merged since then can still wait for the test
 * of its commit. In any other run what is merged is left out: who merged it hands it on.
 */
export async function pullRequestsOf(
  place: Place,
  { forge, repository, decide }: Pick<Reader, 'forge' | 'repository' | 'decide'>,
  since?: number,
): Promise<PullRequests> {
  const prefix = `/repos/${repository}`;
  // A branch can have `#`, `&` and `+` in its name (git-scm.com/docs/git-check-ref-format).
  const head = `${ownerOf(repository)}:${encodeURIComponent(place.branch)}`;
  const listed = new Map<number, unknown>();
  let superseded = false;
  for (const path of [
    `${prefix}/pulls?state=open&base=main&head=${head}`,
    `${prefix}/commits/${place.head}/pulls`,
  ]) {
    for await (const pr of records(forge, path)) {
      if (!isIntoMain(pr, repository)) continue;
      if (get(item(pr, 'head'), 'sha') === place.head) listed.set(numberOf(pr), pr);
      else superseded = true;
    }
  }
  const inTurn = [...listed.values()].map((pr) => ({
    pr,
    turn: decide('turn', {
      merged_here: since !== undefined && timeOf(get(pr, 'merged_at')) >= since,
      is_own: get(item(pr, 'head'), 'ref') === place.branch,
      is_open: get(pr, 'state') === 'open',
    }),
  }));
  const at = (turn: string): unknown[] => inTurn.filter((it) => it.turn === turn).map(({ pr }) => pr);
  return {
    merged: at('handed_on'),
    open: [...at('first'), ...at('later')],
    absent: superseded ? ADVANCED : NONE_OPEN,
  };
}
