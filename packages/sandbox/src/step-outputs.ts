import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  rmdirSync,
  statSync,
} from 'node:fs';
import { basename, join, sep } from 'node:path';
import { hasAdmittedRun } from './runtime-context.js';
import { checkPrivateDirectory, privateStateDirectory } from './state-journal.js';

export interface StepOutputs {
  retained: string;
  streams: string;
  /** The name of the admitted run, the folder of `state/steps/` that holds `retained`. */
  run: string;
}

/**
 * The name an entry of these folders carries on the disk: its own, or its fingerprint when it is longer than the 255
 * bytes a file system gives a name. The file and the record of a Step still refuse a name beyond 32 characters
 * (step-file.ts, step-record.ts): this does not count on it. No name of ours starts with `_`, so that the two never
 * meet.
 * Whoever reads a file kept there names it by this too. The folder of a Step played from a folder has its own name: that
 * one was on a disk already.
 * source: ext4, https://docs.kernel.org/filesystems/ext4/directory.html (`name_len`, 255 bytes); APFS, `getconf NAME_MAX`
 */
export const diskName = (name: string): string =>
  Buffer.byteLength(name) <= 255 ? name : `_${createHash('sha256').update(name).digest('hex')}`;

/** The caller has validated the Step name. The intake supplies no output path. */
export function reserveStepOutputs(
  env: NodeJS.ProcessEnv,
  name: string,
  intake: string,
  worktree: string,
): StepOutputs {
  if (!hasAdmittedRun(env)) throw new Error('RUNTIME_ENTRY_REQUIRED');
  const root = env.ARCHITECT_OS_RUNTIME_ROOT!;
  const run = env.ARCHITECT_OS_RUN_DIR!;
  const id = basename(run);
  const retained = join(root, 'state', 'steps', id, diskName(name));
  const tmp = join(run, 'tmp');
  const streamGroup = join(tmp, 'steps');
  const streams = join(streamGroup, diskName(name));
  for (const input of [intake, worktree]) {
    const physical = realpathSync(input);
    for (const output of [retained, streams]) {
      if (
        output === physical ||
        output.startsWith(join(physical, sep)) ||
        physical.startsWith(join(output, sep))
      )
        throw new Error('Step outputs overlap an input tree');
    }
  }
  privateStateDirectory(root, ['steps', id]);
  const device = statSync(root, { bigint: true }).dev;
  checkPrivateDirectory(tmp, device);
  mkdirSync(streamGroup, { recursive: true, mode: 0o700 });
  checkPrivateDirectory(streamGroup, device);
  // A retry or concurrent caller cannot replace a previous attempt, even when it was interrupted.
  mkdirSync(retained, { mode: 0o700 });
  // Pin the new inode through stream reservation so a replacement cannot reuse its number.
  const directory = openSync(retained, constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    mkdirSync(streams, { mode: 0o700 });
  } catch (error) {
    try {
      const own = fstatSync(directory, { bigint: true });
      const current = lstatSync(retained, { bigint: true });
      if (current.dev === own.dev && current.ino === own.ino) rmdirSync(retained);
    } catch {
      // Preserve the original failure and any entries added in the meantime. rmdir only removes an empty directory.
    }
    throw error;
  } finally {
    closeSync(directory);
  }
  return { retained, streams, run: id };
}
