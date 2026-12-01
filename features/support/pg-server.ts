import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type Socket } from 'node:net';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const BINARIES = ['initdb', 'pg_ctl', 'createdb'] as const;
const WATCHDOG = fileURLToPath(new URL('./pg-watchdog.mjs', import.meta.url));
// The socket of the owner in the directory of a server (./pg-watchdog.mjs, OWNER_SOCKET), and how long its watchdog
// is given to connect to it.
const OWNER_SOCKET = 'owner.sock';
const WATCHDOG_WITHIN_MS = 30_000;
// The connections of the watchdogs of this process: a reference, so that none is collected and closed before it ends.
const held: Socket[] = [];

export interface Server {
  readonly dir: string;
  readonly socketDir: string;
  readonly bin: (name: string) => string;
  readonly user: string;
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
 * Starts a disposable server and binds its lifetime to this process: a watchdog stops the server and removes its
 * directory once this process is gone, whether it ended, was killed, or was killed with every process that descends
 * from it and with its group (./pg-watchdog.mjs). The watchdog is started before the server and has left the
 * descendants of this process when its launcher returns. It learns of the death from a connection this process holds
 * open, not from a process identifier. Not covered: a server that refuses to stop keeps its directory.
 */
export async function startServer(): Promise<Server> {
  const binDir = binaryDirectory();
  const bin = (name: string) => join(binDir, name);
  for (const name of BINARIES) {
    if (!existsSync(bin(name))) throw new Error(`@postgres: ${bin(name)} not found (PG_BIN=${binDir})`);
  }
  const dir = mkdtempSync(join(tmpdir(), 'aos-pg-'));
  const data = join(dir, 'data');
  const user = userInfo().username;
  const listener = createServer();
  try {
    // The watchdog first: it connects to this socket, and the connection, on which nothing is written, is what it
    // watches. net.createServer, server.listen(path), socket.unref(): node_modules/@types/node/net.d.ts.
    listener.listen(join(dir, OWNER_SOCKET));
    await once(listener, 'listening');
    const launcher = spawn(process.execPath, [WATCHDOG, 'launch', bin('pg_ctl'), data, dir], {
      stdio: 'ignore',
      env: PG_ENV,
    });
    const [code] = (await once(launcher, 'exit')) as [number | null];
    if (code !== 0) throw new Error(`@postgres: the watchdog of ${dir} did not start (exit ${code})`);
    const [watched] = (await once(listener, 'connection', {
      signal: AbortSignal.timeout(WATCHDOG_WITHIN_MS),
    })) as [Socket];
    watched.on('error', () => {});
    // Held for the life of this process, and keeping nothing alive: only the end of the process closes it.
    held.push(watched.unref());
    listener.close();
    // Local connections only, trusted: no TCP socket is ever opened (listen_addresses='').
    await run(bin('initdb'), ['-D', data, '-U', user, '--auth=trust', '-E', 'UTF8', '--no-locale'], {
      env: PG_ENV,
    });
    await run(
      bin('pg_ctl'),
      [
        '-D',
        data,
        '-w',
        '-l',
        join(dir, 'postgres.log'),
        '-o',
        `-c listen_addresses='' -c unix_socket_directories='${dir}' -c fsync=off`,
        'start',
      ],
      { env: PG_ENV },
    );
  } catch (error) {
    listener.close();
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  return { dir, socketDir: dir, bin, user };
}

export function stopServerSync(server: Server): void {
  try {
    execFileSync(server.bin('pg_ctl'), ['-D', join(server.dir, 'data'), '-m', 'immediate', '-w', 'stop'], {
      env: PG_ENV,
    });
  } catch {
    // already stopped
  }
  rmSync(server.dir, { recursive: true, force: true });
}
