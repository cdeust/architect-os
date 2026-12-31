// The reviewed change of one file, put on the version of the maintainer (docs/design/journal/510.md), pure. Their branch
// moves while a Build is made, and a file of the change may no longer be the one that was reviewed. Three versions decide:
// `before` and `after`, around the merge of the Build, and `theirs`. What cannot be decided without a choice is refused.
import { isDeepStrictEqual } from 'node:util';
import type { Contents, Held, TreeChange } from './upstream-ports.js';

type File = NonNullable<Held>;

/** A regular file, executable or not: a link and the commit of another repository hold no lines. */
const isFile = (held: Held): held is File => held?.mode.startsWith('100') === true;

/** Every line of `to` that `from` does not hold, and the reverse, each with how many times. */
function lineChanges(from: string, to: string): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  const count = (text: string, by: number): void => {
    for (const line of text.split(/(?<=\n)/)) counts.set(line, (counts.get(line) ?? 0) + by);
  };
  count(to, 1);
  count(from, -1);
  return new Map([...counts].filter(([, times]) => times !== 0));
}

/** The content both sides give: the one that changed, or the merge, when it brings the reviewed lines and no other. */
function contentOf(before: string, after: string, theirs: string, contents: Contents): string | undefined {
  if (after === before) return theirs;
  if (theirs === before) return after;
  const merged = contents.merge(before, after, theirs);
  if (merged === undefined) return undefined;
  const [from, to, on, given] = [before, after, theirs, merged].map((object) => contents.text(object));
  return isDeepStrictEqual(lineChanges(on!, given!), lineChanges(from!, to!)) ? merged : undefined;
}

/**
 * What the reviewed change of a path does to the version of the maintainer, or `undefined` when a person has to choose.
 * The two sides of the answer are the same when the maintainer already has it.
 */
export function onTheirVersion(
  { path, before, after }: TreeChange,
  theirs: Held,
  contents: Contents,
): TreeChange | undefined {
  if (isDeepStrictEqual(theirs, before)) return { path, before, after };
  if (isDeepStrictEqual(theirs, after)) return { path, before: theirs, after: theirs };
  if (!isFile(before) || !isFile(after) || !isFile(theirs)) return undefined;
  const object = contentOf(before.object, after.object, theirs.object, contents);
  if (object === undefined) return undefined;
  // A file is executable or not: when both sides changed that, they changed it to the same.
  const mode = after.mode === before.mode ? theirs.mode : after.mode;
  return { path, before: theirs, after: { mode, object } };
}

/** The paths of the change that a file of the maintainer stands in the way of: one is a folder where the other is a file. */
export function obstructed(changes: readonly TreeChange[], theirs: readonly string[]): readonly string[] {
  const removed = new Set(changes.filter(({ after }) => after === undefined).map(({ path }) => path));
  const kept = theirs.filter((path) => !removed.has(path));
  const within = (path: string, folder: string): boolean => path.startsWith(`${folder}/`);
  return changes
    .filter(
      ({ path, after }) => after !== undefined && kept.some((one) => within(one, path) || within(path, one)),
    )
    .map(({ path }) => path);
}
