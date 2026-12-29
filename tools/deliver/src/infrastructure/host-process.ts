import { spawn, spawnSync } from 'node:child_process';
import { closeSync, constants, fstatSync, ftruncateSync, openSync } from 'node:fs';
import { withInput } from '@architect-os/sandbox/child-input';

/**
 * The only file of tools/deliver that starts processes: named exception of the rule child-process-only-in-sandbox in
 * .dependency-cruiser.cjs. A program is always an argv, never a line given to a shell.
 */

/** What a program printed on its standard output, and the exit code it ended with. */
export interface Finished<Output = string> {
  status: number;
  out: Output;
}

/**
 * The host variables a program is given, by name, and the environment those names are taken from. The rule is the one of
 * docs/design/orchestration-fable-5-2.md §14, « Un environnement fermé pour git »: a closed list, never the whole
 * environment of the process.
 */
export interface HostEnvironment {
  readonly names: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** The environment of a program: each of `host.names` that `host.env` has as an own property and sets, then `added`, which wins. Nothing else. */
export function closedEnvironment(
  host: HostEnvironment,
  added: Readonly<Record<string, string>>,
): Record<string, string> {
  const given: Record<string, string> = {};
  for (const name of host.names) {
    const value = Object.hasOwn(host.env, name) ? host.env[name] : undefined;
    if (value !== undefined) given[name] = value;
  }
  return { ...given, ...added };
}

/**
 * Runs `program` in `cwd` and waits for its end, with `environment` as its whole environment: nothing of this process
 * is added to it. Its input is optional and given by `withInput`, never through a pipe; both outputs are pipes of this
 * call, and its standard error is captured apart, for a caller that reads it and never shows it. `undefined`: the program did not run
 * to its end (it could not be started, or a signal ended it); a program that exited with a non-zero code is a `Finished`
 * like another.
 */
export function runToEndBytes(
  program: string,
  args: readonly string[],
  cwd: string,
  environment: Readonly<Record<string, string>>,
  input?: string,
): (Finished<Buffer> & { err: Buffer }) | undefined {
  const result = withInput(input, (stdin) =>
    spawnSync(program, args, {
      cwd,
      env: environment,
      stdio: [stdin],
      // The lists of a whole tree pass here: the default of Node (1 MiB) would end git before its end.
      maxBuffer: Infinity,
    }),
  );
  return result.status === null
    ? undefined
    : { status: result.status, out: result.stdout, err: result.stderr };
}

/** Text protocol of the host callers that expect text, such as the GitHub JSON response. */
export function runToEnd(
  program: string,
  args: readonly string[],
  cwd: string,
  environment: Readonly<Record<string, string>>,
  input?: string,
): (Finished & { err: string }) | undefined {
  const finished = runToEndBytes(program, args, cwd, environment, input);
  return finished && { status: finished.status, out: finished.out.toString(), err: finished.err.toString() };
}

/**
 * Runs `program` in `cwd` with both outputs written to the file `log` (created, or emptied) and no input, and gives its
 * exit code: 1 when a signal ended it or it could not be started, whether `spawn` says so by an event or by throwing.
 * Only the explicitly supplied environment reaches the Gate.
 */
export async function runToFile(
  program: string,
  args: readonly string[],
  cwd: string,
  log: string,
  environment: Readonly<Record<string, string>>,
): Promise<number> {
  const descriptor = openSync(
    log,
    constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    0o600,
  );
  try {
    const file = fstatSync(descriptor);
    if (!file.isFile() || file.nlink !== 1) return 1;
    ftruncateSync(descriptor, 0);
    return await new Promise<number>((resolve) => {
      const child = spawn(program, args, {
        cwd,
        env: environment,
        stdio: ['ignore', descriptor, descriptor],
      });
      child.on('error', () => resolve(1));
      child.on('close', (code) => resolve(code ?? 1));
    });
  } catch {
    // `spawn` threw instead of emitting `error` (an argument it refuses): the program could not be started.
    return 1;
  } finally {
    closeSync(descriptor);
  }
}
