// The files of a commit of the worktree, for a line a review quotes (journal, §287): read from the object store and
// never from the disk or the index (`committedTree`), at the commit the pass started from, which its admission binds.
// The path comes from a verdict, written by a model: it never reaches git as a pathspec. The whole tree of the commit is
// listed once, and the path is looked up in that listing by equality.
import { isUtf8 } from 'node:buffer';
import { committedTree } from './committed-tree.js';
import type { SourceFiles } from './cited-trees.js';

/**
 * The files of `commit` in the repository at `root`: a regular file of at most `maxBytes`, whose bytes are strict
 * UTF-8, as a citation reads them. The tree is listed once, when this is called; the bytes of a file are read by one
 * git process when they are asked for, and only they are held then. It throws if git fails.
 */
export function committedFiles(root: string, commit: string, maxBytes: number): SourceFiles {
  const tree = committedTree(root, [], undefined, commit);
  const files = new Map(
    tree.entries
      .filter(({ regular, size }) => regular && size <= maxBytes)
      .map((entry) => [entry.path, entry] as const),
  );
  return {
    file: (path) => files.get(path)?.path,
    pieces(file) {
      const [bytes] = tree.bytes([files.get(file)!]);
      // A file that is not text holds no line to quote.
      return isUtf8(bytes!) ? [bytes!] : undefined;
    },
  };
}
