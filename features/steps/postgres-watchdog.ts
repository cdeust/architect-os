import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { stopServerSync, type Server } from '../support/pg-server.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, Then, When, stored } from './helpers.js';

const WITHIN_MS = 15_000;
// How long the slow pg_ctl of the kill during the start stays the parent of a postmaster that is ready.
const SLOW_START_HOLD_S = 3;

/** postmaster.pid: the server's pid on line 1, its shared memory key and id on line 7, its status on line 8. */
const pidFile = (dir: string): string[] => {
  try {
    return readFileSync(join(dir, 'data', 'postmaster.pid'), 'utf8').split('\n');
  } catch {
    return [];
  }
};
const serverPid = (server: Server): number => Number(pidFile(server.dir)[0]);

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/**
 * The shared memory ids that `ipcs -m` lists: the second field of a segment's line on both systems, `m <id> <key> ...`
 * on macOS, `<key> <shmid> <owner> ...` on Linux (util-linux). Only that field: an id equal to another column (bytes,
 * nattch, a pid) is not listed by it.
 */
export const segmentIds = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim().split(/\s+/)[1] ?? '')
    .filter((id) => /^\d+$/.test(id));

const segmentListed = (id: string): boolean =>
  segmentIds(execFileSync('ipcs', ['-m'], { encoding: 'utf8' })).includes(id);

/** The directory of the real PostgreSQL binaries, as the support code finds it (../support/pg-server.ts). */
function realBinaries(): string {
  const fromEnv = process.env['PG_BIN'];
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv;
  for (const dir of (process.env['PATH'] ?? '').split(delimiter)) {
    const candidate = join(dir, 'pg_ctl');
    if (dir !== '' && existsSync(candidate)) return dirname(realpathSync(candidate));
  }
  return assert.fail('a PostgreSQL 17 is needed: set PG_BIN or put pg_ctl on PATH');
}

/**
 * A private temporary directory for the scenario, short enough for a server's socket under it (sun_path: 104 bytes on
 * macOS), removed last: a cleanup that throws before it (a server that did not stop) keeps it.
 */
function scenarioRoot(world: ArchitectWorld): string {
  const root = mkdtempSync(join(tmpdir(), 'w-'));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  world.state['root'] = root;
  return root;
}

const serverDirectories = (root: string): string[] =>
  readdirSync(root)
    .filter((name) => name.startsWith('aos-pg-'))
    .map((name) => join(root, name));

function script(path: string, body: string): void {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
}

type Fake = 'stops' | 'refuses to stop' | 'initdb fails' | 'initdb hangs' | 'slow start';

/**
 * Fake initdb, pg_ctl and createdb, for the branches that need no PostgreSQL: the "server" is a `sleep` whose pid
 * pg_ctl start writes on the first line of postmaster.pid, as a postmaster does, and in a list outside every server
 * directory, from which the cleanup kills every one, whatever the scenario removed. Each fake writes the pid of its
 * parent, the watchdog, to `watch.pid`. A hung initdb is a `sleep` with a second `sleep` of its group behind it, both
 * in the list; a slow start waits 2 s, after `starting` is written, before its server.
 */
function fakeBinaries(world: ArchitectWorld, root: string, fake: Fake): string {
  const bin = join(root, 'bin');
  const servers = join(root, 'fake-servers');
  mkdirSync(bin);
  world.cleanups.push(() => {
    const pids = existsSync(servers)
      ? readFileSync(servers, 'utf8').split('\n').filter(Boolean).map(Number)
      : [];
    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // already gone
      }
    }
  });
  const watch = `echo $PPID > '${join(root, 'watch.pid')}'`;
  const initdb: Record<string, string> = {
    'initdb fails': "echo 'fake initdb: refused' >&2\nexit 1",
    'initdb hangs': [
      // Two more members of its group: one records the SIGTERM it gets, one ignores it and only SIGKILL ends it.
      `sh -c 'trap "echo term >> ${join(root, 'term')}; exit 0" TERM; while :; do sleep 1; done' </dev/null >/dev/null 2>&1 &`,
      `echo $! >> '${servers}'`,
      `sh -c 'trap "" TERM; while :; do sleep 1; done' </dev/null >/dev/null 2>&1 &`,
      `echo $! >> '${servers}'`,
      `echo $$ >> '${servers}'`,
      'exec sleep 300',
    ].join('\n'),
  };
  script(
    join(bin, 'initdb'),
    `${watch}\n${
      initdb[fake] ??
      'while [ $# -gt 0 ]; do case $1 in -D) D=$2; shift 2;; *) shift;; esac; done\nmkdir -p "$D"'
    }`,
  );
  const slow = fake === 'slow start' ? `touch '${join(root, 'starting')}'; sleep 2; ` : '';
  const stop =
    fake === 'refuses to stop'
      ? "echo 'fake pg_ctl: will not stop' >&2; exit 1"
      : 'kill "$(head -n 1 "$D/postmaster.pid")" 2>/dev/null; rm -f "$D/postmaster.pid"';
  script(
    join(bin, 'pg_ctl'),
    [
      watch,
      'for last; do :; done',
      'while [ $# -gt 0 ]; do case $1 in -D) D=$2; shift 2;; *) shift;; esac; done',
      'case $last in',
      `  start) ${slow}sleep 300 </dev/null >/dev/null 2>&1 & echo $! > "$D/postmaster.pid"; echo $! >> '${servers}' ;;`,
      `  stop) ${stop} ;;`,
      'esac',
    ].join('\n'),
  );
  script(join(bin, 'createdb'), 'exit 0');
  return bin;
}

/**
 * The real initdb and createdb, and a pg_ctl whose start, like the real one, starts the postmaster and returns once it
 * is ready, but stays its parent SLOW_START_HOLD_S seconds longer: a slow start, held open, during which the
 * postmaster has its shared memory segment and is a child of pg_ctl. Every other action is the real pg_ctl's.
 */
function slowStartBinaries(root: string): string {
  const real = realBinaries();
  const bin = join(root, 'bin');
  mkdirSync(bin);
  symlinkSync(join(real, 'initdb'), join(bin, 'initdb'));
  symlinkSync(join(real, 'createdb'), join(bin, 'createdb'));
  script(
    join(bin, 'pg_ctl'),
    [
      `REAL='${real}'`,
      'for last; do :; done',
      '[ "$last" = start ] || exec "$REAL/pg_ctl" "$@"',
      'while [ $# -gt 1 ]; do case $1 in -D) D=$2; shift 2;; -l) L=$2; shift 2;; -o) O=$2; shift 2;; *) shift;; esac; done',
      'echo $$ > "$D/../slow-pg-ctl.pid"',
      // As pg_ctl does it (sh -c "exec postgres -D ... <options>"): the options are words of a shell line.
      'eval "\\"\\$REAL/postgres\\" -D \\"\\$D\\" $O" </dev/null >>"$L" 2>&1 &',
      'n=0',
      'until [ "$(sed -n 8p "$D/postmaster.pid" 2>/dev/null | tr -d " ")" = ready ]; do',
      '  n=$((n + 1)); [ $n -gt 600 ] && exit 1; sleep 0.1',
      'done',
      `sleep ${SLOW_START_HOLD_S}`,
    ].join('\n'),
  );
  return bin;
}

// A test process as Stryker runs one: it loads the support code itself and starts its own server, so whatever the
// support code spawns descends from it. Its options come from its environment, an event loop held from 60 ms after
// the call if one is asked. It prints one line, the server or the failure, then waits; SIGTERM ends its run.
const TEST_PROCESS = [
  "import { register } from 'tsx/esm/api';",
  'register();',
  "const support = await import('./features/support/pg-server.ts');",
  // The end of a run: AfterAll's disposal of the servers a watchdog left (./postgres.ts), then the exit.
  "process.on('SIGTERM', () => { try { support.disposeAbandoned?.(); } finally { process.exit(0); } });",
  "const options = JSON.parse(process.env.AOS_PG_TEST_OPTIONS ?? '{}');",
  "const hold = Number(process.env.AOS_PG_TEST_HOLD_MS ?? '0');",
  "const say = (value) => process.stdout.write(JSON.stringify(value) + '\\n');",
  "if (process.env.AOS_PG_TEST_ANNOUNCE === '1') say({ asking: true });",
  'const starting = support.startServer(options);',
  'if (hold > 0) setTimeout(() => { const s = Date.now(); while (Date.now() - s < hold) {} }, 60);',
  'try {',
  '  const server = await starting;',
  "  say({ dir: server.dir, pgCtl: server.bin('pg_ctl') });",
  '} catch (error) {',
  '  say({ failed: { code: error?.code ?? null, dir: error?.dir ?? null, message: String(error?.message ?? error) } });',
  '}',
  'setInterval(() => {}, 1000);',
].join('\n');

interface Started {
  readonly dir?: string;
  readonly pgCtl?: string;
  readonly failed?: { readonly code: string | null; readonly dir: string | null; readonly message: string };
}

/** Starts a test process with its own TMPDIR and the given environment; resolves with the process, not its line. */
function spawnOwner(world: ArchitectWorld, root: string, env: NodeJS.ProcessEnv): ChildProcess {
  // detached: the leader of its own group, as a replay run is (tools/test-gate/src/infrastructure/replay.ts).
  const owner = spawn(process.execPath, ['--input-type=module', '--eval', TEST_PROCESS], {
    detached: true,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, TMPDIR: root, ...env },
  });
  assert.ok(owner.pid !== undefined, 'the test process did not start');
  world.cleanups.push(() => void owner.kill('SIGKILL'));
  world.state['owner'] = owner;
  return owner;
}

/** The first line the test process prints, or its end before any: a start that failed fails here, not at a timeout. */
async function firstLine(owner: ChildProcess): Promise<Started> {
  const lines = createInterface(owner.stdout as NodeJS.ReadableStream);
  const line = await Promise.race([
    once(lines, 'line').then(([text]) => text as string),
    once(owner, 'exit').then(([code]) =>
      assert.fail(`the test process ended before it printed (exit ${code})`),
    ),
  ]);
  return JSON.parse(line) as Started;
}

/** Records a started server; the failsafe stops it if it outlives the scenario, and the machine keeps none. */
function keepServer(world: ArchitectWorld, started: Started): Server {
  assert.equal(started.failed, undefined, `the server did not start: ${JSON.stringify(started.failed)}`);
  const { dir, pgCtl } = started as { dir: string; pgCtl: string };
  const server: Server = { dir, socketDir: dir, user: '', bin: (name) => join(dirname(pgCtl), name) };
  world.cleanups.push(() => stopServerSync(server));
  world.state['server'] = server;
  return server;
}

Given('a test process that started its own PostgreSQL server', { timeout: 120_000 }, async function () {
  const root = scenarioRoot(this);
  const server = keepServer(this, await firstLine(spawnOwner(this, root, {})));
  this.state['serverPid'] = serverPid(server);
});

Given(
  'a test process that started a fake server which refuses to stop',
  { timeout: 60_000 },
  async function () {
    const root = scenarioRoot(this);
    const bin = fakeBinaries(this, root, 'refuses to stop');
    const started = await firstLine(spawnOwner(this, root, { PG_BIN: bin }));
    assert.equal(
      started.failed,
      undefined,
      `the fake server did not start: ${JSON.stringify(started.failed)}`,
    );
    const dir = started.dir as string;
    this.state['server'] = {
      dir,
      socketDir: dir,
      user: '',
      bin: (name: string) => join(bin, name),
    } satisfies Server;
    this.state['serverPid'] = Number(pidFile(dir)[0]);
  },
);

const FAULTS: Record<string, { fake: Fake; options?: (root: string) => object; holdMs?: number }> = {
  'a launcher of the watchdog that fails': {
    fake: 'stops',
    options: (root) => ({ watchdog: fakeWatchdog(root, 'process.exit(3);') }),
  },
  'a watchdog that ends without a report': {
    fake: 'stops',
    options: (root) => ({ watchdog: fakeWatchdog(root, 'process.exit(0);') }),
  },
  'an initdb that fails': { fake: 'initdb fails' },
  'an initdb that hangs, bound to 1 second': {
    fake: 'initdb hangs',
    options: () => ({ initdbWithinMs: 1_000, readyWithinMs: 5_000 }),
  },
  'its event loop held for 1000 ms while the watchdog reports': { fake: 'stops', holdMs: 1_000 },
};

/** A launcher as ../support/pg-watchdog.mjs `launch` is, that stays alive 3 s after it started the real watch. */
function lingeringLauncher(root: string): string {
  const watchdog = fileURLToPath(new URL('../support/pg-watchdog.mjs', import.meta.url));
  return fakeWatchdog(
    root,
    [
      "import { spawn } from 'node:child_process';",
      `spawn(process.execPath, [${JSON.stringify(watchdog)}, 'watch', process.argv[3], String(process.pid)], {`,
      "  detached: true, stdio: ['ignore', 'ignore', 'ignore', 3],",
      '}).unref();',
      'setTimeout(() => process.exit(0), 3000);',
    ].join('\n'),
  );
}

function fakeWatchdog(root: string, body: string): string {
  const path = join(root, 'fake-watchdog.mjs');
  writeFileSync(path, `${body}\n`);
  return path;
}

Given('a test process that starts its server with {}', { timeout: 120_000 }, async function (fault: string) {
  const chosen = FAULTS[fault];
  assert.ok(chosen !== undefined, `unknown fault: ${fault}`);
  const root = scenarioRoot(this);
  const bin = fakeBinaries(this, root, chosen.fake);
  const owner = spawnOwner(this, root, {
    PG_BIN: bin,
    AOS_PG_TEST_OPTIONS: JSON.stringify(chosen.options?.(root) ?? {}),
    AOS_PG_TEST_HOLD_MS: String(chosen.holdMs ?? 0),
  });
  this.state['started'] = await firstLine(owner);
});

Then('the test process reports that its server started', function () {
  const started = stored<Started>(this, 'started');
  assert.equal(started.failed, undefined, `the server did not start: ${JSON.stringify(started.failed)}`);
  assert.equal(existsSync(started.dir as string), true);
});

Then('the test process reports the failure {word} naming its directory', function (code: string) {
  const started = stored<Started>(this, 'started');
  assert.ok(started.failed !== undefined, `the start did not fail: ${JSON.stringify(started)}`);
  assert.equal(started.failed.code, code, started.failed.message);
  const dir = started.failed.dir ?? '';
  assert.equal(dirname(dir), stored<string>(this, 'root'), `the failure names no server directory: ${dir}`);
  assert.ok(
    started.failed.message.includes(dir),
    `the message does not name ${dir}: ${started.failed.message}`,
  );
  this.state['failedDir'] = dir;
});

Then('the test process reports the failure {word} and made no directory', function (code: string) {
  const started = stored<Started>(this, 'started');
  assert.ok(started.failed !== undefined, `the start did not fail: ${JSON.stringify(started)}`);
  assert.equal(started.failed.code, code, started.failed.message);
  assert.equal(started.failed.dir, null, started.failed.message);
  assert.deepEqual(serverDirectories(stored<string>(this, 'root')), []);
});

const pidsIn = (path: string): number[] =>
  existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map(Number) : [];

Then(
  'within 5 seconds the hung initdb, the rest of its group, the watchdog and the directory are gone',
  { timeout: 10_000 },
  async function () {
    const root = stored<string>(this, 'root');
    const dir = stored<string>(this, 'failedDir');
    const hung = pidsIn(join(root, 'fake-servers'));
    const watch = pidsIn(join(root, 'watch.pid'));
    assert.equal(hung.length, 3, 'the fake initdb did not record its group');
    assert.equal(watch.length, 1, 'the fake initdb did not record its watchdog');
    const left = () => [...hung, ...watch].filter(alive);
    const deadline = Date.now() + 5_000;
    while ((left().length > 0 || existsSync(dir)) && Date.now() < deadline) await sleep(100);
    assert.deepEqual(left(), [], 'processes of the start are still running');
    assert.equal(existsSync(dir), false, `${dir} still exists`);
    assert.match(readFileSync(join(root, 'term'), 'utf8'), /term/, 'its group was not sent SIGTERM first');
  },
);

/** The processes whose command line names `text`, other than the one asking (`pgrep -f`, exit 1: none). */
function processesNaming(text: string): number[] {
  try {
    return execFileSync('pgrep', ['-f', text], { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean)
      .map(Number)
      .filter((pid) => pid !== process.pid);
  } catch {
    return [];
  }
}

Given('a test process that starts a fake server', function () {
  const root = scenarioRoot(this);
  const bin = fakeBinaries(this, root, 'stops');
  spawnOwner(this, root, { PG_BIN: bin });
});

Given('a test process whose launcher lingers 3 seconds after it starts the watchdog', function () {
  const root = scenarioRoot(this);
  const bin = fakeBinaries(this, root, 'stops');
  const options = { watchdog: lingeringLauncher(root) };
  spawnOwner(this, root, { PG_BIN: bin, AOS_PG_TEST_OPTIONS: JSON.stringify(options) });
});

When(
  'the test process is killed with its descendants and its group while its watchdog is still a child of the launcher',
  { timeout: 30_000 },
  async function () {
    const owner = stored<ChildProcess>(this, 'owner');
    const deadline = Date.now() + 25_000;
    const watchUnderOwner = () =>
      descendants(owner.pid as number).some((child) => command(child).includes('pg-watchdog.mjs watch'));
    while (!watchUnderOwner()) {
      assert.ok(Date.now() < deadline, 'the watchdog never ran under the launcher');
      assert.equal(owner.exitCode, null, 'the test process ended');
      await sleep(10);
    }
    // Long enough for a watchdog that did not wait to leave the launcher to make its directory and run initdb.
    await sleep(500);
    assert.ok(watchUnderOwner(), 'the launcher ended before the kill');
    await killTree(owner);
  },
);

/** The command line of a process, or '' once it is gone. */
function command(pid: number): string {
  try {
    return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
  } catch {
    return '';
  }
}

Given('a test process that announces it asks for a fake server', function () {
  const root = scenarioRoot(this);
  const bin = fakeBinaries(this, root, 'stops');
  this.state['announced'] = firstLine(spawnOwner(this, root, { PG_BIN: bin, AOS_PG_TEST_ANNOUNCE: '1' }));
});

When(
  'the test process is killed with its descendants and its group as soon as it asks for its server',
  { timeout: 30_000 },
  async function () {
    const announced = await stored<Promise<{ asking?: boolean }>>(this, 'announced');
    assert.equal(announced.asking, true, `the test process printed ${JSON.stringify(announced)}`);
    await killTree(stored<ChildProcess>(this, 'owner'));
  },
);

/** Kills a process with its descendants, the list first, then its group: node_modules/tree-kill/index.js. */
async function killTree(owner: ChildProcess): Promise<void> {
  const pid = owner.pid as number;
  const exited = once(owner, 'exit');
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
}

When(
  'the test process is killed with its descendants and its group as soon as its launcher runs',
  { timeout: 30_000 },
  async function () {
    const owner = stored<ChildProcess>(this, 'owner');
    const pid = owner.pid as number;
    const exited = once(owner, 'exit');
    const command = (child: number): string => {
      try {
        return execFileSync('ps', ['-o', 'command=', '-p', String(child)], { encoding: 'utf8' });
      } catch {
        return '';
      }
    };
    const deadline = Date.now() + 25_000;
    while (!descendants(pid).some((child) => command(child).includes('pg-watchdog.mjs launch'))) {
      assert.ok(Date.now() < deadline, 'the launcher of the watchdog never ran');
      assert.equal(owner.exitCode, null, 'the test process ended');
      await sleep(2);
    }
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

Then(
  'within 5 seconds no server directory is left and no process of its start runs',
  { timeout: 10_000 },
  async function () {
    const root = stored<string>(this, 'root');
    const deadline = Date.now() + 5_000;
    const left = () => [...serverDirectories(root), ...processesNaming(root).map(String)];
    while (left().length > 0 && Date.now() < deadline) await sleep(100);
    assert.deepEqual(left(), [], 'a server directory or a process of the start is left');
  },
);

Given(
  'a test process whose watchdog is killed while its pg_ctl starts a fake server',
  { timeout: 60_000 },
  async function () {
    const root = scenarioRoot(this);
    const bin = fakeBinaries(this, root, 'slow start');
    const owner = spawnOwner(this, root, { PG_BIN: bin });
    const line = firstLine(owner);
    const deadline = Date.now() + 50_000;
    while (!existsSync(join(root, 'starting'))) {
      assert.ok(Date.now() < deadline, 'the fake pg_ctl never started');
      await sleep(10);
    }
    const [watch] = pidsIn(join(root, 'watch.pid'));
    assert.ok(watch !== undefined, 'the fake pg_ctl did not record its watchdog');
    process.kill(watch, 'SIGKILL');
    this.state['started'] = await line;
  },
);

When('its fake server has started and the test process ends its run', { timeout: 20_000 }, async function () {
  const dir = stored<string>(this, 'failedDir');
  const deadline = Date.now() + 10_000;
  while (!(Number(pidFile(dir)[0]) > 0)) {
    assert.ok(Date.now() < deadline, 'the fake server never started');
    await sleep(50);
  }
  this.state['serverPid'] = Number(pidFile(dir)[0]);
  const owner = stored<ChildProcess>(this, 'owner');
  const exited = once(owner, 'exit');
  owner.kill('SIGTERM');
  await exited;
});

Then(
  'within 5 seconds its fake server is gone and its directory is removed',
  { timeout: 10_000 },
  async function () {
    const pid = stored<number>(this, 'serverPid');
    const dir = stored<string>(this, 'failedDir');
    const deadline = Date.now() + 5_000;
    while ((alive(pid) || existsSync(dir)) && Date.now() < deadline) await sleep(100);
    assert.equal(alive(pid), false, `the fake server ${pid} is still running`);
    assert.equal(existsSync(dir), false, `${dir} still exists`);
  },
);

// `ipcs -m` as each system prints it, recorded: macOS (this machine, 1 December 2026) and Linux (util-linux, the
// ubuntu-24.04 runners of the gate). The text is given by the scenario.
Given('a recorded `ipcs -m` of {word}:', function (system: string, text: string) {
  this.state['ipcs'] = { system, text };
});

Then('its shared memory ids are {string}', function (ids: string) {
  const { text } = stored<{ text: string }>(this, 'ipcs');
  assert.deepEqual(
    segmentIds(text),
    ids.split(',').map((id) => id.trim()),
  );
});

Then('the failure holds what initdb wrote', function () {
  const started = stored<Started>(this, 'started');
  assert.match(started.failed?.message ?? '', /fake initdb: refused/);
});

Then('within 5 seconds the directory of the failed start is removed', { timeout: 10_000 }, async function () {
  const dir = stored<string>(this, 'failedDir');
  const deadline = Date.now() + 5_000;
  while (existsSync(dir) && Date.now() < deadline) await sleep(100);
  assert.equal(existsSync(dir), false, `${dir} still exists`);
});

/** The pid the slow pg_ctl wrote once it started the postmaster, or NaN before. */
function slowPgCtl(dir: string): number {
  try {
    return Number(readFileSync(join(dir, 'slow-pg-ctl.pid'), 'utf8').trim() || NaN);
  } catch {
    return NaN;
  }
}

Given(
  'a test process whose pg_ctl stays the parent of its server for a while after it is ready',
  function () {
    const root = scenarioRoot(this);
    const bin = slowStartBinaries(root);
    this.state['owner'] = spawnOwner(this, root, { PG_BIN: bin });
    this.state['slowBin'] = bin;
  },
);

When('its server is ready and its pg_ctl has not returned', { timeout: 120_000 }, async function () {
  const root = stored<string>(this, 'root');
  const owner = stored<ChildProcess>(this, 'owner');
  const deadline = Date.now() + 110_000;
  for (;;) {
    assert.ok(Date.now() < deadline, 'the server did not become ready');
    assert.equal(owner.exitCode, null, 'the test process ended');
    const [dir] = serverDirectories(root);
    const pgCtl = dir === undefined ? NaN : slowPgCtl(dir);
    const lines = dir === undefined ? [] : pidFile(dir);
    if (dir !== undefined && lines[7]?.trim() === 'ready' && alive(pgCtl)) {
      const server: Server = {
        dir,
        socketDir: dir,
        user: '',
        bin: (name) => join(stored<string>(this, 'slowBin'), name),
      };
      this.cleanups.push(() => stopServerSync(server));
      const shmid = (lines[6] ?? '').trim().split(/\s+/)[1] ?? '';
      assert.match(
        shmid,
        /^\d+$/,
        `no shared memory id on line 7 of postmaster.pid: ${JSON.stringify(lines[6])}`,
      );
      const pid = Number(lines[0]);
      // Failsafe: a segment its dead postmaster left behind is removed, so that the machine keeps none.
      this.cleanups.push(() => {
        if (!alive(pid) && segmentListed(shmid)) execFileSync('ipcrm', ['-m', shmid]);
      });
      this.state['server'] = server;
      this.state['serverPid'] = pid;
      this.state['shmid'] = shmid;
      this.state['pgCtl'] = pgCtl;
      this.state['pgCtlUnderOwner'] = descendants(owner.pid as number).includes(pgCtl);
      return;
    }
    await sleep(20);
  }
});

Then(
  'within 30 seconds the server process is gone, its directory is removed and its shared memory segment is released',
  { timeout: 35_000 },
  async function () {
    const pid = stored<number>(this, 'serverPid');
    const dir = stored<Server>(this, 'server').dir;
    const shmid = stored<string>(this, 'shmid');
    const deadline = Date.now() + 30_000;
    while ((alive(pid) || existsSync(dir) || segmentListed(shmid)) && Date.now() < deadline) await sleep(250);
    assert.equal(alive(pid), false, `the server process ${pid} is still running`);
    assert.equal(
      segmentListed(shmid),
      false,
      `the shared memory segment ${shmid} of server ${pid} is still there`,
    );
    assert.equal(existsSync(dir), false, `${dir} still exists`);
  },
);

Then('the pg_ctl that started it did not descend from the test process', function () {
  assert.equal(
    stored<boolean>(this, 'pgCtlUnderOwner'),
    false,
    `pg_ctl ${stored<number>(this, 'pgCtl')} was a descendant of the test process when it was killed`,
  );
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

When('the test process is killed with SIGKILL', async function () {
  const owner = stored<ChildProcess>(this, 'owner');
  const exited = once(owner, 'exit');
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

Then('2 seconds later the fake server runs and its directory is kept', { timeout: 5_000 }, async function () {
  await sleep(2_000);
  assert.equal(alive(stored<number>(this, 'serverPid')), true, 'the fake server is gone');
  assert.equal(
    existsSync(stored<Server>(this, 'server').dir),
    true,
    'the directory of a running server was removed',
  );
});

When('the fake server ends', function () {
  process.kill(stored<number>(this, 'serverPid'), 'SIGKILL');
});

Then('within 5 seconds its directory is removed', { timeout: 10_000 }, async function () {
  const dir = stored<Server>(this, 'server').dir;
  const deadline = Date.now() + 5_000;
  while (existsSync(dir) && Date.now() < deadline) await sleep(100);
  assert.equal(existsSync(dir), false, `${dir} still exists`);
});

// The guard of the watchdog: what it is given, relative to the scenario's directory. `<root>` is that directory.
Given('a directory {string} holding a data directory {string}', function (dirSpec: string, dataSpec: string) {
  const root = scenarioRoot(this);
  const bin = fakeBinaries(this, root, 'stops');
  const expand = (spec: string) => spec.replaceAll('<root>', root);
  const dir = expand(dirSpec);
  const data = expand(dataSpec);
  // A path through `x/..` must resolve, so that a watchdog without its guard would find, and remove, what it names.
  mkdirSync(join(root, 'x'));
  mkdirSync(resolve(root, data), { recursive: true });
  mkdirSync(resolve(root, dir), { recursive: true });
  this.state['guard'] = { bin, dir, data };
});

When('the watchdog is asked to dispose of it', { timeout: 20_000 }, async function () {
  const { bin, dir, data } = stored<{ bin: string; dir: string; data: string }>(this, 'guard');
  const watchdog = fileURLToPath(new URL('../support/pg-watchdog.mjs', import.meta.url));
  const child = spawn(process.execPath, [watchdog, 'dispose', bin, data, dir], {
    cwd: stored<string>(this, 'root'),
    stdio: 'ignore',
  });
  this.cleanups.push(() => void child.kill('SIGKILL'));
  const [code] = (await once(child, 'exit')) as [number | null];
  this.state['guardExit'] = code;
});

Then('it exits with 2 and the directory is kept', function () {
  const root = stored<string>(this, 'root');
  const { dir, data } = stored<{ dir: string; data: string }>(this, 'guard');
  assert.equal(stored<number | null>(this, 'guardExit'), 2);
  assert.equal(existsSync(resolve(root, dir)), true, `${dir} was removed`);
  assert.equal(existsSync(resolve(root, data)), true, `${data} was removed`);
});

// Which failed starts the @postgres scenarios of one process share (../support/pg-server.ts, shareServer). Imported
// when the step runs, so that a support code without it fails this scenario alone.
Given('a shared server whose start fails with {word}', async function (code: string) {
  const support = await import('../support/pg-server.js');
  let calls = 0;
  const failure = () =>
    code === 'Error' ? new Error('scenario') : new support.ServerStartError(code as never, null, 'scenario');
  this.state['shared'] = support.shareServer(async () => {
    calls += 1;
    throw failure();
  });
  this.state['calls'] = () => calls;
});

When('a server is asked of it twice', async function () {
  const shared = stored<{ get: () => Promise<Server> }>(this, 'shared');
  for (const _ of [1, 2]) await shared.get().catch(() => undefined);
});

Then('its start ran {int} time(s)', function (times: number) {
  assert.equal(stored<() => number>(this, 'calls')(), times);
});
