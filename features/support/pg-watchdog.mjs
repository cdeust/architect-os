// Watchdog of a disposable PostgreSQL server (features/support/pg-server.ts). Usage:
//   node pg-watchdog.mjs launch  <bin dir> <data dir> <temp dir>   starts the watch below, then ends
//   node pg-watchdog.mjs watch   <bin dir> <data dir> <temp dir>   connects to its owner, starts the server, reports
//   node pg-watchdog.mjs dispose <bin dir> <data dir> <temp dir>   stops the server, removes the directory once it is gone
// Exit codes: 0 the directory is removed (or the launcher started the watch), 1 a server still runs in it and the
// directory is kept, 2 refused (not a disposable server directory, or an unknown mode).
//
// The server's lifetime is bound to the process that asked for it: Stryker kills its test-runner workers, so the
// AfterAll hook never runs, and each orphan server keeps one SysV shared memory segment (macOS: kern.sysv.shmmni=32).
//
// The watch owns the whole life of the server. It runs initdb and `pg_ctl start -w` itself and reports the outcome to
// its owner, one line of JSON on the connection below: {"ready":true}, or {"failed":<code>,"message":<what failed>}.
// So no initdb, pg_ctl or postmaster ever descends from the test process. Stryker kills a worker with every process
// that descends from it, found by parent (node_modules/tree-kill/index.js: `pgrep -P` on macOS, `ps --ppid` on Linux),
// and a replay run is killed with its process group. While `pg_ctl start -w` runs, the postmaster is the child of
// pg_ctl: until 1 December 2026 pg_ctl was the test process's child, the kill took the starting postmaster with it, and
// its SysV segment stayed behind with nothing left to reclaim it (review of fix/pg-watchdog-tree-kill, N2).
//
// How the watch knows its owner is gone: it holds a connection to a Unix socket the owner listens on, in the
// directory of the server, and the owner writes nothing on it. The kernel closes the owner's end when the owner ends,
// however it ends, and the watch sees its connection close. No process identifier is polled. A close during the start
// does not interrupt it: the watch waits for initdb or pg_ctl to give their own result, never starts the server once
// the owner is gone, and then disposes of what the start left.
//
// Why the watch survives the kill of its owner: `launch` starts it detached (a session and a group of its own) and
// ends, so the watch has lost its parent before the owner goes on, and no walk from the owner finds it; initdb and
// pg_ctl are its children, in its group.
//
// What supervises the watch: nothing. A watch killed by a hand of its own (SIGKILL by a person or a cleanup tool)
// leaves its server running and its directory in place (docs/testing.md, `@postgres`).
//
// Plain JavaScript on purpose: it is spawned with `node`, with nothing to compile or load.
import { execFile, spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { userInfo } from 'node:os';
import { basename, isAbsolute, join, normalize } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// How long pg_ctl waits for the server to accept connections (pg_ctl -t, its default made explicit), how long a server
// is given to stop, and how often a stop is tried again.
const START_WITHIN_S = 60;
const STOP_WITHIN_MS = 60_000;
const EVERY_MS = 250;
// The socket of the owner, in the directory of the server (features/support/pg-server.ts, OWNER_SOCKET).
const OWNER_SOCKET = 'owner.sock';
// The most of a failed command's output that a report carries.
const REPORT_TAIL = 2_000;
// macOS: without a locale, postmaster becomes multithreaded at startup and `pg_ctl start` fails ("set LC_ALL").
const ENV = { ...process.env, LC_ALL: 'C' };
const run = promisify(execFile);

const [mode, bin, data, dir] = process.argv.slice(2);
// Never act on a directory that is not a disposable server directory: an absolute, normalised path whose last
// segment is one of mkdtemp's `aos-pg-`, the data directory directly under it, binaries named by an absolute path.
const disposable =
  Boolean(bin && data && dir) &&
  isAbsolute(bin) &&
  isAbsolute(dir) &&
  normalize(dir) === dir &&
  basename(dir).startsWith('aos-pg-') &&
  data === join(dir, 'data');
if (!disposable) process.exit(2);
const pgCtl = join(bin, 'pg_ctl');

if (mode === 'launch') {
  // child_process.spawn options detached and stdio, subprocess.unref(): node_modules/@types/node/child_process.d.ts.
  spawn(process.execPath, [fileURLToPath(import.meta.url), 'watch', bin, data, dir], {
    detached: true,
    stdio: 'ignore',
  }).unref();
} else if (mode === 'watch') {
  watch();
} else if (mode === 'dispose') {
  process.exit(await dispose());
} else {
  process.exit(2);
}

function watch() {
  let ownerGone = false;
  let starting = Promise.resolve();
  // net.connect(path), 'connect', 'close' (emitted after an error too): node_modules/@types/node/net.d.ts. An owner
  // already gone refuses the connection: a close before any start, and nothing to start.
  const owner = connect(join(dir, OWNER_SOCKET));
  owner.on('error', () => {});
  owner.once('connect', () => {
    starting = start(() => ownerGone).then((report) => {
      if (report !== null && !ownerGone) owner.write(`${JSON.stringify(report)}\n`);
    });
  });
  owner.once('close', async () => {
    ownerGone = true;
    await starting;
    process.exit(await dispose());
  });
}

/** initdb, then `pg_ctl start -w`, each awaited to its own end; null when the owner left before the server started. */
async function start(gone) {
  try {
    await run(
      join(bin, 'initdb'),
      ['-D', data, '-U', userInfo().username, '--auth=trust', '-E', 'UTF8', '--no-locale'],
      { env: ENV },
    );
  } catch (error) {
    return { failed: 'INITDB_FAILED', message: tail(error) };
  }
  if (gone()) return null;
  const log = join(dir, 'postgres.log');
  try {
    // Local connections only, trusted: no TCP socket is ever opened (listen_addresses='').
    await run(
      pgCtl,
      [
        '-D',
        data,
        '-w',
        '-t',
        String(START_WITHIN_S),
        '-l',
        log,
        '-o',
        `-c listen_addresses='' -c unix_socket_directories='${dir}' -c fsync=off`,
        'start',
      ],
      { env: ENV },
    );
  } catch (error) {
    return { failed: 'PG_CTL_START_FAILED', message: `${tail(error)}\n${logTail(log)}`.trim() };
  }
  return { ready: true };
}

/**
 * Stops the server of the directory until its process has ended, and removes the directory only then. A server that
 * does not stop within STOP_WITHIN_MS keeps its directory: removing it would leave a server nobody can find. Called
 * once no start is running: a directory without postmaster.pid then holds no server.
 */
async function dispose() {
  const since = Date.now();
  let seen = null;
  for (;;) {
    seen = serverPid() ?? seen;
    if (seen === null || !alive(seen)) return remove();
    try {
      await run(pgCtl, ['-D', data, '-m', 'immediate', '-w', 'stop'], { env: ENV });
    } catch {
      // not stopped, or stopped by another hand: the next look tells
    }
    if (!alive(seen)) return remove();
    if (Date.now() - since > STOP_WITHIN_MS) return 1;
    await sleep(EVERY_MS);
  }
}

function remove() {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    return 0;
  } catch {
    return 1;
  }
}

/** The pid on the first line of postmaster.pid (PostgreSQL documentation, "The Database Cluster"), or null. */
function serverPid() {
  try {
    const pid = Number(readFileSync(join(data, 'postmaster.pid'), 'utf8').split('\n')[0]);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/** The end of what a failed command wrote (execFile's error carries stderr): node_modules/@types/node/child_process.d.ts. */
function tail(error) {
  const text = String(error?.stderr || error?.message || error).trim();
  return text.slice(-REPORT_TAIL);
}

function logTail(log) {
  try {
    return readFileSync(log, 'utf8').trim().slice(-REPORT_TAIL);
  } catch {
    return '';
  }
}
