// Where the host finds a line a review cites (journal, §287). A review reads the change the build left in the
// worktree, which may remove a line: a review that speaks of it quotes it as it stood. The host looks each quoted line
// up in the worktree the build left first, then at the commit the pass started from, which its admission binds; a
// line in neither is refused. The page of the step says in which of the two each line was found.
import { rejection, type Rejection } from './scout-facts.js';

/** The text of a file of a tree, `undefined` if the tree holds no such file to quote. */
export type SourceReader = (path: string) => string | undefined;

/** The two trees a quoted line may stand in: the worktree the build left, and the commit the pass started from. */
export interface CitedTrees {
  readonly built: SourceReader;
  readonly base: SourceReader;
}

/** A line a review quotes: a file, a line of it from 1, and the text the host looks for on that line. */
export interface CitedLine {
  readonly file: string;
  readonly line: number;
  readonly quote: string;
}

/**
 * The tree in which the host finds a quoted line: `built` when the worktree the build left holds it, `base` when only
 * the commit the pass started from does; otherwise why the worktree does not hold it.
 */
export function citedIn(cited: CitedLine, trees: CitedTrees): 'built' | 'base' | { refused: Rejection } {
  const refused = rejection(cited, trees.built);
  if (refused === undefined) return 'built';
  return rejection(cited, trees.base) === undefined ? 'base' : { refused };
}

/** A tree that holds no file: the trees of a reading that knows only the worktree. */
export const noTree: SourceReader = () => undefined;

/** Whether two quoted lines are the same: the same file, line and quote. */
export const sameLine = (one: CitedLine, other: CitedLine): boolean =>
  one.file === other.file && one.line === other.line && one.quote === other.quote;
