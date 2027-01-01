import { closeSync, constants, fsyncSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Publishes `text` whole under `path`: the complete bytes reach the disk under `staged`, then take their name. An
 * interruption at any point leaves `path` as it was and the next publication possible. The caller holds the lock of
 * `path`: `staged` then has one writer, so what an interrupted publication left there is removed. The rename replaces
 * without a word, so the caller has also read, under that lock, that nothing of worth has this name.
 */
export function publishPrivate(path: string, text: string, staged: string): void {
  rmSync(staged, { force: true });
  writeFileSync(staged, text, { mode: 0o600, flag: 'wx', flush: true });
  renameSync(staged, path);
  const directory = openSync(dirname(path), constants.O_RDONLY);
  try {
    fsyncSync(directory);
  } finally {
    closeSync(directory);
  }
}
