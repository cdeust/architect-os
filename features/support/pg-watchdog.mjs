// Watchdog of a disposable PostgreSQL server (features/support/pg-server.ts). Usage:
//   node pg-watchdog.mjs launch <owner pid> <pg_ctl> <data dir> <temp dir>   starts the watch below, then ends
//   node pg-watchdog.mjs watch  <owner pid> <pg_ctl> <data dir> <temp dir>
// The server's lifetime is bound to the process that started it: Stryker kills its test-runner workers, so the
// AfterAll hook never runs, and each orphan server keeps one SysV shared memory segment (macOS: kern.sysv.shmmni=32).
// Stryker kills a worker with every process that descends from it, found by parent (node_modules/tree-kill/index.js:
// `pgrep -P` on macOS, `ps --ppid` on Linux), and a replay run is killed with its process group. The watch is
// therefore neither: `launch` starts it detached (a group of its own) and ends, so the watch has lost its parent
// before the owner goes on, and no walk from the owner finds it. Until 1 December 2026 the owner started the watch
// itself: the kill of a worker took the watch with it and left the server (9 servers found on one machine).
// Plain JavaScript on purpose: it is spawned with `node`, with nothing to compile or load.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [mode, ownerArg, pgCtl, data, dir] = process.argv.slice(2);
const owner = Number(ownerArg);
// Never remove a directory that is not a disposable server directory.
if (!Number.isInteger(owner) || !pgCtl || !data || !dir || !dir.includes('aos-pg-')) process.exit(2);

if (mode === 'launch') {
  // child_process.spawn options detached and stdio, subprocess.unref(): node_modules/@types/node/child_process.d.ts.
  spawn(process.execPath, [fileURLToPath(import.meta.url), 'watch', ownerArg, pgCtl, data, dir], {
    detached: true,
    stdio: 'ignore',
  }).unref();
} else if (mode === 'watch') {
  watch();
} else {
  process.exit(2);
}

function alive() {
  try {
    process.kill(owner, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return error.code === 'EPERM';
  }
}

/** true: a server was running and is stopped. false: none was running in `data`, or not yet. */
function stop() {
  try {
    execFileSync(pgCtl, ['-D', data, '-m', 'immediate', '-w', 'stop'], {
      env: { ...process.env, LC_ALL: 'C' },
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}

function remove() {
  rmSync(dir, { recursive: true, force: true });
  process.exit(0);
}

function watch() {
  const timer = setInterval(() => {
    // The owner stopped the server and removed the directory itself (AfterAll, or a start that failed).
    if (!existsSync(dir)) process.exit(0);
    if (alive()) return;
    clearInterval(timer);
    if (stop()) remove();
    // No server yet: the owner may have died while `pg_ctl start` was bringing one up. One more stop after the time
    // of a start, so that a server that came up meanwhile does not keep a directory that is gone.
    else
      setTimeout(() => {
        stop();
        remove();
      }, 2000);
  }, 1000);
}
