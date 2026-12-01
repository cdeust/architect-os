import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import type { Socket } from 'node:net';
import { existsSync, realpathSync } from 'node:fs';
import { userInfo } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BINARIES = ['initdb', 'pg_ctl', 'createdb'] as const;
const WATCHDOG = fileURLToPath(new URL('./pg-watchdog.mjs', import.meta.url));
// One deadline for the whole start, counted from the spawn of the launcher: the sum of the watchdog's own bounds
// (./pg-watchdog.mjs: DETACH_WITHIN_MS + INITDB_WITHIN_MS + START_WITHIN_S + START_BACKSTOP_MS). The hook that asks for
// a server (./postgres.ts) allows it and createdb.
const READY_WITHIN_MS = 115_000;
// The channels of the watchdogs of this process: a reference, so that none is collected and closed before it ends.
const held: Socket[] = [];
// The servers whose watchdog ended during their start: nobody else will stop them (disposeAbandoned).
const abandoned: { readonly dir: string; readonly binDir: string }[] = [];
const TIMEOUT = Symbol('timeout');

export interface Server {
  readonly dir: string;
  readonly socketDir: string;
  readonly bin: (name: string) => string;
  readonly user: string;
}

/** What `startServer` may be given instead of its defaults: the scenarios of features/infra/postgres-watchdog.feature. */
export interface StartOptions {
  readonly binDir?: string;
  readonly watchdog?: string;
  readonly readyWithinMs?: number;
  readonly initdbWithinMs?: number;
}

/**
 * Why a start failed. INITDB_FAILED and PG_CTL_START_FAILED are the server's own failures, reported by the watchdog:
 * the next start would fail the same way. The others are failures of the watch around it, or a time (initdb's bound,
 * pg_ctl's -t or ours, the owner's deadline), and a next start may hold.
 */
export type StartFailure =
  | 'WATCHDOG_LAUNCH_FAILED'
  | 'WATCHDOG_ENDED'
  | 'WATCHDOG_NOT_DETACHED'
  | 'WATCHDOG_FAILED'
  | 'WATCHDOG_REPORT_INVALID'
  | 'NOT_READY_IN_TIME'
  | 'INITDB_FAILED'
  | 'INITDB_TIMED_OUT'
  | 'PG_CTL_START_FAILED'
  | 'PG_CTL_TIMED_OUT';

const SERVER_FAILURES: ReadonlySet<StartFailure> = new Set(['INITDB_FAILED', 'PG_CTL_START_FAILED']);
const REPORTED: ReadonlySet<string> = new Set([
  'WATCHDOG_NOT_DETACHED',
  'WATCHDOG_FAILED',
  'INITDB_FAILED',
  'INITDB_TIMED_OUT',
  'PG_CTL_START_FAILED',
  'PG_CTL_TIMED_OUT',
]);

/** What becomes of the directory after a failure, as the code and the directory say. */
function fate(code: StartFailure, dir: string | null): string {
  if (dir === null) return 'No directory was made.';
  if (code === 'WATCHDOG_ENDED') {
    return `The watchdog ended during the start: ${dir} and any server started in it are left to disposeAbandoned (AfterAll of this process).`;
  }
  return `The watchdog stops any server left in ${dir} and removes the directory once none runs in it, else keeps it.`;
}

export class ServerStartError extends Error {
  constructor(
    readonly code: StartFailure,
    readonly dir: string | null,
    detail: string,
  ) {
    super(`@postgres ${code}: ${detail}. ${fate(code, dir)}`);
  }

  /** The server itself failed to start, not the watch around it. */
  get serverFailed(): boolean {
    return SERVER_FAILURES.has(this.code);
  }
}

// macOS: without a locale, postmaster becomes multithreaded at startup and `pg_ctl start` fails ("set LC_ALL").
// Every PostgreSQL binary runs with LC_ALL=C on top of the inherited environment.
export const PG_ENV: NodeJS.ProcessEnv = { ...process.env, LC_ALL: 'C' };

/** PG_BIN, else the directory of the pg_ctl found on PATH. Never skips: a missing server fails the scenario. */
function binaryDirectory(): string {
  const fromEnv = process.env['PG_BIN'];
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv;
  for (const dir of (process.env['PATH'] ?? '').split(delimiter)) {
    const candidate = join(dir, 'pg_ctl');
    if (dir !== '' && existsSync(candidate)) return dirname(realpathSync(candidate));
  }
  throw new Error(
    'A @postgres scenario needs a PostgreSQL 17 with pgvector: set PG_BIN to its bin directory or put pg_ctl on PATH. Neither is available.',
  );
}

/**
 * Starts a disposable server whose lifetime is bound to this process. A detached watchdog (./pg-watchdog.mjs) owns the
 * whole life of the server: it makes its directory, runs initdb and pg_ctl itself, so nothing of the server descends
 * from this process, reports on a channel this process holds (a socket pair on the launcher's fd 3, handed to the
 * watch), and, once this process is gone, however it ended, stops the server and removes its directory when no
 * server runs in it any more. This process makes nothing on disk and removes nothing: a failure names the directory.
 */
export async function startServer(options: StartOptions = {}): Promise<Server> {
  const binDir = options.binDir ?? binaryDirectory();
  const bin = (name: string) => join(binDir, name);
  for (const name of BINARIES) {
    if (!existsSync(bin(name))) throw new Error(`@postgres: ${bin(name)} not found (PG_BIN=${binDir})`);
  }
  const withinMs = options.readyWithinMs ?? READY_WITHIN_MS;
  const deadline = Date.now() + withinMs;
  const env =
    options.initdbWithinMs === undefined
      ? PG_ENV
      : { ...PG_ENV, AOS_PG_INITDB_WITHIN_MS: String(options.initdbWithinMs) };
  // stdio 'pipe' at index 3: a socket pair, readable and writable from here (child_process.d.ts, subprocess.stdio).
  const launcher = spawn(process.execPath, [options.watchdog ?? WATCHDOG, 'launch', binDir], {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
    env,
  });
  const channel = launcher.stdio[3] as Socket;
  // Read from now on: a line written while this process is busy waits in the stream.
  const lines = lineReader(channel);
  let dir: string | null = null;
  const fail = (code: StartFailure, detail: string) => new ServerStartError(code, dir, detail);
  try {
    const [code] = (await once(launcher, 'exit')) as [number | null];
    if (code !== 0) throw fail('WATCHDOG_LAUNCH_FAILED', `the launcher of the watchdog ended with ${code}`);
    for (;;) {
      const line = await lines.next(deadline);
      if (line === TIMEOUT)
        throw fail('NOT_READY_IN_TIME', `the watchdog did not report within ${withinMs} ms`);
      if (line === null) {
        if (dir !== null) abandoned.push({ dir, binDir });
        throw fail('WATCHDOG_ENDED', 'the channel of the watchdog closed before it reported');
      }
      const value = parse(line);
      if (dir === null && typeof value.dir === 'string') {
        dir = value.dir;
        continue;
      }
      if (dir !== null && value.ready === true) break;
      if (typeof value.failed === 'string' && REPORTED.has(value.failed)) {
        throw fail(value.failed as StartFailure, String(value.message ?? ''));
      }
      throw fail('WATCHDOG_REPORT_INVALID', `the watchdog reported ${JSON.stringify(line)}`);
    }
  } catch (error) {
    // The close tells the watchdog to dispose of what its start left.
    channel.destroy();
    throw error;
  }
  // Held for the life of this process, and keeping nothing alive: only the end of the process closes it.
  held.push(channel.unref());
  return { dir, socketDir: dir, bin, user: userInfo().username };
}

function parse(line: string): { dir?: unknown; ready?: unknown; failed?: unknown; message?: unknown } {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === 'object' && value !== null ? value : {};
  } catch {
    return {};
  }
}

/** The lines of a stream, each awaited until a deadline: the line, null once the stream closed, or TIMEOUT. */
function lineReader(stream: Socket): { next: (deadline: number) => Promise<string | null | typeof TIMEOUT> } {
  let text = '';
  let closed = false;
  const waiting: (() => void)[] = [];
  const wake = () => {
    for (const resume of waiting.splice(0)) resume();
  };
  stream
    .setEncoding('utf8')
    .on('data', (chunk: string) => {
      text += chunk;
      wake();
    })
    .on('error', () => {})
    .once('close', () => {
      closed = true;
      wake();
    });
  return {
    async next(deadline) {
      for (;;) {
        const newline = text.indexOf('\n');
        if (newline >= 0) {
          const line = text.slice(0, newline);
          text = text.slice(newline + 1);
          return line;
        }
        if (closed) return null;
        const left = deadline - Date.now();
        if (left <= 0) return TIMEOUT;
        await new Promise<void>((resume) => {
          const timer = setTimeout(resume, left);
          waiting.push(() => {
            clearTimeout(timer);
            resume();
          });
        });
      }
    },
  };
}

/**
 * One server for every @postgres scenario of this process (./postgres.ts). A start that failed is kept only when the
 * server itself failed (ServerStartError.serverFailed): another start would fail the same way. Any other failure is
 * forgotten, and the next scenario starts again.
 */
export function shareServer(start: () => Promise<Server>): {
  readonly get: () => Promise<Server>;
  readonly started: () => Promise<Server | undefined>;
} {
  let pending: Promise<Server> | undefined;
  return {
    get() {
      pending ??= start().catch((error: unknown) => {
        if (!(error instanceof ServerStartError && error.serverFailed)) pending = undefined;
        throw error;
      });
      return pending;
    },
    async started() {
      return pending?.catch(() => undefined);
    },
  };
}

/**
 * Stops the server and removes its directory once no server runs in it, by the rule of the watchdog itself
 * (./pg-watchdog.mjs dispose). A server that does not stop keeps its directory, and this throws naming it.
 */
export function stopServerSync(server: Server): void {
  const args = [WATCHDOG, 'dispose', dirname(server.bin('pg_ctl')), join(server.dir, 'data'), server.dir];
  try {
    execFileSync(process.execPath, args, { env: PG_ENV, stdio: ['ignore', 'ignore', 'inherit'] });
  } catch (error) {
    const status = (error as { status?: number | null }).status;
    throw new Error(
      `@postgres: the server of ${server.dir} did not stop (dispose exit ${status}): its directory is kept`,
    );
  }
}

/**
 * Stops the servers whose watchdog ended during their start (WATCHDOG_ENDED), by the same rule (./postgres.ts,
 * AfterAll). Bound: a server whose pg_ctl is still starting when this runs, without its postmaster.pid yet, is not
 * seen, and its directory is removed under it; pg_ctl gives up within START_WITHIN_S (./pg-watchdog.mjs).
 */
export function disposeAbandoned(): void {
  const kept: string[] = [];
  for (const { dir, binDir } of abandoned.splice(0)) {
    try {
      stopServerSync({ dir, socketDir: dir, user: '', bin: (name) => join(binDir, name) });
    } catch {
      kept.push(dir);
    }
  }
  if (kept.length > 0) {
    throw new Error(
      `@postgres: servers left by a watchdog that ended did not stop; directories kept: ${kept.join(', ')}`,
    );
  }
}
