// Where the host finds a line a review cites (journal, §287). A review reads the change the build left in the
// worktree, which may remove a line: a review that speaks of it quotes it as it stood. The host looks each quoted line
// up in the worktree the build left first, then at the commit the pass started from, which its admission binds, then at
// the commit the step started from, which the records of its earlier passes name (step-origin.ts): what one of them
// removed is delivered with this pass, so its review speaks of it too (journal, §452). A line in none of the three is
// refused. The page of the step says in which of them each line was found.
import { rejection, type Rejection } from './scout-facts.js';

/** The text of a file of a tree, `undefined` if the tree holds no such file to quote. */
export type SourceReader = (path: string) => string | undefined;

/** The trees a quoted line may stand in: the worktree the build left, then the commit the pass started from. */
export interface CitedTrees {
  readonly built: SourceReader;
  readonly base: SourceReader;
  /** The commit the step started from; it holds nothing (`noTree`) in a first pass, which started from it. */
  readonly origin: SourceReader;
}

/** The commits a quoted line that the worktree no longer holds is looked up at, the latest first. */
const commits = () => ['base', 'origin'] as const;

/** Where the host finds a quoted line. */
export type CitedTree = keyof CitedTrees;

/** A line that only a commit holds, and which. */
export interface CommittedLine extends CitedLine {
  readonly tree: 'base' | 'origin';
}

/** A line a review quotes: a file, a line of it from 1, and the text the host looks for on that line. */
export interface CitedLine {
  readonly file: string;
  readonly line: number;
  readonly quote: string;
}

/**
 * The first tree in which the host finds a quoted line, from the worktree the build left to the oldest commit; otherwise
 * why the worktree does not hold it.
 */
export function citedIn(cited: CitedLine, trees: CitedTrees): CitedTree | { refused: Rejection } {
  const refused = rejection(cited, trees.built);
  if (refused === undefined) return 'built';
  return commits().find((tree) => rejection(cited, trees[tree]) === undefined) ?? { refused };
}

/** A tree that holds no file: the trees of a reading that knows only the worktree. */
export const noTree: SourceReader = () => undefined;

/** Whether two quoted lines are the same: the same file, line and quote. */
export const sameLine = (one: CitedLine, other: CitedLine): boolean =>
  one.file === other.file && one.line === other.line && one.quote === other.quote;
