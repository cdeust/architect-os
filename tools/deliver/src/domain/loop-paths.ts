// The paths the loop owns in a target it works (docs/design/journal/510.md): the records of its steps, the ledger of
// their errors, the description of the target, and the entry workflows. The list is closed and lives in the code, so that
// no description can shorten it: a commit published to an upstream holds none of them.

/** A path that ends with `/` is a folder and all it holds; any other is one file. */
export const loopPaths = (): readonly string[] => [
  'steps/',
  'reflection/',
  '.aos/',
  '.github/workflows/loop-entry.yml',
  '.github/workflows/loop-stage.yml',
  '.github/workflows/intent-delivery.yml',
  '.github/workflows/upstream-branch.yml',
];

/**
 * The entry of the list that holds `path`, undefined for a path of the project. Whatever its case: a file system that
 * ignores case holds `Steps/a` and `steps/a` at one place. The bare name of a folder of the list is that folder's: a file
 * or a link there would stand in its place.
 */
export function loopPathOf(path: string): string | undefined {
  const folded = path.toLowerCase();
  return loopPaths().find((owned) =>
    owned.endsWith('/') ? `${folded}/`.startsWith(owned) : folded === owned,
  );
}
