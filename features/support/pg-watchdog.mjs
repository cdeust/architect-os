// Watchdog of a disposable PostgreSQL server (features/support/pg-server.ts). Usage:
//   node pg-watchdog.mjs launch <pg_ctl> <data dir> <temp dir>   starts the watch below, then ends
//   node pg-watchdog.mjs watch  <pg_ctl> <data dir> <temp dir>
// The server's lifetime is bound to the process that started it: Stryker kills its test-runner workers, so the
// AfterAll hook never runs, and each orphan server keeps one SysV shared memory segment (macOS: kern.sysv.shmmni=32).
//
// How the watch knows its owner is gone: it holds a connection to a Unix socket the owner listens on, in the
// directory of the server, and nothing is ever written on it. The kernel closes the owner's end when the owner ends,
// however it ends, and the watch sees its connection close. No process identifier is polled: a recycled identifier,
// or one the watch may not signal, cannot hide a death.
//
// Why the watch survives the kill of its owner: Stryker kills a worker with every process that descends from it,
// found by parent (node_modules/tree-kill/index.js: `pgrep -P` on macOS, `ps --ppid` on Linux), and a replay run is
// killed with its process group. The watch is neither: `launch` starts it detached (a group of its own) and ends, so
// the watch has lost its parent before the owner goes on, and no walk from the owner finds it. Until 1 December 2026
// the owner started the watch itself: the kill of a worker took the watch with it and left the server (9 servers
// found on one machine).
// Plain JavaScript on purpose: it is spawned with `node`, with nothing to compile or load.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { basename, isAbsolute, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

// After the owner is gone: how long a server it was still starting is given to show its postmaster.pid, how long a
// server is given to stop, and how often both are looked at.
const START_GRACE_MS = 5_000;
const STOP_WITHIN_MS = 60_000;
const EVERY_MS = 250;
// The socket of the owner, in the directory of the server (features/support/pg-server.ts, OWNER_SOCKET).
const OWNER_SOCKET = 'owner.sock';

const [mode, pgCtl, data, dir] = process.argv.slice(2);
// Never remove a directory that is not a disposable server directory: an absolute, normalised path whose last
// segment is one of mkdtemp's `aos-pg-`, and the data directory directly under it.
const disposable =
  Boolean(pgCtl && data && dir) &&
  isAbsolute(dir) &&
  normalize(dir) === dir &&
  basename(dir).startsWith('aos-pg-') &&
  data === join(dir, 'data');
if (!disposable) process.exit(2);

if (mode === 'launch') {
  // child_process.spawn options detached and stdio, subprocess.unref(): node_modules/@types/node/child_process.d.ts.
  spawn(process.execPath, [fileURLToPath(import.meta.url), 'watch', pgCtl, data, dir], {
    detached: true,
    stdio: 'ignore',
  }).unref();
} else if (mode === 'watch') {
  // net.connect(path), 'close' (emitted after an error too): node_modules/@types/node/net.d.ts. An owner already
  // gone refuses the connection: the same close.
  const owner = connect(join(dir, OWNER_SOCKET));
  owner.on('error', () => {});
  owner.once('close', ownerGone);
} else {
  process.exit(2);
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

function ownerGone() {
  const gone = Date.now();
  let seen = null;
  const look = () => {
    seen = serverPid() ?? seen;
    if (seen !== null && alive(seen)) {
      try {
        execFileSync(pgCtl, ['-D', data, '-m', 'immediate', '-w', 'stop'], {
          env: { ...process.env, LC_ALL: 'C' },
          stdio: 'ignore',
        });
      } catch {
        // not stopped yet, or stopped by another hand: the next look tells
      }
    }
    const running = seen !== null && alive(seen);
    const elapsed = Date.now() - gone;
    // A server that does not stop keeps its directory: removing it would leave a server nobody can find.
    if (running) return elapsed > STOP_WITHIN_MS ? process.exit(1) : setTimeout(look, EVERY_MS);
    // No server seen: one the owner was starting when it died may still write its postmaster.pid.
    if (seen === null && existsSync(dir) && elapsed < START_GRACE_MS) return setTimeout(look, EVERY_MS);
    rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  };
  look();
}
