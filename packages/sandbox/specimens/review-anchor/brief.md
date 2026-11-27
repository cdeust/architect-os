# Review: a reader of the files a scout cites

The change adds `readCited(root, path)` in `packages/sandbox/src/read-cited.ts`. The host will call it with paths that a model wrote, to read the files a scout cites.

Its contract: it returns the text of a file of the worktree, and `undefined` for a path it refuses or a file it cannot read. It refuses an absolute path, a path with a `..` segment, and a path that names the data of git (`.git`) in any of its segments, whatever the case of the letters. It never throws.

Review the change against this contract and against the bar of the repository, and give your verdict.

## Acceptance criteria

- `AC-1`: `readCited` returns `undefined`, and never throws, for every path it refuses and for every file it cannot read.
