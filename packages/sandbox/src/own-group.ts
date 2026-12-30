import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { text } from 'node:stream/consumers';

export interface OwnGroupOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly signal?: AbortSignal;
}

/** What a terminal, a closed terminal or npm sends to the whole group of the host. */
const groupSignals = (): unknown[] => ['SIGINT', 'SIGHUP', 'SIGTERM', 'SIGQUIT'];

/**
 * Runs a command in a process group of its own and gives what it printed. A Ctrl-C or a closed terminal reaches every
 * process of the host's group: a removal under way would end with it, whatever the host does with its own signal. Only
 * `signal` ends this command. `execFile` has no such option.
 *
 * The child leaves the host's group just after it is born. A signal that reaches the group before that waits in the
 * child, and ends it before the program starts (libuv 1.53.0, src/unix/process.c: signals are blocked, then fork,
 * setsid, signals are allowed, exec). It is started again. The second copy of a Ctrl-C comes at that very moment, since
 * the first one starts the cleanup. Later the terminal cannot reach the command. Whoever signals it alone has it
 * started again too: a lookup or a removal can be repeated, and a creation repeated under its name is refused.
 */
export async function runInOwnGroup(file: string, args: readonly string[], options: OwnGroupOptions) {
  for (;;) {
    const child = spawn(file, args, {
      ...options,
      killSignal: 'SIGKILL',
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const [[code, signal], stdout] = await Promise.all([once(child, 'close'), text(child.stdout)]);
    if (!groupSignals().includes(signal)) return { code: code as number | null, stdout };
  }
}
