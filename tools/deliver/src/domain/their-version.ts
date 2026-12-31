// The reviewed change of one file, put on the version of the maintainer (docs/design/journal/510.md), pure. Their branch
// moves while a Build is made, and a file of the change may no longer be the one that was reviewed. Three versions decide:
// `before` and `after`, around the merge of the Build, and `theirs`. What cannot be decided without a choice is refused.
import { isDeepStrictEqual } from 'node:util';
import type { Contents, Held, TreeChange } from './upstream-ports.js';

type File = NonNullable<Held>;

/** A regular file, executable or not: a link and the commit of another repository hold no lines. */
const isFile = (held: Held): held is File => held?.mode.startsWith('100') === true;

const linesOf = (text: string): readonly string[] => text.split(/(?<=\n)/);

/** The content both sides give: the one that changed, or the merge, when it brings the reviewed lines and no other. */
function contentOf(before: string, after: string, theirs: string, contents: Contents): string | undefined {
  if (after === before) return theirs;
  if (theirs === before) return after;
  const merged = contents.merge(before, after, theirs);
  if (merged === undefined) return undefined;
  // What the merge adds to their lines and takes from them is what the change added and took, each as many times:
  // `merged - theirs = after - before`, written without a difference.
  const together = (...objects: readonly string[]) =>
    objects.flatMap((object) => linesOf(contents.text(object))).sort();
  return isDeepStrictEqual(together(merged, before), together(theirs, after)) ? merged : undefined;
}

/**
 * What the path becomes at the maintainer's, whose version is `theirs`, or `undefined` when a person has to choose. It
 * becomes what it is when they already have the change.
 */
export function onTheirVersion(
  { before, after }: TreeChange,
  theirs: Held,
  contents: Contents,
): { readonly after: Held } | undefined {
  if (isDeepStrictEqual(theirs, before) || isDeepStrictEqual(theirs, after)) return { after };
  if (!isFile(before) || !isFile(after) || !isFile(theirs)) return undefined;
  const object = contentOf(before.object, after.object, theirs.object, contents);
  if (object === undefined) return undefined;
  // A file is executable or not: when both sides changed that, they changed it to the same.
  const mode = after.mode === before.mode ? theirs.mode : after.mode;
  return { after: { mode, object } };
}

/** The paths of the change that a file of the maintainer stands in the way of: one is a folder where the other is a file. */
export function obstructed(changes: readonly TreeChange[], theirs: readonly string[]): readonly string[] {
  const changed = new Set(changes.map(({ path }) => path));
  const kept = theirs.filter((path) => !changed.has(path));
  const within = (path: string, folder: string): boolean => path.startsWith(`${folder}/`);
  return changes
    .filter(
      ({ path, after }) => after !== undefined && kept.some((one) => within(one, path) || within(path, one)),
    )
    .map(({ path }) => path);
}
