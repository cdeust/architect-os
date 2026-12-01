import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type Socket } from 'node:net';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BINARIES = ['initdb', 'pg_ctl', 'createdb'] as const;
const WATCHDOG = fileURLToPath(new URL('./pg-watchdog.mjs', import.meta.url));
// The socket of the owner in the directory of a server (./pg-watchdog.mjs, OWNER_SOCKET).
const OWNER_SOCKET = 'owner.sock';
// How long the watchdog is given to connect, and to report its start: more than initdb and pg_ctl's own bound
// (./pg-watchdog.mjs, START_WITHIN_S), less than the 120 s of the hook that asks for a server (./postgres.ts).
const CONNECT_WITHIN_MS = 30_000;
const READY_WITHIN_MS = 100_000;
// The connections of the watchdogs of this process: a reference, so that none is collected and closed before it ends.
const held: Socket[] = [];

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
  readonly connectWithinMs?: number;
  readonly readyWithinMs?: number;
}

/**
 * Why a start failed. INITDB_FAILED and PG_CTL_START_FAILED are the server's own failures, reported by the watchdog:
 * the next start would fail the same way. The others are failures of the watch around it, and a next start may hold.
 */
export type StartFailure =
  | 'WATCHDOG_LAUNCH_FAILED'
  | 'WATCHDOG_NOT_CONNECTED'
  | 'WATCHDOG_ENDED'
  | 'WATCHDOG_REPORT_INVALID'
  | 'NOT_READY_IN_TIME'
  | 'INITDB_FAILED'
  | 'PG_CTL_START_FAILED';

const SERVER_FAILURES: ReadonlySet<StartFailure> = new Set(['INITDB_FAILED', 'PG_CTL_START_FAILED']);

export class ServerStartError extends Error {
  constructor(
    readonly code: StartFailure,
    readonly dir: string,
    detail: string,
  ) {
    super(
      `@postgres ${code}: ${detail}. Directory ${dir}: the watchdog removes it once no server runs in it, else keeps it.`,
    );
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
 * whole life of the server: it runs initdb and pg_ctl itself, so nothing of the server descends from this process,
 * reports the outcome over a connection this process holds, and, once this process is gone, however it ended, stops
 * the server and removes its directory when no server runs in it any more. After the launcher is spawned this
 * process never removes the directory itself: a failure names it.
 */
export async function startServer(options: StartOptions = {}): Promise<Server> {
  const binDir = options.binDir ?? binaryDirectory();
  const bin = (name: string) => join(binDir, name);
  for (const name of BINARIES) {
    if (!existsSync(bin(name))) throw new Error(`@postgres: ${bin(name)} not found (PG_BIN=${binDir})`);
  }
  const dir = mkdtempSync(join(tmpdir(), 'aos-pg-'));
  const data = join(dir, 'data');
  // net.createServer, server.listen(path), events.once with a signal: node_modules/@types/node/net.d.ts, events.d.ts.
  const listener = createServer();
  try {
    listener.listen(join(dir, OWNER_SOCKET));
    await once(listener, 'listening');
  } catch (error) {
    // Nothing was spawned: the directory is this process's alone.
    listener.close();
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  // The wait for the watchdog's connection is armed before the watchdog exists, with no await in between: a
  // connection accepted while this process is busy is never emitted without a listener (review, N1).
  const connectWithinMs = options.connectWithinMs ?? CONNECT_WITHIN_MS;
  const connected = once(listener, 'connection', { signal: AbortSignal.timeout(connectWithinMs) });
  connected.catch(() => {});
  const launcher = spawn(process.execPath, [options.watchdog ?? WATCHDOG, 'launch', binDir, data, dir], {
    stdio: 'ignore',
    env: PG_ENV,
  });
  try {
    const [code] = (await once(launcher, 'exit')) as [number | null];
    if (code !== 0) {
      throw new ServerStartError(
        'WATCHDOG_LAUNCH_FAILED',
        dir,
        `the launcher of the watchdog ended with ${code}`,
      );
    }
    const watched = await connected.then(
      ([socket]) => socket as Socket,
      () => {
        throw new ServerStartError(
          'WATCHDOG_NOT_CONNECTED',
          dir,
          `the watchdog did not connect within ${connectWithinMs} ms`,
        );
      },
    );
    watched.on('error', () => {});
    held.push(watched);
    try {
      await report(watched, dir, options.readyWithinMs ?? READY_WITHIN_MS);
    } catch (error) {
      // The close tells the watchdog to dispose of what its start left.
      watched.destroy();
      throw error;
    }
    // Held for the life of this process, and keeping nothing alive: only the end of the process closes it.
    watched.unref();
  } finally {
    listener.close();
  }
  return { dir, socketDir: dir, bin, user: userInfo().username };
}

/** The first line the watchdog writes: {"ready":true}, or {"failed":<code>,"message":<what failed>}. */
function report(socket: Socket, dir: string, withinMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let text = '';
    const end = (error?: ServerStartError) => {
      clearTimeout(timer);
      socket.off('data', onData).off('close', onClose);
      if (error === undefined) resolve();
      else reject(error);
    };
    const timer = setTimeout(
      () =>
        end(
          new ServerStartError('NOT_READY_IN_TIME', dir, `the watchdog did not report within ${withinMs} ms`),
        ),
      withinMs,
    );
    const onClose = () =>
      end(
        new ServerStartError('WATCHDOG_ENDED', dir, 'the watchdog closed its connection before it reported'),
      );
    const onData = (chunk: string) => {
      text += chunk;
      const newline = text.indexOf('\n');
      if (newline < 0) return;
      end(outcome(text.slice(0, newline), dir));
    };
    socket.setEncoding('utf8').on('data', onData).once('close', onClose);
  });
}

function outcome(line: string, dir: string): ServerStartError | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    parsed = undefined;
  }
  const value = (parsed ?? {}) as { ready?: unknown; failed?: unknown; message?: unknown };
  if (value.ready === true) return undefined;
  if (value.failed === 'INITDB_FAILED' || value.failed === 'PG_CTL_START_FAILED') {
    return new ServerStartError(value.failed, dir, String(value.message ?? ''));
  }
  return new ServerStartError(
    'WATCHDOG_REPORT_INVALID',
    dir,
    `the watchdog reported ${JSON.stringify(line)}`,
  );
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
