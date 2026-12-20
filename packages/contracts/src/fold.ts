// The paths a case-insensitive volume writes onto another (docs/design/journal/336.md): on such a
// volume, `steps/demo/PLAN.md`, `steps/DEMO/plan.md` or `Steps/demo/plan.md` land on `steps/demo/plan.md`, which a
// literal reading of the history does not see.

/**
 * A path folded beyond what the volume folds rather than short of it: its decomposed form, then the case folded whole
 * (`ß`, `ẞ` and `ss`, `ſ` and `s`, the Kelvin sign and `k` meet). Journal §336 records the APFS sweep and
 * the comparison of the uppercase folding key against the original key for ASCII anchors.
 */
const folded = (path: string): string => path.normalize('NFD').toLowerCase().toUpperCase().normalize('NFD');

/** `a` and `b` name the same path, or one is a folder that holds the other. */
const meets = (a: string, b: string): boolean => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

/** A new folder needs both its own name and all file ancestors free, including volume aliases. */
export function occupiedFolder(files: readonly string[], folder: string): boolean {
  const anchor = folded(folder);
  return files.some((path) => meets(folded(path), anchor));
}

/** The first path of the tree that, folded, meets one of the anchors without meeting it as written. */
export function foldedPath(paths: readonly string[], anchors: readonly string[]): string | undefined {
  return paths.find((path) =>
    anchors.some((anchor) => meets(folded(path), folded(anchor)) && !meets(path, anchor)),
  );
}
