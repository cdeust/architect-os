// The one way a scenario runs a program entry (a module whose body is the program: it reads `process.argv`, writes
// stderr and sets `process.exitCode` at import). An ESM module body runs once per module instance, and a plain
// `await import(entry)` returns the instance cached by the first import of the process: run a second time in the same
// process (Stryker runs every scenario again, in one process, for each mutant it covers), the body does not run again,
// the scenario sees no exit code and no diagnostic, fails, and reports a mutant killed that it never judged.
// The URL of the module is the key of the ESM cache, its query string included: a new token loads a new instance of
// the entry file, whose body then runs again; its imports stay the cached instances of the process, as in production.
// It stays in this process so that, under Stryker, the instrumented entry runs where the active mutant is set: in a
// child process the scenario would judge no mutant at all. Journal, docs/design/journal/212.md.
import { mock } from 'node:test';
import { fileURLToPath } from 'node:url';

/** What one run of an entry left: the exit code it set and what it wrote on stderr. */
export interface EntryRun {
  readonly code: string | number | null | undefined;
  readonly err: string;
}

/** The token that makes one load of an entry its own module instance. */
export type EntryToken = () => string;

let loads = 0;
/** A new token for every load of the process: a counter, never a clock, which two loads in one millisecond share. */
export const freshToken: EntryToken = () => String(++loads);

/**
 * Runs the entry at `entry` (resolved by the caller from its own `import.meta.url`, so that under Stryker it is the
 * instrumented copy) as a program: `args` after the node and script words of `process.argv` (the arguments of this
 * process when omitted), stderr captured, no exit code before it. `process.argv`, `process.exitCode` and stderr are
 * given back as they were, whatever the entry did.
 */
export async function runEntry(
  entry: URL,
  args?: readonly string[],
  token: EntryToken = freshToken,
): Promise<EntryRun> {
  const argv = process.argv;
  const exitCode = process.exitCode;
  let err = '';
  const write = mock.method(process.stderr, 'write', (chunk: string | Uint8Array) => {
    err += String(chunk);
    return true;
  });
  const instance = new URL(entry);
  instance.searchParams.set('entry-run', token());
  if (args !== undefined) process.argv = [process.execPath, fileURLToPath(entry), ...args];
  process.exitCode = undefined;
  try {
    await import(instance.href);
    return { code: process.exitCode, err };
  } finally {
    write.mock.restore();
    process.argv = argv;
    process.exitCode = exitCode;
  }
}
