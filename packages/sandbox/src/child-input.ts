import type { SpawnSyncReturns } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, openSync, unlinkSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * A descriptor that reads `bytes` from the first one. The file is new, of the account alone, and loses its name while it
 * is still empty: no path ever leads to the bytes, even if this process is killed. They are written at their place, which
 * leaves the descriptor at the start of the file for the program that receives it.
 */
function inputFile(bytes: Buffer): number {
  const path = join(tmpdir(), `aos-input-${randomUUID()}`);
  const descriptor = openSync(path, 'wx+', 0o600);
  try {
    unlinkSync(path);
    for (let at = 0; at < bytes.length;) at += writeSync(descriptor, bytes, at, bytes.length - at, at);
    return descriptor;
  } catch (error) {
    closeSync(descriptor);
    throw error;
  }
}

/**
 * Starts a program that reads `input` on its standard input: `start` receives what to give as the first stream of a
 * `spawnSync`. `stdio: [stdin]` leaves both outputs to their default, a pipe.
 *
 * The option `input` of `spawnSync` is never used. It sends the bytes through a socket, and on macOS a synchronous
 * launch whose input is longer than 65536 bytes can wait for ever: the program has read all it was sent, and the event
 * that says the rest can be written never comes (docs/design/journal/417.md, measured). A file has no such wait.
 *
 * An input that cannot be written is answered as `spawnSync` answers a program it cannot start: no status, and the error
 * under `error`. No input, or an empty one, is `ignore`: the program finds its input ended at once.
 */
export function withInput<Output>(
  input: string | Buffer | undefined,
  start: (stdin: number | 'ignore') => SpawnSyncReturns<Output>,
): SpawnSyncReturns<Output> {
  if (input === undefined || input.length === 0) return start('ignore');
  let descriptor: number;
  try {
    descriptor = inputFile(Buffer.from(input as string));
  } catch (error) {
    // The type of Node says that the outputs are always there; a program that did not start has none.
    return { status: null, stdout: null, stderr: null, error } as unknown as SpawnSyncReturns<Output>;
  }
  try {
    return start(descriptor);
  } finally {
    closeSync(descriptor);
  }
}
