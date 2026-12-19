// The paths a case-insensitive volume writes onto another (docs/design/journal/336.md): on such a
// volume, `steps/demo/PLAN.md`, `steps/DEMO/plan.md` or `Steps/demo/plan.md` land on `steps/demo/plan.md`, which a
// literal reading of the history does not see.

/**
 * A path folded beyond what the volume folds rather than short of it: its decomposed form, then the case folded whole
 * (`ß`, `ẞ` and `ss`, `ſ` and `s`, the Kelvin sign and `k` meet). A sweep of every code point of the basic multilingual
 * plane, and of its decomposed form, on an APFS volume found no collision this fold misses (journal §336).
 */
const folded = (path: string): string =>
  path.normalize('NFD').toLowerCase().toUpperCase().toLowerCase().normalize('NFD');

/** `a` and `b` name the same path, or one is a folder that holds the other. */
const meets = (a: string, b: string): boolean => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

/** The first path of the tree that, folded, meets one of the anchors without meeting it as written. */
export function foldedPath(paths: readonly string[], anchors: readonly string[]): string | undefined {
  return paths.find((path) =>
    anchors.some((anchor) => meets(folded(path), folded(anchor)) && !meets(path, anchor)),
  );
}
