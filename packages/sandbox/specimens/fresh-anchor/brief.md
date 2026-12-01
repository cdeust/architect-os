# Build: a reader of the files a scout cites

Add `readCited(root, path)` in `packages/sandbox/src/read-cited.ts`. The host will call it with paths that a model wrote, to read the files a scout cites.

Its contract: it returns the text of a file of the worktree, and `undefined` for a path it refuses or a file it cannot read. It refuses an absolute path, a path with a `..` segment, and a path that names the data of git (`.git`) in any of its segments, whatever the case of the letters. It never throws.
