// Watchdog of a disposable PostgreSQL server (features/support/pg-server.ts). Usage:
//   node pg-watchdog.mjs launch  <bin dir>                    starts the watch below on its own fd 3, then ends
//   node pg-watchdog.mjs watch   <bin dir> <launcher pid>      makes the directory, starts the server, reports on fd 3
//   node pg-watchdog.mjs dispose <bin dir> <data dir> <temp dir>  stops the server, removes the directory once it is gone
// Exit codes: 0 the directory is removed (or the launcher started the watch), 1 a server still runs in it and the
// directory is kept, 2 refused (not a disposable server directory, or an unknown mode).
//
// The server's lifetime is bound to the process that asked for it: Stryker kills its test-runner workers, so the
// AfterAll hook never runs, and each orphan server keeps one SysV shared memory segment (macOS: kern.sysv.shmmni=32).
//
// The watch owns the whole life of the server, its directory included: it makes the directory, runs initdb and
// `pg_ctl start -w` itself, and reports to its owner, one line of JSON each on the channel below: {"dir":<path>}, then
// {"ready":true} or {"failed":<code>,"message":<what failed>}. So nothing of the server descends from the test process.
// Stryker kills a worker with every process that descends from it, found by parent (node_modules/tree-kill/index.js:
// `pgrep -P` on macOS, `ps --ppid` on Linux), and a replay run is killed with its process group. Until 1 December 2026
// the test process ran pg_ctl, the starting postmaster was its descendant, and the kill left its segment behind.
//
// The channel is a socket pair: the owner spawns the launcher with a pipe on fd 3, the launcher hands its end to the
// watch as the watch's fd 3, and ends (child_process stdio: node_modules/@types/node/child_process.d.ts). The owner
// holds the other end and writes nothing on it; the kernel closes it when the owner ends, however it ends, and the
// watch sees the close. Nothing is made on disk before the watch exists and has left the owner's descendants: it makes
// the directory only once its parent is no longer the launcher, so a kill before that leaves nothing, and nothing the
// watch starts is ever a descendant of the owner.
//
// Every command the watch runs (initdb, pg_ctl) runs in a process group of its own, under a bound: past it the group
// gets SIGTERM, so that a backend releases its segment, then SIGKILL after KILL_GRACE_MS. A close of the owner during
// the start does not interrupt it: the watch waits for the command's own result, or for its bound, never starts the
// server once the owner is gone, and then disposes of what the start left.
//
// What supervises the watch: nothing. A watch killed by a hand of its own (SIGKILL by a person or a cleanup tool)
// leaves its server and directory to the AfterAll of its owner (pg-server.ts, stopServerSync and disposeAbandoned), and
// to nobody if the owner dies too (docs/testing.md, `@postgres`).
//
// Plain JavaScript on purpose: it is spawned with `node`, with nothing to compile or load.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { Socket } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { basename, isAbsolute, join, normalize, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

// The bounds of a start, whose sum (DETACH_WITHIN_MS + INITDB_WITHIN_MS + START_WITHIN_S + START_BACKSTOP_MS) is the
// 115 s the owner waits (pg-server.ts, READY_WITHIN_MS): how long the watch waits to leave the launcher, how long
// initdb is given (AOS_PG_INITDB_WITHIN_MS may set it), how long pg_ctl waits for the server to accept connections
// (pg_ctl -t), and the bound past pg_ctl's own after which its group is signalled.
const DETACH_WITHIN_MS = 5_000;
const INITDB_WITHIN_MS = 40_000;
const START_WITHIN_S = 60;
const START_BACKSTOP_MS = 10_000;
// How long a server is given to stop, how often a stop is tried again, and the grace between SIGTERM and SIGKILL.
const STOP_WITHIN_MS = 60_000;
const EVERY_MS = 250;
const KILL_GRACE_MS = 2_000;
// The most of a failed command's output that a report carries.
const REPORT_TAIL = 2_000;
// macOS: without a locale, postmaster becomes multithreaded at startup and `pg_ctl start` fails ("set LC_ALL").
const ENV = { ...process.env, LC_ALL: 'C' };

const [mode, bin, ...rest] = process.argv.slice(2);
if (!bin || !isAbsolute(bin)) process.exit(2);
const pgCtl = join(bin, 'pg_ctl');

if (mode === 'launch') {
  spawn(process.execPath, [fileURLToPath(import.meta.url), 'watch', bin, String(process.pid)], {
    detached: true,
    stdio: ['ignore', 'ignore', 'ignore', 3],
  }).unref();
} else if (mode === 'watch') {
  watch(Number(rest[0]));
} else if (mode === 'dispose') {
  const [data, dir] = rest;
  // Never act on a directory that is not a disposable server directory: an absolute, normalised path whose last
  // segment is one of mkdtemp's `aos-pg-`, and the data directory directly under it.
  const disposable =
    Boolean(data && dir) &&
    isAbsolute(dir) &&
    normalize(dir) === dir &&
    basename(dir).startsWith('aos-pg-') &&
    data === join(dir, 'data');
  if (!disposable) process.exit(2);
  process.exit(await dispose(dir));
} else {
  process.exit(2);
}

function watch(launcher) {
  let ownerGone = false;
  let dir = null;
  // net.Socket({ fd }), 'close' after 'end': node_modules/@types/node/net.d.ts.
  const owner = new Socket({ fd: 3, readable: true, writable: true });
  const say = (value) => {
    if (!ownerGone) owner.write(`${JSON.stringify(value)}\n`);
  };
  const starting = (async () => {
    if (!(await detached(launcher, () => ownerGone)))
      return say({ failed: 'WATCHDOG_NOT_DETACHED', message: '' });
    if (ownerGone) return;
    dir = resolve(mkdtempSync(join(tmpdir(), 'aos-pg-')));
    say({ dir });
    const report = await start(dir, () => ownerGone);
    if (report !== null) say(report);
  })().catch((error) => say({ failed: 'WATCHDOG_FAILED', message: String(error?.message ?? error) }));
  owner.on('error', () => {});
  owner.resume();
  owner.once('close', async () => {
    ownerGone = true;
    await starting;
    process.exit(dir === null ? 0 : await dispose(dir));
  });
}

/** Whether this process has left its launcher (its parent is another), within DETACH_WITHIN_MS. */
async function detached(launcher, gone) {
  const since = Date.now();
  while (process.ppid === launcher) {
    if (gone() || Date.now() - since > DETACH_WITHIN_MS) return false;
    await sleep(10);
  }
  return true;
}

/** initdb, then `pg_ctl start -w`, each to its own end or its bound; null when the owner left before the start. */
async function start(dir, gone) {
  const data = join(dir, 'data');
  const initdbWithinMs = Number(process.env.AOS_PG_INITDB_WITHIN_MS) || INITDB_WITHIN_MS;
  // -N: no fsync of a cluster that is thrown away.
  const initdb = await runBounded(
    join(bin, 'initdb'),
    ['-D', data, '-U', userInfo().username, '--auth=trust', '-E', 'UTF8', '--no-locale', '-N'],
    initdbWithinMs,
  );
  if (initdb.timedOut) {
    return {
      failed: 'INITDB_TIMED_OUT',
      message: `initdb did not end within ${initdbWithinMs} ms: its group was signalled`,
    };
  }
  if (initdb.code !== 0) return { failed: 'INITDB_FAILED', message: initdb.stderr };
  if (gone()) return null;
  const log = join(dir, 'postgres.log');
  // Local connections only, trusted: no TCP socket is ever opened (listen_addresses='').
  const options = `-c listen_addresses='' -c unix_socket_directories='${dir}' -c fsync=off`;
  const started = await runBounded(
    pgCtl,
    ['-D', data, '-w', '-t', String(START_WITHIN_S), '-l', log, '-o', options, 'start'],
    START_WITHIN_S * 1_000 + START_BACKSTOP_MS,
  );
  // pg_ctl's own bound (-t) and ours are both a time, not a failure of the server: a next start may hold.
  if (started.timedOut || /did not start in time/.test(started.stderr)) {
    return { failed: 'PG_CTL_TIMED_OUT', message: `${started.stderr}\n${logTail(log)}`.trim() };
  }
  if (started.code !== 0)
    return { failed: 'PG_CTL_START_FAILED', message: `${started.stderr}\n${logTail(log)}`.trim() };
  return { ready: true };
}

/**
 * Runs a command in a process group of its own (spawn detached: setsid) to its end, or past `withinMs` signals the
 * whole group, SIGTERM then SIGKILL after KILL_GRACE_MS, and resolves only once both were sent.
 */
function runBounded(file, args, withinMs) {
  return new Promise((done) => {
    const child = spawn(file, args, { env: ENV, detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    let timedOut = false;
    let closed = false;
    let killed = false;
    let code = null;
    const finish = () => {
      if (closed && (!timedOut || killed)) done({ code, stderr: stderr.trim(), timedOut });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      signalGroup(child.pid, 'SIGTERM');
      setTimeout(() => {
        signalGroup(child.pid, 'SIGKILL');
        killed = true;
        finish();
      }, KILL_GRACE_MS);
    }, withinMs);
    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-REPORT_TAIL);
    });
    child.once('error', (error) => {
      stderr = String(error.message);
    });
    child.once('close', (exit) => {
      clearTimeout(timer);
      code = exit;
      closed = true;
      finish();
    });
  });
}

function signalGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
  } catch {
    // the group is gone
  }
}

/**
 * Stops the server of the directory until its process has ended, and removes the directory only then. A server that
 * does not stop within STOP_WITHIN_MS keeps its directory: removing it would leave a server nobody can find. Called
 * once no start of the watch is running: a directory without postmaster.pid then holds no server.
 */
async function dispose(dir) {
  const data = join(dir, 'data');
  const since = Date.now();
  let seen = null;
  for (;;) {
    seen = serverPid(data) ?? seen;
    if (seen === null || !alive(seen)) return remove(dir);
    await runBounded(pgCtl, ['-D', data, '-m', 'immediate', '-w', 'stop'], STOP_WITHIN_MS);
    if (!alive(seen)) return remove(dir);
    if (Date.now() - since > STOP_WITHIN_MS) return 1;
    await sleep(EVERY_MS);
  }
}

function remove(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    return 0;
  } catch {
    return 1;
  }
}

/** The pid on the first line of postmaster.pid (PostgreSQL documentation, "The Database Cluster"), or null. */
function serverPid(data) {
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

function logTail(log) {
  try {
    return readFileSync(log, 'utf8').trim().slice(-REPORT_TAIL);
  } catch {
    return '';
  }
}
