import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const BINARIES = ['initdb', 'pg_ctl', 'createdb'] as const;
const WATCHDOG = fileURLToPath(new URL('./pg-watchdog.mjs', import.meta.url));

export interface Server {
  readonly dir: string;
  readonly socketDir: string;
  readonly bin: (name: string) => string;
  readonly user: string;
  /** The command that stops it, whole. */
  readonly stop: Command;
}

type Command = readonly [program: string, ...args: string[]];

/**
 * PostgreSQL refuses to be started by the superuser (initdb(1), "cannot be run as root"; the test is the effective uid).
 * The superuser of Linux starts it under the number of nobody, in a user namespace that holds this one account: what the
 * server writes stays the superuser's, in the private directory of the run. source: unshare(1), user_namespaces(7).
 * The superuser of macOS does not come this far: `aos` refuses it.
 */
const AS_NOBODY: Command = ['/usr/bin/unshare', '--user', '--map-user=65534', '--map-group=65534'];
const asServerAccount = (command: Command): Command =>
  userInfo().uid === 0 ? [...AS_NOBODY, ...command] : command;

const start = async ([program, ...args]: Command): Promise<unknown> => run(program, args, { env: PG_ENV });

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
 * Starts a disposable server and binds its lifetime to `owner` (default: this process): a detached watchdog stops
 * the server and removes its directory as soon as `owner` is gone, however it died (SIGKILL included).
 */
export async function startServer(owner: number = process.pid): Promise<Server> {
  const binDir = binaryDirectory();
  const bin = (name: string) => join(binDir, name);
  for (const name of BINARIES) {
    if (!existsSync(bin(name))) throw new Error(`@postgres: ${bin(name)} not found (PG_BIN=${binDir})`);
  }
  const dir = mkdtempSync(join(tmpdir(), 'aos-pg-'));
  const data = join(dir, 'data');
  const user = userInfo().username;
  const stop = asServerAccount([bin('pg_ctl'), '-D', data, '-m', 'immediate', '-w', 'stop']);
  try {
    // Local connections only, trusted: no TCP socket is ever opened (listen_addresses='').
    await start(
      asServerAccount([bin('initdb'), '-D', data, '-U', user, '--auth=trust', '-E', 'UTF8', '--no-locale']),
    );
    const options = `-c listen_addresses='' -c unix_socket_directories='${dir}' -c fsync=off`;
    const log = join(dir, 'postgres.log');
    await start(asServerAccount([bin('pg_ctl'), '-D', data, '-w', '-l', log, '-o', options, 'start']));
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  spawn(process.execPath, [WATCHDOG, String(owner), dir, ...stop], {
    detached: true,
    stdio: 'ignore',
    env: PG_ENV,
  }).unref();
  return { dir, socketDir: dir, bin, user, stop };
}

export function stopServerSync(server: Server): void {
  try {
    const [program, ...args] = server.stop;
    execFileSync(program, args, { env: PG_ENV });
  } catch {
    // already stopped
  }
  rmSync(server.dir, { recursive: true, force: true });
}
