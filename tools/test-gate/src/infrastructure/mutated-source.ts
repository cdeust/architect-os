import { parse } from '@babel/parser';
import type { Comment } from '@babel/types';

// The mutation tool replaces a node of the tree of a file and names the mutant by the text of the new node, printed on
// its own. The gate replaces text: what stood around the old node can then take a part of the new one (`await list()` in
// the place of `(await list()).filter(Boolean)`, before `.sort()`), or refuse it (`a ?? b` before `|| c`). The file is
// read with the parser of the tool, and the new node must stand in it whole, in the place of the old one.

/** A mutant as its inventory gives it: what it replaces in the source, positions from one, the end exclusive. */
export interface Replacement {
  readonly start: { readonly line: number; readonly column: number };
  readonly end: { readonly line: number; readonly column: number };
  readonly replacement: string;
}

/** Offset in `source` of a position (line and column from one). */
function offsetOf(source: string, { line, column }: Replacement['start']): number {
  const lines = source.split('\n');
  return lines.slice(0, line - 1).reduce((sum, text) => sum + text.length + 1, 0) + column - 1;
}

/** A node of the tree, or what holds some: every object the parser gives with a range is one. */
type Held = Readonly<Record<string, unknown>>;

/** Whether a node of the tree under `held` stands from `start` to `end`. */
function stands(held: Held, start: number, end: number): boolean {
  return Object.values(held).some((value) => {
    if (value === null || typeof value !== 'object') return false;
    const node = value as Held;
    return (node['start'] === start && node['end'] === end) || stands(node, start, end);
  });
}

/**
 * Whether `text`, the text of `file`, is a program that has a node from `start` to `end`: the comments that the tool
 * prints with a node are no part of it. One that goes on past `end` took what follows, and is no comment of the node.
 */
function hasNode(file: string, text: string, start: number, end: number): boolean {
  let read: ReturnType<typeof parse>;
  try {
    read = parse(text, {
      sourceType: 'module',
      ...(file.endsWith('.mjs') ? {} : { plugins: ['typescript'] }),
    });
  } catch {
    return false;
  }
  const bare = (read.comments as Required<Comment>[])
    .filter((comment) => comment.end <= end)
    .reduce(
      (left, comment) =>
        left.slice(0, comment.start) + ' '.repeat(comment.end - comment.start) + left.slice(comment.end),
      text,
    )
    .slice(start, end);
  return stands(read.program as unknown as Held, start + bare.search(/\S/), start + bare.trimEnd().length);
}

/** What can stand around the new node. The last closes on a line of its own, after a comment that would hold it. */
const AROUND = [
  ['', ''],
  ['(', ')'],
  ['(', '\n)'],
] as const;

/**
 * The text of `file` with the mutant applied: what it replaces gives its place to the new node, as it is printed when it
 * stands there whole, between parentheses otherwise. A mutant that stands in neither has no text, and no verdict.
 */
export function mutatedSource(file: string, source: string, mutant: Replacement): string {
  const { replacement } = mutant;
  const [start, end] = [offsetOf(source, mutant.start), offsetOf(source, mutant.end)];
  for (const [open, close] of AROUND) {
    const from = start + open.length;
    const text = source.slice(0, start) + open + replacement + close + source.slice(end);
    if (hasNode(file, text, from, from + replacement.length)) return text;
  }
  throw new Error(`mutant sans texte : ${file}:${mutant.start.line}:${mutant.start.column} ${replacement}`);
}
