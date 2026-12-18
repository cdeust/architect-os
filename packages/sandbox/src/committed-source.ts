// The text of a file at a commit of the worktree, for a line a review quotes (journal, §287): read from the object
// store and never from the disk or the index (`committedTree`), at the commit the pass started from, which its
// admission binds. The path comes from a verdict, written by a model: it never reaches git as a pathspec. The whole
// tree of the commit is listed once, and the path is looked up in that listing by equality.
import { committedTree, type CommittedEntry, type CommittedTree } from './committed-tree.js';
import type { SourceReader } from './cited-trees.js';

/**
 * A reader of the files of `commit` in the repository at `root`, as the worktree reader gives them: the text of a
 * regular file of at most `maxBytes`, in strict UTF-8, or `undefined`. Git is run on the first read only, then each
 * text once; it throws if git fails.
 */
export function committedSourceReader(root: string, commit: string, maxBytes: number): SourceReader {
  let tree: CommittedTree | undefined;
  let files: Map<string, CommittedEntry> | undefined;
  const texts = new Map<string, string | undefined>();
  return (path) => {
    if (texts.has(path)) return texts.get(path);
    tree ??= committedTree(root, [], 60_000, commit);
    files ??= new Map(tree.entries.filter(({ regular }) => regular).map((entry) => [entry.path, entry]));
    const entry = files.get(path);
    const text = entry === undefined || entry.size > maxBytes ? undefined : strict(tree.bytes([entry])[0]!);
    texts.set(path, text);
    return text;
  };
}

/** A text in strict UTF-8, or `undefined`: a file that is not text holds no line to quote. */
function strict(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
}
