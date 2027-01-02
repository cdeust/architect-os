import assert from 'node:assert/strict';
import childProcess, { spawn, spawnSync, type SpawnOptions } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs, {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { mock } from 'node:test';
import { setImmediate, setTimeout as delay } from 'node:timers/promises';
import { withResponsesHttp } from '../../src/responses-http.js';
import { Given, stored, Then, When } from './helpers.js';
import {
  dockerCreateArguments,
  dockerRemovalProgram,
  type DockerLaunch,
  type DockerRole,
} from '../../src/docker-contract.js';
import {
  DockerInterrupted,
  productionDockerHost,
  requireDockerHost,
  withDockerContainer,
  withDockerRelay,
  type DockerAssets,
  type RootlessAssets,
  type DockerHost,
} from '../../src/docker-runtime.js';
import { removeDockerStage } from '../../src/docker-worktree.js';
import { ownedSocket } from '../../src/docker-portable.js';
import { runInOwnGroup } from '../../src/own-group.js';
import { inspectReplayHost } from '../../src/openai-step.js';
import { create as boundRun, type Context } from './bound-run.js';
import { imageId, inspect, policy } from './docker-contract.js';
import { simulatedRun } from './docker-portable.js';

const id = 'a0'.repeat(32);
const guestUid = 10001;
const signals = ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGQUIT'] as const;
type Signal = (typeof signals)[number];
const mode = (path: string) => lstatSync(path).mode & 0o777;
/** The removal program of a session of this run. */
const programOf = (name: string) => join(process.env.ARCHITECT_OS_RUN_DIR!, 'removal', name + '.sh');
/** What the next launcher would announce of this run. */
const announced = () => {
  const removal = dirname(programOf(''));
  return existsSync(removal) ? readdirSync(removal) : [];
};
/** The private copies in the temporary folder of this run. */
const copies = () => readdirSync(tmpdir()).filter((name) => name.startsWith('aos-docker-'));
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const image = { Id: imageId, RepoDigests: [policy.image], Architecture: policy.architecture, Os: 'linux' };
const initial = (launch: DockerLaunch) => ({
  ...inspect(launch),
  Id: id,
  State: { Running: false, ExitCode: 0 },
});
type Inspection = ReturnType<typeof initial>;

interface Trial {
  preflight?: RootlessAssets['policy'];
  role?: DockerRole;
  modules?: string;
  local?: boolean;
  platform?: NodeJS.Platform;
  arch?: NodeJS.Architecture;
  uid?: number | null;
  prepare?: (work: string, assets: DockerAssets & RootlessAssets) => DockerAssets & RootlessAssets;
  missing?: 'docker' | 'python3';
  probe?: 'failure' | 'rootful' | 'signal' | 'wrong cgroup' | 'malformed';
  images?: unknown;
  created?: string | Error;
  before?: (valid: Inspection) => unknown;
  after?: (valid: Inspection) => unknown;
  attach?: boolean;
  interrupt?: Signal;
  stopped?: boolean;
  visible?: string;
  remaining?: string;
  useError?: unknown;
  releaseError?: unknown;
  /** The daemon refuses the removal. */
  refusal?: Error;
  /** The signals that come while the daemon answers this command. It never answers one that they end. */
  during?: { command: 'create' | 'inspect' | 'rm'; signals: readonly Signal[] };
  /** The terminal of the operator is closed: nothing can be written there. */
  closed?: boolean;
}

function checkStage(
  root: string,
  work: string,
  name: string,
  role: DockerRole,
  modules?: string,
): DockerLaunch {
  assert.match(basename(root), /^aos-docker-[A-Za-z0-9]{6}$/);
  assert.equal(dirname(root), realpathSync(tmpdir()));
  assert.equal(mode(root), 0o700);
  const workspace = join(root, 'staging'),
    kit = join(root, 'kit'),
    guest = join(root, 'entry.py');
  const socket = join(root, 'responses.sock'),
    empty = join(root, 'empty');
  assert.ok(lstatSync(socket).isSocket());
  assert.equal(mode(socket), 0o666);
  assert.deepEqual(readdirSync(empty), []);
  for (const path of [kit, join(kit, 'bin'), join(kit, 'bin/linux'), empty]) assert.equal(mode(path), 0o555);
  for (const [path, contents] of [
    [guest, 'entry'],
    [join(kit, 'guest.py'), 'bootstrap'],
    [join(kit, 'delta.py'), 'delta'],
  ] as const) {
    assert.equal(readFileSync(path, 'utf8'), contents);
    assert.equal(mode(path), 0o444);
  }
  assert.equal(mode(workspace), role === 'review' ? 0o755 : 0o777);
  assert.equal(readFileSync(join(workspace, 'source'), 'utf8'), 'original');
  const dependencies = modules === 'directory' ? join(work, 'node_modules') : undefined;
  const target = join(workspace, 'node_modules');
  if (dependencies) {
    assert.equal(mode(target), 0o555);
    assert.deepEqual(readdirSync(target), []);
  } else assert.equal(existsSync(target), false);
  return {
    name,
    workspace,
    kit,
    guest,
    empty,
    socket,
    role,
    policy,
    uid: guestUid,
    gid: guestUid,
    dependencies,
    reservedSources: {
      '.git': join(workspace, '.git'),
      '.claude': join(workspace, '.claude'),
      '.codex': join(workspace, '.codex'),
      steps: join(workspace, 'steps'),
      reflection: join(workspace, 'reflection'),
    },
  };
}

// Only the operating system identity and the external commands are scripted. The runtime still
// verifies its real admission, stages a private tree, opens a socket, checks JSON and removes the tree.
async function exercise(trial: Trial = {}, expected?: string) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'dr-')));
  const work = join(parent, 'work');
  const asset = (contents: string) => {
    const file = join(parent, contents);
    writeFileSync(file, contents);
    return file;
  };
  const assets = {
    policy,
    archive: asset('archive'),
    bootstrap: asset('bootstrap'),
    guest: asset('entry'),
    install: asset('install'),
    delta: asset('delta'),
  };
  mkdirSync(work);
  writeFileSync(join(work, 'source'), 'original');
  writeFileSync(join(work, '.git'), 'gitdir: ../fixture');
  for (const path of ['steps', 'reflection']) mkdirSync(join(work, path));
  const dependencies = join(work, 'node_modules');
  if (trial.modules === 'directory') {
    mkdirSync(dependencies);
    writeFileSync(join(dependencies, 'package'), 'external dependency');
  }
  if (trial.modules === 'file') writeFileSync(dependencies, 'file');
  if (trial.modules === 'symlink') symlinkSync(parent, dependencies);
  const role = trial.role ?? 'build';
  const original = new Map(signals.map((sig) => [sig, process.listeners(sig)]));
  const interrupt = (sig: Signal) => {
    const added = process.listeners(sig).filter((listener) => !original.get(sig)!.includes(listener));
    assert.equal(added.length, 1);
    added[0]!(sig);
  };
  const announcedBefore = announced();
  const events: string[] = [];
  const programs: string[] = [];
  const said: string[] = [];
  const writeSync = fs.writeSync;
  const terminal = mock.method(fs, 'writeSync', (...args: Parameters<typeof writeSync>) => {
    if (args[0] !== 2) return writeSync(...args);
    if (trial.closed) throw Object.assign(Error('closed terminal'), { code: 'EIO' });
    said.push(String(args[1]));
    return 0;
  });
  syncBuiltinESMExports();
  /** What the host does with the signals of the operator while it waits for the daemon. */
  const whileAnswering = async (command: 'create' | 'inspect' | 'rm', signal: AbortSignal) => {
    if (trial.during?.command !== command) return;
    const killed = once(signal, 'abort').then(() => 'killed');
    for (const sig of trial.during.signals) {
      interrupt(sig);
      await delay(5);
    }
    // A stop ends what the session asked for; only SIGQUIT ends what comes after it.
    const ended = command === 'create' || trial.during.signals.includes('SIGQUIT');
    const end = await Promise.race([killed, delay(ended ? 1000 : 20, 'still waiting', { ref: false })]);
    assert.equal(end, ended ? 'killed' : 'still waiting', 'the end of ' + command);
    if (ended) throw Error('private kill report');
  };
  const directory = trial.local ? '/usr/local/bin' : '/usr/bin';
  const docker = directory + '/docker',
    python = directory + '/python3';
  const uid = process.getuid!() || guestUid;
  const env = { PATH: '/usr/local/bin:/usr/bin:/bin', DOCKER_HOST: `unix:///run/user/${uid}/docker.sock` };
  let root: string | undefined, launch: DockerLaunch | undefined;
  let active: AbortSignal | undefined;
  let probeCount = 0,
    inspectCount = 0,
    psCount = 0;
  let fault: unknown;
  const host: DockerHost = {
    platform: trial.platform ?? 'linux',
    arch: trial.arch ?? 'x64',
    getuid: trial.uid === null ? undefined : () => trial.uid ?? uid,
    exists: (file) => (file === docker || file === python) && basename(file) !== trial.missing,
    exec: async (file, args, options) => {
      // Keep fixture protocol failures distinguishable from a sanitized daemon refusal.
      try {
        const { signal } = options;
        const cleanup = args[0] === 'ps' || args[0] === 'rm';
        if (trial.preflight) assert.deepEqual(options, { cwd: '/', env });
        else {
          assert.ok(signal);
          assert.deepEqual(options, { cwd: '/', signal, env });
          // As a command does whose operator gave everything up before it started.
          if (cleanup && trial.interrupt === 'SIGQUIT') assert.equal(signal.aborted, true);
          signal.throwIfAborted();
          // The cleanup starts once the work was told to stop, whose signal does not end it.
          if (cleanup) assert.equal(active?.aborted, true);
          // Nor does it end the inspection of a completed session.
          if (cleanup || (args[0] === 'inspect' && inspectCount > 0)) assert.notEqual(signal, active);
          else assert.equal(signal, (active ??= signal));
        }
        const output = (value: string) => ({ code: 0, stdout: value + '\n' });
        if (file === python) {
          events.push('install');
          const kit = args[3]!;
          const candidate = dirname(kit);
          assert.equal(dirname(candidate), realpathSync(tmpdir()));
          assert.match(basename(candidate), /^aos-docker-[A-Za-z0-9]{6}$/);
          root = candidate;
          assert.deepEqual(args, [
            '-I',
            assets.install,
            assets.archive,
            join(root, 'kit'),
            policy.archiveSha512,
            policy.clientSha256,
          ]);
          mkdirSync(join(kit, 'bin/linux'), { recursive: true, mode: 0o700 });
          writeFileSync(join(kit, 'bin/linux/codex'), 'offline executable');
          return output('');
        }
        assert.equal(file, docker);
        if (['create', 'inspect', 'ps', 'rm'].includes(args[0]!)) {
          const program = programOf(launch?.name ?? args[2]!);
          assert.equal(mode(program), 0o600);
          programs.push(readFileSync(program, 'utf8'));
        }
        switch (args[0]) {
          case 'info': {
            if (probeCount++ === 0) {
              events.push('security');
              assert.deepEqual(args, ['info', '--format', '{{json .SecurityOptions}}']);
              if (trial.probe === 'signal') interrupt('SIGINT');
              if (trial.probe === 'failure') return { code: 1, stdout: '[]' };
              if (trial.probe === 'signal') throw Error('private daemon stderr');
              if (trial.probe === 'malformed') return output('private daemon reply');
              return output(JSON.stringify(trial.probe === 'rootful' ? [] : ['name=rootless']));
            }
            events.push('cgroup');
            assert.deepEqual(args, ['info', '--format', '{{.CgroupDriver}}/{{.CgroupVersion}}']);
            return output(trial.probe === 'wrong cgroup' ? 'systemd/1' : 'systemd/2');
          }
          case 'image':
            events.push('image');
            assert.deepEqual(args, ['image', 'inspect', policy.image]);
            return output(JSON.stringify(trial.images ?? [image]));
          case 'create': {
            events.push('create');
            assert.ok(root);
            const name = args[2]!;
            assert.match(name, /^aos-docker-[a-f0-9-]{36}$/);
            launch = checkStage(root, work, name, role, trial.modules);
            assert.deepEqual(args, dockerCreateArguments(launch));
            await whileAnswering('create', signal!);
            if (trial.created instanceof Error) throw trial.created;
            return output(trial.created ?? id);
          }
          case 'inspect': {
            assert.ok(launch);
            assert.deepEqual(args, ['inspect', id]);
            const before = inspectCount++ === 0;
            events.push(before ? 'before' : 'after');
            if (!before) await whileAnswering('inspect', signal!);
            const change = before ? trial.before : trial.after;
            const valid = initial(launch);
            return output(JSON.stringify(change ? change(valid) : [valid]));
          }
          case 'ps':
            events.push(psCount === 0 ? 'lookup' : 'confirmed');
            assert.ok(launch);
            assert.deepEqual(args, ['ps', '-aq', '--filter', 'name=^/' + launch.name + '$']);
            return output(psCount++ === 0 ? (trial.visible ?? id.slice(0, 12)) : (trial.remaining ?? ''));
          case 'rm':
            events.push('remove');
            assert.ok(launch);
            assert.deepEqual(args, ['rm', '--force', launch.name]);
            await whileAnswering('rm', signal!);
            if (trial.refusal) throw trial.refusal;
            return output(launch.name);
          default:
            assert.fail('Unexpected host operation ' + args[0]);
        }
      } catch (error) {
        if (error instanceof assert.AssertionError) fault = error;
        throw error;
      }
    },
    spawn: (file, args, options) => {
      events.push('start');
      assert.equal(file, docker);
      assert.deepEqual(args, ['start', '--attach', '--interactive', id]);
      assert.deepEqual(options, {
        cwd: '/',
        env,
        signal: active,
        killSignal: 'SIGKILL',
        detached: true,
        stdio: 'pipe',
      });
      return spawn('/bin/cat', [], options);
    },
    removeStage: (path, owner) => {
      events.push('release');
      assert.equal(owner, uid);
      assert.equal(dirname(path), realpathSync(tmpdir()));
      assert.match(basename(path), /^aos-docker-[A-Za-z0-9]{6}$/);
      if (root) assert.equal(path, root);
      if (trial.releaseError) throw trial.releaseError;
      removeDockerStage(path, process.getuid!());
    },
  };
  try {
    let failure: unknown;
    let value;
    try {
      const start = () =>
        withDockerContainer(
          work,
          role,
          trial.prepare?.(work, assets) ?? assets,
          0,
          async (container) => {
            events.push('use');
            assert.equal(container.name, launch?.name);
            assert.equal(container.uid, guestUid);
            assert.equal(container.signal, active);
            if (trial.attach) {
              const child = container.pipes();
              const closed = once(child, 'close');
              child.stdin.end('fixture');
              let response = '';
              for await (const bytes of child.stdout) response += bytes;
              assert.deepEqual(await closed, [0, null]);
              assert.equal(response, 'fixture');
            }
            if (trial.interrupt) interrupt(trial.interrupt);
            if (trial.stopped) container.stop();
            if (trial.useError) throw trial.useError;
            return 'answer';
          },
          host,
        );
      value = trial.preflight ? await requireDockerHost(trial.preflight, host) : await start();
    } catch (error) {
      failure = error;
    }
    assert.ifError(fault);
    if (expected) {
      assert.ok(failure instanceof Error, 'Expected ' + expected);
      assert.equal(failure.message, expected);
    } else if (trial.preflight) {
      assert.ifError(failure);
      assert.equal(value, undefined);
    } else {
      assert.ifError(failure);
      const base = digest(JSON.stringify([['source', 'file', digest('original'), false]]));
      assert.deepEqual(value, { name: launch?.name, result: 'answer', base });
    }
    for (const sig of signals) assert.deepEqual(process.listeners(sig), original.get(sig));
    if (active) assert.equal(active.aborted, true);
    assert.equal(readFileSync(join(work, 'source'), 'utf8'), 'original');
    return {
      events,
      failure,
      said,
      programs,
      root,
      docker,
      env,
      name: launch?.name,
      retained: !!root && existsSync(root),
      removable: announced().length > announcedBefore.length,
    };
  } finally {
    terminal.mock.restore();
    syncBuiltinESMExports();
    for (const sig of signals) {
      for (const listener of process.listeners(sig))
        if (!original.get(sig)!.includes(listener)) process.off(sig, listener);
    }
    if (root && existsSync(root)) removeDockerStage(root, process.getuid!());
    if (launch) rmSync(programOf(launch.name), { force: true });
    rmSync(parent, { recursive: true, force: true });
  }
}

const prepared = ['security', 'cgroup', 'image', 'install', 'create'];
const released = ['lookup', 'remove', 'confirmed', 'release'];
const completed = [...prepared, 'before', 'use', 'after'];

Then(
  'Docker reports the failed release, keeps the probe code and hides the private copy error',
  async function () {
    await simulatedRun(this, async () => {
      const refused = async (trial: Trial, cause: string) => {
        const { events, failure, removable } = await exercise(
          { ...trial, releaseError: Error('DOCKER_CLEANUP_ROOT') },
          'DOCKER_CLEANUP_ROOT',
        );
        assert.ok(failure instanceof Error && failure.cause instanceof Error);
        assert.equal(failure.cause.message, cause);
        assert.equal(removable, true);
        return events;
      };
      assert.deepEqual(await refused({ probe: 'failure' }, 'DOCKER_COMMAND_FAILED'), ['security', 'release']);
      const copy = mock.method(fs, 'copyFileSync', () => {
        throw Error('private copy failure');
      });
      syncBuiltinESMExports();
      try {
        assert.deepEqual(await refused({}, 'DOCKER_PRIMARY_FAILURE'), [
          'security',
          'cgroup',
          'image',
          'install',
          'release',
        ]);
      } finally {
        copy.mock.restore();
        syncBuiltinESMExports();
      }
    });
  },
);

Then(
  'Docker accepts the owned socket and rejects absent paths, ordinary files, aliases and foreign owners',
  async function () {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'dp-')));
    this.cleanups.push(() => rmSync(root, { force: true, recursive: true }));
    const uid = lstatSync(root).uid;
    const path = join(root, 's');
    assert.equal(ownedSocket(path, uid), false);
    writeFileSync(path, '');
    assert.equal(ownedSocket(path, uid), false);
    rmSync(path);
    const server = net.createServer();
    try {
      await once(server.listen(path), 'listening');
      assert.equal(ownedSocket(path, uid), true);
      assert.equal(ownedSocket(path, uid + 1), false);
      const alias = join(root, 'alias');
      symlinkSync(root, alias);
      assert.equal(ownedSocket(join(alias, 's'), uid), false);
      symlinkSync(path, join(root, 'link'));
      assert.equal(ownedSocket(join(root, 'link'), uid), false);
    } finally {
      await server[Symbol.asyncDispose]();
    }
  },
);

Then('Docker checks the host admission before touching a worktree or daemon', async () => {
  assert.deepEqual(productionDockerHost(), {
    platform: process.platform,
    arch: process.arch,
    getuid: process.getuid,
    exists: existsSync,
    exec: runInOwnGroup,
    spawn,
    removeStage: removeDockerStage,
  });
  const binding = process.env.ARCHITECT_OS_ADMISSION_BINDING!;
  const exit = mock.method(process, 'exit', () => {
    throw Error('refused');
  });
  const stderr = mock.method(process.stderr, 'write', () => true);
  try {
    delete process.env.ARCHITECT_OS_ADMISSION_BINDING;
    await assert.rejects(requireDockerHost(policy), { message: 'refused' });
    await assert.rejects(
      withDockerContainer(
        '',
        'build',
        {
          policy,
          archive: '',
          bootstrap: '',
          guest: '',
          install: '',
          delta: '',
        },
        0,
        async () => assert.fail(),
      ),
      { message: 'refused' },
    );
    assert.deepEqual(
      exit.mock.calls.map((call) => call.arguments),
      [[2], [2]],
    );
    assert.deepEqual(
      stderr.mock.calls.map((call) => call.arguments),
      [['aos: RUNTIME_ENTRY_REQUIRED\n'], ['aos: RUNTIME_ENTRY_REQUIRED\n']],
    );
  } finally {
    process.env.ARCHITECT_OS_ADMISSION_BINDING = binding;
    exit.mock.restore();
    stderr.mock.restore();
  }
});

Then(
  'Docker checks {string} before reservation and reports {string} without starting a guest',
  async (kind: string, result: string) => {
    const cases: Record<string, Trial> = {
      ready: { local: true },
      'root user': { uid: 0 },
      'unsupported platform': { platform: 'darwin' },
      'unsupported CPU': { arch: 'arm64' },
      'missing CLI': { missing: 'docker' },
      'inaccessible daemon': { probe: 'failure' },
      'rootful daemon': { probe: 'rootful' },
      'wrong cgroup': { probe: 'wrong cgroup' },
      'malformed reply': { probe: 'malformed' },
      'missing image': { images: [] },
      'wrong image': { images: [{ ...image, RepoDigests: [policy.image + '0'] }] },
      'malformed image id': { images: [{ ...image, Id: 'invalid' }] },
      'invalid pin': { preflight: { ...policy, image: '--help' } },
      'missing Python': { missing: 'python3' },
    };
    assert.ok(Object.hasOwn(cases, kind));
    const { events } = await exercise(
      { preflight: policy, ...cases[kind] },
      result === 'ready' ? undefined : result,
    );
    const expected = ['security', 'cgroup', 'image'];
    if (['root user', 'unsupported platform', 'unsupported CPU', 'missing CLI', 'invalid pin'].includes(kind))
      assert.deepEqual(events, []);
    else if (['inaccessible daemon', 'malformed reply'].includes(kind))
      assert.deepEqual(events, ['security']);
    else if (['rootful daemon', 'wrong cgroup'].includes(kind))
      assert.deepEqual(events, ['security', 'cgroup']);
    else assert.deepEqual(events, expected);
  },
);

Then(
  'the inspection of the replay host starts the Docker client of the host, and accepts what it proves',
  async () => {
    const answers = ['["name=rootless"]', 'systemd/2', JSON.stringify([image])];
    const start = childProcess.spawn;
    const spawned = mock.method(
      childProcess,
      'spawn',
      (_file: string, _args: string[], options: SpawnOptions) =>
        start('/bin/echo', [answers.shift()!], options),
    );
    const present = mock.method(fs, 'existsSync', (path: string) =>
      /^\/usr\/bin\/(docker|python3)$/.test(path),
    );
    const { platform, arch, getuid } = process;
    const machine = (value: Pick<NodeJS.Process, 'platform' | 'arch' | 'getuid'>) =>
      Object.defineProperties(process, {
        platform: { value: value.platform },
        arch: { value: value.arch },
        getuid: { value: value.getuid },
      });
    syncBuiltinESMExports();
    try {
      machine({ platform: 'linux', arch: 'x64', getuid: () => guestUid });
      await inspectReplayHost('docker', { 'docker/isolation.json': JSON.stringify(policy) });
      assert.deepEqual(
        spawned.mock.calls.map(({ arguments: [file, args] }) => [file, args[0]]),
        [
          ['/usr/bin/docker', 'info'],
          ['/usr/bin/docker', 'info'],
          ['/usr/bin/docker', 'image'],
        ],
      );
    } finally {
      machine({ platform, arch, getuid });
      for (const replaced of [spawned, present]) replaced.mock.restore();
      syncBuiltinESMExports();
    }
  },
);

Then(
  'the Docker {string} host uses the {string} digest with {string} dependencies',
  async (role: DockerRole, reference: string, modules: string) => {
    const short = policy.image.slice('docker.io/library/'.length);
    const names: Record<string, string> = {
      canonical: policy.image,
      short,
      registry: 'docker.io/' + short,
      library: 'library/' + short,
    };
    const attach = reference === 'canonical';
    const { events, retained } = await exercise({
      role,
      modules,
      local: role === 'review',
      attach,
      images: [{ ...image, RepoDigests: [null, 'foreign/' + short, names[reference]] }],
    });
    assert.deepEqual(events, [
      ...prepared,
      'before',
      'use',
      ...(attach ? ['start'] : []),
      'after',
      ...released,
    ]);
    assert.equal(retained, false);
  },
);

Then('Docker refuses an unsupported platform, identity, worktree or host asset before lookup', async () => {
  const refuse = async (trial: Trial, reason: string) =>
    assert.deepEqual((await exercise(trial, reason)).events, []);
  for (const uid of [null, 0, -1]) await refuse({ uid }, 'DOCKER_HOST_UID');
  await refuse({ platform: 'darwin' }, 'DOCKER_PLATFORM_UNSUPPORTED');
  await refuse({ arch: 'arm64' }, 'DOCKER_PLATFORM_UNSUPPORTED');
  await refuse({ missing: 'docker' }, 'DOCKER_CLI_REQUIRED');
  await refuse(
    {
      prepare: (work, assets) => {
        const link = join(dirname(work), 'alias');
        symlinkSync(assets.archive, link);
        return { ...assets, archive: link };
      },
    },
    'DOCKER_HOST_ASSET_IN_WORKTREE',
  );
  await refuse(
    { prepare: (work, assets) => ({ ...assets, guest: join(work, 'source') }) },
    'DOCKER_HOST_ASSET_IN_WORKTREE',
  );
  await refuse(
    {
      prepare: (work, assets) => {
        linkSync(join(work, 'source'), join(dirname(work), 'external'));
        return assets;
      },
    },
    'DOCKER_WORKTREE_ENTRY',
  );
});

Given('an admitted run under a runtime root named {}', function (name: string) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'dr-')));
  this.cleanups.push(() => rmSync(parent, { recursive: true, force: true }));
  this.state['bound run'] = boundRun(join(parent, name), 'rAb9cX4');
});
Then('Docker refuses the runtime root of that run, and leaves nothing in the run', async function () {
  const { env, run } = stored<Context>(this, 'bound run');
  const own = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  try {
    Object.assign(process.env, env);
    const { events } = await exercise({}, 'DOCKER_RUNTIME_ROOT_UNMOUNTABLE');
    assert.deepEqual(events, []);
    assert.deepEqual([copies(), existsSync(join(run, 'removal'))], [[], false]);
  } finally {
    Object.assign(process.env, own);
  }
});
Then('a launch with an unknown role leaves neither a private copy nor a removal program', async () => {
  const { events, retained, removable, said } = await exercise(
    { role: 'other' as DockerRole },
    'DOCKER_LAUNCH_INVALID',
  );
  assert.deepEqual(events, ['security', 'cgroup', 'image', 'install', 'release']);
  assert.deepEqual([retained, removable, said], [false, false, []]);
});
Then('a full disk stops the session before its container, and no removal program is announced', async () => {
  const before = copies();
  const write = fs.writeFileSync;
  const disk = mock.method(fs, 'writeFileSync', (...args: Parameters<typeof write>) => {
    if (!String(args[1]).startsWith('set -e\n')) return write(...args);
    write(args[0], String(args[1]).slice(0, 9));
    throw Object.assign(Error('no space left on device'), { code: 'ENOSPC' });
  });
  syncBuiltinESMExports();
  try {
    const { events, removable } = await exercise({}, 'no space left on device');
    assert.deepEqual([events, removable], [[], false]);
  } finally {
    disk.mock.restore();
    syncBuiltinESMExports();
    // The next launcher takes away what is left of the copy, which no guest has seen.
    for (const name of copies().filter((left) => !before.includes(left)))
      rmSync(join(tmpdir(), name), { recursive: true });
  }
});

Then('Docker stops on missing commands, failed probes, rootful daemons and unpinned images', async () => {
  for (const probe of ['failure', 'signal'] as const) {
    const { events } = await exercise({ probe }, 'DOCKER_COMMAND_FAILED');
    assert.deepEqual(events, ['security', 'release']);
  }
  const { events } = await exercise({ probe: 'rootful' }, 'DOCKER_ROOTLESS_REQUIRED');
  assert.deepEqual(events, ['security', 'cgroup', 'release']);
  const beforeInstall = ['security', 'cgroup', 'image', 'release'];
  assert.deepEqual((await exercise({ missing: 'python3' }, 'DOCKER_PYTHON_REQUIRED')).events, beforeInstall);
  for (const images of [
    { 0: image, length: 1 },
    [image, image],
    [null],
    [{ ...image, Id: 0 }],
    [{ ...image, Id: [imageId] }],
    [{ ...image, Id: 'x' + imageId }],
    [{ ...image, Id: imageId + 'x' }],
    [{ ...image, Id: imageId.slice(1) }],
    [{ ...image, RepoDigests: policy.image }],
    [{ ...image, RepoDigests: ['proxy/' + policy.image] }],
    [{ ...image, RepoDigests: [policy.image + '0'] }],
    [{ ...image, Architecture: 'arm64' }],
    [{ ...image, Os: 'windows' }],
  ])
    assert.deepEqual((await exercise({ images }, 'DOCKER_PINNED_IMAGE_REQUIRED')).events, beforeInstall);
});

const substitutes = [
  (valid: Inspection) => ({ 0: valid, length: 1 }),
  (valid: Inspection) => [valid, valid],
  () => [null],
  (valid: Inspection) => [{ ...valid, Id: 'f'.repeat(64) }],
];
const bridged = (valid: Inspection) => [
  { ...valid, HostConfig: { ...valid.HostConfig, NetworkMode: 'bridge' } },
];

Then('Docker rejects a malformed ID or a substituted initial inspection before any guest work', async () => {
  for (const created of ['z' + id, id + 'z', id.slice(1), id.toUpperCase()]) {
    const { events } = await exercise({ created }, 'DOCKER_CONTAINER_ID');
    assert.deepEqual(events, [...prepared, ...released]);
  }
  for (const before of [...substitutes, bridged]) {
    const { events } = await exercise(
      { before },
      'DOCKER_INSPECTION_REFUSED' + (before === bridged ? ':network' : ''),
    );
    assert.deepEqual(events, [...prepared, 'before', ...released]);
  }
});

Then('Docker discards results on an unsuccessful exit or altered final inspection', async () => {
  for (const after of [
    ...substitutes,
    bridged,
    (valid: Inspection) => [{ ...valid, State: undefined }],
    (valid: Inspection) => [{ ...valid, State: { Running: true, ExitCode: 0 } }],
    (valid: Inspection) => [{ ...valid, State: { Running: false, ExitCode: 1 } }],
  ]) {
    const { events } = await exercise(
      { after },
      after === bridged ? 'DOCKER_INSPECTION_REFUSED:network' : 'DOCKER_CLIENT_FAILED',
    );
    assert.deepEqual(events, [...completed, ...released]);
  }
});

Then('Docker aborts its client on each termination signal and cleans up', async () => {
  for (const interrupt of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
    const { failure, events, name } = await exercise({ interrupt }, 'DOCKER_INTERRUPTED');
    assert.ok(failure instanceof DockerInterrupted);
    assert.equal(failure.container, name);
    assert.deepEqual(events, [...prepared, 'before', 'use', ...released]);
  }
  // The host stops it the same way when its session can no longer succeed.
  const { failure, events } = await exercise({ stopped: true }, 'DOCKER_INTERRUPTED');
  assert.ok(failure instanceof DockerInterrupted);
  assert.deepEqual(events, [...prepared, 'before', 'use', ...released]);
});

Then(
  'Docker reconciles lost creates, ambiguous listings and failed removals before any local release',
  async () => {
    const lost = new Error('lost create response');
    const found = await exercise({ created: lost, visible: id }, 'DOCKER_COMMAND_FAILED');
    assert.deepEqual(found.events, [...prepared, ...released]);
    assert.equal(found.retained, false);
    const unknown = await exercise({ created: lost, visible: '' }, 'DOCKER_CREATE_UNCONFIRMED');
    assert.deepEqual(unknown.events, [...prepared, 'lookup']);
    assert.ok(unknown.retained);
    const gone = await exercise({ visible: '' });
    assert.deepEqual(gone.events, [...completed, 'lookup', 'confirmed', 'release']);
    assert.equal(gone.retained, false);
    for (const visible of [id + '\n' + id, id.slice(0, 11), 'x' + id, id + 'x', id + '0']) {
      const result = await exercise({ visible }, 'DOCKER_CLEANUP_INVALID');
      assert.deepEqual(result.events, [...completed, 'lookup']);
      assert.ok(result.retained);
    }
    const remaining = await exercise({ remaining: id }, 'DOCKER_CLEANUP_INCOMPLETE');
    assert.deepEqual(remaining.events, [...completed, 'lookup', 'remove', 'confirmed']);
    assert.ok(remaining.failure instanceof Error);
    assert.equal(remaining.failure.cause, undefined);
    assert.ok(remaining.retained);
  },
);

Then('Docker preserves a bounded failure cause without exposing either raw exception', async () => {
  const sanitized = async (useError: unknown, releaseError: unknown, expected: string, cause: string) => {
    const { events, failure, retained } = await exercise({ useError, releaseError }, expected);
    assert.deepEqual(events, [...prepared, 'before', 'use', ...released]);
    assert.ok(retained);
    assert.ok(failure instanceof Error && failure.cause instanceof Error);
    assert.equal(failure.cause.message, cause);
    assert.equal(failure.cause.cause, undefined);
  };
  const clean = 'DOCKER_CLEANUP_ROOT';
  for (const code of [
    'OPENAI_RESULT_INVALID',
    'DOCKER_INSPECTION_REFUSED:network',
    'DOCKER_INSPECTION_REFUSED:limits,client',
  ])
    await sanitized(Error(code), Error(clean), clean, code);
  for (const unsafe of [
    Error('private DOCKER_FAILED'),
    Error('OPENAI_FAILED:private'),
    { message: 'DOCKER_FAILED' },
  ])
    await sanitized(unsafe, Error(clean), clean, 'DOCKER_PRIMARY_FAILURE');
  for (const unsafe of [Error('private ' + clean), Error(clean + ' private'), { message: clean }])
    await sanitized(
      Error('DOCKER_CLIENT_FAILED'),
      unsafe,
      'DOCKER_STAGE_CLEANUP_FAILED',
      'DOCKER_CLIENT_FAILED',
    );
});

Then('the Docker relay forwards only to loopback and disposes its peers', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dr-'));
  const path = join(directory, 'proxy.sock');
  const peers: net.Socket[] = [];
  // Exercise error handling deterministically on separate socket pairs. The
  // half-close scenario in docker-contract covers real bidirectional loopback traffic.
  const listen = mock.method(net.Server.prototype, 'listen');
  const connect = mock.method(net, 'connect', () => new net.Socket({ allowHalfOpen: true }));
  syncBuiltinESMExports();
  try {
    const released: (() => void)[] = [];
    const startup: string[] = [];
    const serving = withDockerRelay(path, 443, async () => {
      startup.push('use');
      assert.equal(mode(path), 0o666);
      const server = listen.mock.calls.at(-1)?.this;
      assert.ok(server instanceof net.Server);
      for (const event of ['error', 'exit']) {
        const client = new net.Socket({ allowHalfOpen: true });
        peers.push(client);
        server.emit('connection', client);
        const dial = connect.mock.calls.at(-1);
        assert.deepEqual(dial?.arguments, [{ host: '127.0.0.1', port: 443, allowHalfOpen: true }]);
        const upstream = dial?.result;
        assert.ok(upstream instanceof net.Socket);
        peers.push(upstream);
        for (const socket of [client, upstream]) {
          assert.equal(socket.readableFlowing, true);
          const destroy = mock.method(socket, 'destroy');
          released.push(() => assert.equal(destroy.mock.callCount(), 1, event));
        }
        if (event === 'error') upstream.emit('error', Error('reset'));
        assert.equal(client.destroyed, event !== 'exit');
        assert.equal(upstream.destroyed, event !== 'exit');
        await setImmediate();
      }
      return 'relayed';
    });
    const listener = listen.mock.calls.at(-1)?.this;
    assert.ok(listener instanceof net.Server);
    listener.prependOnceListener('listening', () => startup.push('bound'));
    // Observe the actual bind independently. A guest must wait for it and be released when it arrives.
    const ready = once(listener, 'listening').then(() => assert.deepEqual(startup, ['bound', 'use']));
    const [result] = await Promise.all([serving, ready]);
    assert.equal(result, 'relayed');
    for (const check of released) check();
    assert.equal(existsSync(path), false);
  } finally {
    listen.mock.restore();
    connect.mock.restore();
    syncBuiltinESMExports();
    for (const socket of peers) socket.destroy();
    const server = listen.mock.calls.at(-1)?.this;
    if (server instanceof net.Server && server.listening) await server[Symbol.asyncDispose]();
    rmSync(directory, { recursive: true, force: true });
  }
});

Then('Docker refuses an occupied relay path without changing its bytes or permissions', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dr-'));
  const path = join(directory, 'occupied');
  try {
    writeFileSync(path, 'original', { mode: 0o600 });
    await assert.rejects(
      withDockerRelay(path, 0, async () => assert.fail()),
      { code: 'EADDRINUSE' },
    );
    assert.equal(readFileSync(path, 'utf8'), 'original');
    assert.equal(mode(path), 0o600);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

const moments: Record<string, Trial> = {
  'the removal after a complete session': {},
  'the removal after a stopped session': { stopped: true },
  'the last inspection': {},
  'the session': {},
  'the removal, on a closed terminal': { closed: true },
};
When('{string} come during {}', async function (list: string, moment: string) {
  const sent = list.split(', ') as Signal[];
  const trial: Trial = { ...moments[moment] };
  if (moment === 'the session') trial.interrupt = sent[0]!;
  else trial.during = { command: moment === 'the last inspection' ? 'inspect' : 'rm', signals: sent };
  const interrupted = trial.stopped || trial.interrupt;
  const expected = sent.includes('SIGQUIT')
    ? 'DOCKER_CLEANUP_INTERRUPTED'
    : interrupted
      ? 'DOCKER_INTERRUPTED'
      : undefined;
  this.state['ended'] = { ...(await exercise(trial, expected)), interrupted };
});
type Ended = Awaited<ReturnType<typeof exercise>> & { interrupted: unknown };
const remains = (end: string, { name, root }: Pick<Ended, 'name' | 'root'>) =>
  `DOCKER_CLEANUP_${end}: container ${name} or its private copy ${root} may remain. To remove it:\n` +
  `  sh '${programOf(name!)}'\n`;
const failures: Record<string, Trial> = {
  // Two signals of one Ctrl-C while the daemon creates the container, which it does not show yet.
  DOCKER_CREATE_UNCONFIRMED: { during: { command: 'create', signals: ['SIGINT', 'SIGINT'] }, visible: '' },
  DOCKER_CLEANUP_INVALID: { visible: id + '\n' + id },
  DOCKER_CLEANUP_INCOMPLETE: { remaining: id },
  DOCKER_COMMAND_FAILED: { refusal: Error('private daemon stderr') },
  DOCKER_STAGE_CLEANUP_FAILED: { useError: Error('client'), releaseError: Error('EACCES') },
};
When('a cleanup fails with {string}', async function (failure: string) {
  this.state['ended'] = await exercise(failures[failure]!, failure);
});
Then('the host names what remains and how to remove it, and fails with {string}', function (failure: string) {
  const ended = stored<Ended>(this, 'ended');
  assert.ok(ended.retained && ended.removable);
  const asked = failure === 'DOCKER_CREATE_UNCONFIRMED' ? 2 : 0;
  assert.deepEqual(ended.said, [...Array(asked).fill(stopping(ended.name!)), remains('FAILED', ended)]);
});

Then(
  'a complete session has its removal program from before its container to the end of its cleanup',
  async () => {
    const { programs, removable, name, root, docker, env } = await exercise();
    const program = programOf(name!);
    const written = dockerRemovalProgram({
      client: docker,
      daemon: env.DOCKER_HOST,
      name: name!,
      image: policy.image,
      root: root!,
      program,
    });
    // Read by the fake daemon at each of its commands on the container: create, two inspections, two listings, a removal.
    assert.deepEqual(programs, Array(6).fill(written));
    assert.equal(removable, false);
  },
);

interface Leftover {
  readonly root: string;
  readonly program: string;
  readonly client: string;
  readonly calls: string;
  readonly parent: string;
  ended?: { status: number | null; steps: string };
}
Given('the private copy of a session, and its removal program', function () {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'dr-')));
  this.cleanups.push(() => rmSync(parent, { recursive: true, force: true }));
  const root = join(parent, "it's a copy"),
    program = join(parent, "it's a program.sh"),
    client = join(parent, 'client'),
    calls = join(parent, 'calls');
  mkdirSync(join(root, 'staging'), { recursive: true });
  writeFileSync(join(root, 'staging/written'), 'by the guest');
  // As the daemon does: it says what it was asked, refuses what the scenario names, and `run` empties the copy it mounts.
  const fake = [
    '#!/bin/sh',
    'printf "%s\\n" "$DOCKER_HOST" "$@" >>"$CALLS"',
    '[ "$1" != "$REFUSED" ] || exit 1',
    '[ "$1" != run ] || rm -r "$COPY"/*',
  ];
  writeFileSync(client, fake.join('\n') + '\n', { mode: 0o700 });
  const daemon = 'unix:///run/user/1000/docker.sock';
  writeFileSync(
    program,
    dockerRemovalProgram({ client, daemon, name: 'aos-docker-x', image: policy.image, root, program }),
  );
  this.state['leftover'] = { root, program, client, calls, parent } satisfies Leftover;
});
function runRemoval(left: Leftover, refused: string) {
  rmSync(left.calls, { force: true });
  const env = { PATH: '/usr/bin:/bin', CALLS: left.calls, REFUSED: refused, COPY: left.root };
  const { status } = spawnSync('/bin/sh', [left.program], { env });
  const removal = ['rm', '--force', 'aos-docker-x'];
  const emptying = [
    ...['run', '--rm', '--pull', 'never', '--network', 'none', '--read-only', '--cap-drop', 'ALL'],
    ...['--cap-add', 'DAC_OVERRIDE', '--cap-add', 'FOWNER', '--security-opt', 'no-new-privileges'],
    ...['--user', '0:0', '--mount', `type=bind,source=${left.root},target=/copy`],
    ...['--entrypoint', '/usr/bin/find', policy.image, '/copy', '-mindepth', '1', '-delete'],
  ];
  const daemon = 'unix:///run/user/1000/docker.sock\n';
  const steps = new Map([
    [daemon + removal.join('\n') + '\n', 'rm'],
    [daemon + removal.join('\n') + '\n' + daemon + emptying.join('\n') + '\n', 'rm run'],
  ]);
  const asked = readFileSync(left.calls, 'utf8');
  left.ended = { status, steps: steps.get(asked) ?? asked };
}
When('the removal program runs while the daemon refuses {string}', function (refused: string) {
  runRemoval(stored<Leftover>(this, 'leftover'), refused);
});
When('the private copy is gone, and the removal program runs', function () {
  const left = stored<Leftover>(this, 'leftover');
  rmSync(left.root, { recursive: true });
  runRemoval(left, 'nothing');
});
Then('the removal program failed after {string}, and left the copy and itself', function (steps: string) {
  const { ended, root, program } = stored<Leftover>(this, 'leftover');
  assert.deepEqual(ended, { status: 1, steps });
  assert.equal(readFileSync(join(root, 'staging/written'), 'utf8'), 'by the guest');
  assert.ok(existsSync(program));
});
Then(
  'the removal program succeeded after {string}, and removed the copy and itself',
  function (steps: string) {
    const { ended, root, program } = stored<Leftover>(this, 'leftover');
    assert.deepEqual(ended, { status: 0, steps });
    assert.deepEqual([existsSync(root), existsSync(program)], [false, false]);
  },
);

const stopping = (name: string) =>
  `DOCKER_STOPPING: ${name} is being removed. A completed session keeps its result. ` +
  `To leave it behind and lose that result, press Ctrl-\\ or run: kill -QUIT ${process.pid}\n`;

Then(
  'the host removes the container and its private copy, answers {int} signals, and the session {}',
  function (answers: number, outcome: string) {
    const { failure, events, retained, said, name } = stored<Ended>(this, 'ended');
    assert.deepEqual(events.slice(-4), released);
    assert.equal(retained, false);
    assert.deepEqual(said, Array(answers).fill(stopping(name!)));
    // The harness has checked the result of a session that gave one.
    assert.equal(failure instanceof DockerInterrupted, outcome === 'is interrupted');
    assert.equal(failure === undefined, outcome === 'keeps its result');
  },
);
Then('the host stops waiting, names what remains and how to remove it, and gives no result', function () {
  const { failure, events, retained, removable, said, name, root, interrupted } = stored<Ended>(
    this,
    'ended',
  );
  assert.ok(!events.includes('release') && retained && removable);
  assert.deepEqual(said, [remains('INTERRUPTED', { name, root })]);
  // A receipt says that the container was removed: neither a completed session nor a stopped one may give one.
  assert.ok(failure instanceof Error);
  const { cause } = failure;
  assert.equal(
    cause instanceof Error ? cause.message : cause,
    interrupted ? 'DOCKER_INTERRUPTED' : undefined,
  );
});

Then('a third connection of the guest gets the answer of the host while two others wait', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dr-'));
  const path = join(directory, 'proxy.sock');
  const peers: net.Socket[] = [];
  const dial = async (text: string) => {
    const peer = net.connect(path);
    peers.push(peer);
    await once(peer, 'connect');
    peer.write(text);
    return peer;
  };
  const call =
    'POST /v1/responses HTTP/1.1\r\nhost: relay\r\nauthorization: Bearer run\r\ncontent-length: 2\r\n\r\n';
  const authorized: string[] = [];
  const proxy = {
    authorize: (_method: string, _path: string, token: string) => void authorized.push(token),
    relay: async () => assert.fail('no call is complete'),
    revoke: () => {},
  };
  try {
    await withResponsesHttp(proxy, 99, ({ port }) =>
      withDockerRelay(path, port, async () => {
        // The first call is being read, the second says nothing yet.
        await dial(call + '{');
        await dial('');
        while (authorized.length === 0) await setImmediate();
        const third = await dial(call + '{}');
        const [answer] = await Promise.race([once(third, 'data'), once(third, 'close')]);
        assert.match(String(answer), /^HTTP\/1\.1 429 /);
        for (const peer of peers) peer.destroy();
      }),
    );
  } finally {
    for (const peer of peers) peer.destroy();
    rmSync(directory, { recursive: true, force: true });
  }
});
