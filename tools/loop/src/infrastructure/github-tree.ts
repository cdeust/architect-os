// The tree of a commit, read whole whatever its size, and what two trees differ by. GitHub cuts a recursive tree at
// 100,000 entries and 7 MB, and says so: the folder is then read alone, and each folder below it in the same way.
// source: https://docs.github.com/en/rest/git/trees#get-a-tree
import type { z } from 'zod';
import type { treeSchema } from './github-schemas.js';

export type Tree = z.output<ReturnType<typeof treeSchema>>;
export type Entry = Tree['tree'][number];
/** One tree by its number, with everything below it when `recursive`. */
export type ReadTree = (sha: string, recursive: boolean) => Promise<Tree>;

/** Every entry below a tree, each under its whole path. A folder GitHub cannot list alone is refused by name. */
export async function wholeTree(read: ReadTree, sha: string, folder = ''): Promise<readonly Entry[]> {
  const placed = ({ tree }: Tree): Entry[] => tree.map((entry) => ({ ...entry, path: folder + entry.path }));
  const below = await read(sha, true);
  if (!below.truncated) return placed(below);
  const alone = await read(sha, false);
  if (alone.truncated) throw new Error(`LOOP_FORGE_UNREADABLE: tree ${sha} cut`);
  const lists: (readonly Entry[])[] = [placed(alone)];
  for (const entry of alone.tree)
    if (entry.type === 'tree') lists.push(await wholeTree(read, entry.sha, `${folder}${entry.path}/`));
  return lists.flat();
}

/** The paths one tree adds, changes or removes against another: both names of a rename. */
export function changedPaths(before: readonly Entry[], after: readonly Entry[]): string[] {
  const files = (tree: readonly Entry[]): Map<string, string> =>
    new Map(
      tree
        .filter(({ type }) => type !== 'tree')
        .map(({ path, mode, sha }): [string, string] => [path, `${mode} ${sha}`]),
    );
  const [held, holds] = [files(before), files(after)];
  return [...new Set([...held.keys(), ...holds.keys()])].filter((path) => held.get(path) !== holds.get(path));
}
