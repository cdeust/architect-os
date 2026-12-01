import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer, stopServerSync, type Server } from '../support/pg-server.js';
import { Given, Then, When, stored } from './helpers.js';

const WITHIN_MS = 15_000;

/** postmaster.pid holds the server's pid on its first line (PostgreSQL documentation, "The Database Cluster"). */
const serverPid = (server: Server): number =>
  Number(readFileSync(join(server.dir, 'data', 'postmaster.pid'), 'utf8').split('\n')[0]);

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

Given('a PostgreSQL server started on behalf of a separate process', { timeout: 120_000 }, async function () {
  // A bare node process that imports nothing of cucumber and only waits: the owner whose death is simulated.
  const owner = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  assert.ok(owner.pid !== undefined, 'the owner process did not start');
  const server = await startServer(owner.pid);
  // Failsafe if an assertion fails before the watchdog has done its work.
  this.cleanups.push(() => {
    owner.kill('SIGKILL');
    stopServerSync(server);
  });
  this.state['owner'] = owner;
  this.state['server'] = server;
  this.state['serverPid'] = serverPid(server);
});

// A test process as Stryker runs one: it loads the support code itself and starts its own server, so whatever the
// support code spawns descends from it. It prints the server, then waits.
const TEST_PROCESS = [
  "import { register } from 'tsx/esm/api';",
  'register();',
  "const { startServer } = await import('./features/support/pg-server.ts');",
  'const server = await startServer();',
  "process.stdout.write(JSON.stringify({ dir: server.dir, pgCtl: server.bin('pg_ctl') }) + '\\n');",
  'setInterval(() => {}, 1000);',
].join('\n');

Given('a test process that started its own PostgreSQL server', { timeout: 120_000 }, async function () {
  // detached: the leader of its own group, as a replay run is (tools/test-gate/src/infrastructure/replay.ts).
  const owner = spawn(process.execPath, ['--input-type=module', '--eval', TEST_PROCESS], {
    detached: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  assert.ok(owner.pid !== undefined, 'the test process did not start');
  this.cleanups.push(() => void owner.kill('SIGKILL'));
  const [line] = (await once(createInterface(owner.stdout as NodeJS.ReadableStream), 'line')) as [string];
  const { dir, pgCtl } = JSON.parse(line) as { dir: string; pgCtl: string };
  const server: Server = { dir, socketDir: dir, user: '', bin: (name) => join(dirname(pgCtl), name) };
  // Failsafe if the server outlives the kill: the scenario fails, the machine keeps no server.
  this.cleanups.push(() => stopServerSync(server));
  this.state['owner'] = owner;
  this.state['server'] = server;
  this.state['serverPid'] = serverPid(server);
});

/** The processes that descend from `pid`, found by parent as tree-kill finds them (`pgrep -P`, exit 1: none). */
function descendants(pid: number): number[] {
  let children: number[];
  try {
    children = execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean)
      .map(Number);
  } catch {
    children = [];
  }
  return children.flatMap((child) => [child, ...descendants(child)]);
}

When(
  'the test process is killed with its descendants and its group, as Stryker kills a worker',
  async function () {
    const owner = stored<ChildProcess>(this, 'owner');
    const pid = owner.pid as number;
    const exited = once(owner, 'exit');
    // The list first, then the kills: node_modules/tree-kill/index.js (buildProcessTree, then killAll).
    for (const target of [...descendants(pid), pid]) {
      try {
        process.kill(target, 'SIGKILL');
      } catch {
        // gone since the list was made
      }
    }
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // no member of the group is left
    }
    await exited;
  },
);

Given('the server is running', function () {
  assert.equal(alive(stored<number>(this, 'serverPid')), true);
  assert.equal(existsSync(stored<Server>(this, 'server').dir), true);
});

When('the separate process is killed with SIGKILL', async function () {
  const owner = stored<ChildProcess>(this, 'owner');
  const exited = new Promise((resolve) => owner.once('exit', resolve));
  owner.kill('SIGKILL');
  await exited;
});

Then(
  'within 15 seconds the server process is gone and its directory is removed',
  { timeout: WITHIN_MS + 5_000 },
  async function () {
    const pid = stored<number>(this, 'serverPid');
    const dir = stored<Server>(this, 'server').dir;
    const deadline = Date.now() + WITHIN_MS;
    while ((alive(pid) || existsSync(dir)) && Date.now() < deadline) await sleep(250);
    assert.equal(alive(pid), false, `the server process ${pid} is still running`);
    assert.equal(existsSync(dir), false, `${dir} still exists`);
  },
);
