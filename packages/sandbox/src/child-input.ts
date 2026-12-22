import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Starts a program that reads `input` on its standard input: `start` receives what to give as the first stream of a
 * synchronous launch, and the launch must have ended when it returns. `stdio: [stdin]` leaves both outputs to their
 * default, a pipe.
 *
 * The option `input` of `spawnSync` is never used. It sends the bytes through a socket, and on macOS a synchronous
 * launch whose input is longer than 65536 bytes can wait for ever: the program has read all it was sent, and the event
 * that says the rest can be written never comes (docs/design/journal/417.md, measured). A file has no such wait.
 *
 * The file is written in a new directory of the account alone, removed with it before the program starts: nothing is
 * left behind whatever ends the program. The program reads through a descriptor of its own, opened at the start of the
 * file. No input, or an empty one, is `ignore`: the program finds its input ended at once.
 */
export function withInput<Result>(
  input: string | Buffer | undefined,
  start: (stdin: number | 'ignore') => Result,
): Result {
  if (input === undefined || input.length === 0) return start('ignore');
  const directory = mkdtempSync(join(tmpdir(), 'aos-input-'));
  let descriptor: number;
  try {
    const path = join(directory, 'input');
    writeFileSync(path, input);
    descriptor = openSync(path, 'r');
  } finally {
    rmSync(directory, { recursive: true });
  }
  try {
    return start(descriptor);
  } finally {
    closeSync(descriptor);
  }
}
