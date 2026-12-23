// The files of the worktree a step runs in, as a citation reads them (cited-trees.ts, journal 427): each path under the
// one name the file system gives its file, and its bytes through one buffer, whatever the size of the file.
import { closeSync, constants, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { STEP_ARTIFACT_MAX_BYTES } from '@architect-os/contracts';
import type { SourceFiles } from './cited-trees.js';

/** The bytes of an open file, through one buffer; closes it at the end, or when the reader stops. */
function* piecesOf(descriptor: number): Generator<Uint8Array> {
  // The size of a piece, never a bound of the file: the `highWaterMark` of a Node file stream.
  // source: https://nodejs.org/docs/latest-v26.x/api/fs.html#fscreatereadstreampath-options
  const buffer = Buffer.allocUnsafe(64 * 1024);
  try {
    for (let length = readSync(descriptor, buffer); length > 0; length = readSync(descriptor, buffer))
      yield buffer.subarray(0, length);
  } finally {
    closeSync(descriptor);
  }
}

/**
 * The files of the worktree at `cwd`. A path leads to a regular file whose real path, its links followed, is under the
 * real path of `cwd`, and that the repository can carry (`STEP_ARTIFACT_MAX_BYTES`): a larger one is no part of a
 * change. Its name is relative to the root, as the file system writes it: `realpathSync.native` gives the case of the
 * disk, which a macOS volume does not tell apart (measured). The replay of a scenario passes that name to the runner.
 */
export const worktreeFiles = (cwd: string): SourceFiles => ({
  file(path) {
    try {
      const root = realpathSync.native(cwd);
      const real = realpathSync.native(resolve(cwd, path));
      const stats = statSync(real);
      if (real.startsWith(root + sep) && stats.isFile() && stats.size <= STEP_ARTIFACT_MAX_BYTES)
        return relative(root, real).split(sep).join('/');
    } catch {
      // Absent, or closed to this process.
    }
    return undefined;
  },
  pieces(file) {
    let descriptor: number;
    try {
      descriptor = openSync(join(realpathSync.native(cwd), file), constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch {
      // Closed to this process: there is no line of it to quote.
      return undefined;
    }
    return piecesOf(descriptor);
  },
});
