// All CLI calls, child streams and daemon observations belong to the fixture.
import assert from 'node:assert/strict';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { mock } from 'node:test';
import { accountHome } from '../../src/account-home.js';
import type { ArmPolicy, DockerContainer, DockerHost, PortableLaunch } from '../../src/docker-contract.js';
import { inspectPortableHost, portableAssets } from '../../src/docker-portable.js';
import { withDockerContainer, type DockerAssets } from '../../src/docker-runtime.js';
import { deltaBase } from '../../src/docker-worktree.js';
import type { MacImage } from '../../src/local-docker.js';
import { removalProgram } from '../../src/runtime-context.js';
import { imageId, policy, portableInspect } from './docker-contract.js';
import { create as boundRun } from './bound-run.js';
import { PKG, Then, type SandboxWorld } from './helpers.js';

function directory(world: SandboxWorld) {
  const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'dp-')));
  world.cleanups.push(() => fs.rmSync(root, { force: true, recursive: true }));
  return root;
}

const cli = '/opt/homebrew/bin/docker';
const mac: DockerHost = {
  platform: 'darwin',
  arch: 'arm64',
  getuid: () => 501,
  exists: () => assert.fail('unexpected client lookup'),
  ownedSocket: () => assert.fail('unexpected socket lookup'),
  exec: async () => assert.fail('unexpected client call'),
  spawn: () => assert.fail('unexpected client launch'),
  removeStage: () => assert.fail('unexpected stage'),
};
const image: MacImage = {
  imageId,
  engine: 'desktop',
  source: 'b'.repeat(40),
  kitSha256: 'c'.repeat(64),
  archiveSha256: 'a'.repeat(64),
};
const source = (name: string) => fs.readFileSync(join(PKG, name), 'utf8');
const kit = { guest: 'guest', bootstrap: 'bootstrap', install: 'install', delta: 'delta' };
const assets = { ...kit, image, policy: JSON.parse(source('docker/arm64.json')) as ArmPolicy };
const unexpectedGuest = () => assert.fail('unexpected guest');

Then(
  'Docker rejects a Mac with rootless assets and Linux with a portable image before probing either daemon',
  async function () {
    const work = directory(this);
    const rootless = { ...kit, policy, archive: 'archive' };
    const linux: DockerHost = { ...mac, platform: 'linux', arch: 'x64', getuid: () => 0 };
    const launch = (host: DockerHost, files: DockerAssets, path = work) =>
      withDockerContainer(path, 'build', files, 0, unexpectedGuest, host);
    await assert.rejects(launch(mac, rootless), { message: 'DOCKER_ARM64_IMAGE_REQUIRED' });
    await assert.rejects(launch(linux, assets), { message: 'DOCKER_PLATFORM_UNSUPPORTED' });
    await assert.rejects(launch(linux, rootless), { message: 'DOCKER_HOST_UID' });
    const alias = join(work, 'alias');
    fs.symlinkSync(work, alias);
    await assert.rejects(launch(mac, assets, alias), { message: 'DOCKER_WORKTREE' });
    await simulatedRun(this, async () => {
      await assert.rejects(launch(mac, assets, process.env.ARCHITECT_OS_RUNTIME_ROOT!), {
        message: 'DOCKER_HOST_ASSET_IN_WORKTREE',
      });
    });
    assert.throws(() => portableAssets(undefined, source), { message: 'DOCKER_ARM64_IMAGE_MISMATCH' });
  },
);

const daemon = {
  Architecture: 'arm64',
  OSType: 'linux',
  CgroupVersion: '2',
  CgroupDriver: 'cgroupfs',
  SecurityOptions: ['name=other', 'name=seccomp,profile=builtin'],
  MemoryLimit: true,
  SwapLimit: true,
  CpuCfsQuota: true,
  PidsLimit: true,
};
const labels = {
  'org.architect-os.kit': image.kitSha256,
  'org.opencontainers.image.revision': image.source,
};
const config = { User: '10001:10001', Env: ['LANG=C'], Labels: labels };
const observed = { Id: imageId, Architecture: 'arm64', Os: 'linux', Config: config };
const socket = (engine: MacImage['engine']) => {
  if (engine === 'lima') return join(process.env.ARCHITECT_OS_RUNTIME_ROOT!, 'lima/vm/sock/docker.sock');
  return join(accountHome(), engine === 'colima' ? '.colima/default/docker.sock' : '.docker/run/docker.sock');
};
const environment = (engine: MacImage['engine']) => ({
  PATH: '/usr/bin:/bin',
  DOCKER_HOST: 'unix://' + socket(engine),
  DOCKER_CONFIG: join(process.env.ARCHITECT_OS_RUN_DIR!, 'config/docker'),
});
const ok = (result: unknown) => ({
  code: 0,
  stdout: (typeof result === 'string' ? result : JSON.stringify(result)) + '\n',
});
function client(engine: MacImage['engine'], docker = cli): DockerHost {
  return {
    ...mac,
    exists: (file) => file === docker,
    ownedSocket: (path, uid) => {
      assert.equal(path, socket(engine));
      assert.equal(uid, 501);
      return true;
    },
  };
}

Then(
  'the portable Docker probe uses only the chosen local socket, the admitted configuration and the requested signal',
  async () => {
    for (const [engine, docker] of [
      ['desktop', '/Applications/Docker.app/Contents/Resources/bin/docker'],
      ['colima', '/usr/local/bin/docker'],
      ['lima', cli],
    ] as const) {
      for (const signal of [undefined, new AbortController().signal]) {
        const calls: (readonly string[])[] = [];
        const env = environment(engine);
        const connected = await inspectPortableHost(
          { ...image, engine },
          {
            ...client(engine, docker),
            exec: async (file, args, options) => {
              assert.equal(file, docker);
              assert.deepEqual(options, { cwd: '/', env, ...(signal ? { signal } : {}) });
              assert.equal(options.signal, signal);
              calls.push(args);
              return ok(args[0] === 'info' ? daemon : [observed]);
            },
          },
          signal,
        );
        assert.equal(connected.docker, docker);
        assert.deepEqual(connected.env, env);
        assert.deepEqual(connected.imageEnv, config.Env);
        assert.deepEqual(calls, [
          ['info', '--format', '{{json .}}'],
          ['image', 'inspect', imageId],
        ]);
      }
    }
  },
);

Then(
  'the portable Docker probe refuses unsupported hosts, missing commands and inconsistent daemon or image facts',
  async () => {
    const binding = process.env.ARCHITECT_OS_ADMISSION_BINDING!;
    const exit = mock.method(process, 'exit', () => {
      throw Error('admission refused');
    });
    const stderr = mock.method(process.stderr, 'write', () => true);
    try {
      delete process.env.ARCHITECT_OS_ADMISSION_BINDING;
      const refused = { message: 'admission refused' };
      await assert.rejects(inspectPortableHost(image, mac), refused);
      await assert.rejects(withDockerContainer('', 'build', assets, 0, unexpectedGuest, mac), refused);
      const exits = exit.mock.calls.map((call) => call.arguments);
      assert.deepEqual(exits, [[2], [2]]);
    } finally {
      process.env.ARCHITECT_OS_ADMISSION_BINDING = binding;
      stderr.mock.restore();
      exit.mock.restore();
    }
    for (const host of [
      { ...mac, platform: 'linux' as const },
      { ...mac, getuid: undefined },
      { ...mac, getuid: () => 0 },
      { ...mac, getuid: () => -1 },
      { ...mac, getuid: () => Number.NaN },
    ])
      await assert.rejects(inspectPortableHost(image, host), { message: 'DOCKER_PLATFORM_UNSUPPORTED' });
    await assert.rejects(inspectPortableHost(image, { ...mac, exists: () => false }), {
      message: 'DOCKER_CLI_REQUIRED',
    });
    const host = client(image.engine);
    await assert.rejects(
      inspectPortableHost(image, { ...host, exec: async () => ({ code: 1, stdout: '{}' }) }),
      { message: 'DOCKER_COMMAND_FAILED' },
    );
    for (const bad of [
      { OSType: 'darwin' },
      { CgroupVersion: '1' },
      { CgroupDriver: 'none' },
      { MemoryLimit: false },
      { SwapLimit: false },
      { CpuCfsQuota: false },
      { PidsLimit: false },
      { SecurityOptions: ['othername=seccomp'] },
      { SecurityOptions: ['name=seccompX'] },
      { SecurityOptions: ['name=seccomp'] },
      { SecurityOptions: ['name=seccomp,profile=unconfined'] },
      { SecurityOptions: ['name=seccomp,profile=builtin,profile=unconfined'] },
      { SecurityOptions: ['name=seccomp,profile=builtin', 'name=seccomp,profile=unconfined'] },
      { SecurityOptions: ['name=seccomp,profile=unconfined', 'name=seccomp,profile=builtin'] },
    ]) {
      await assert.rejects(
        inspectPortableHost(image, { ...host, exec: async () => ok({ ...daemon, ...bad }) }),
        { message: 'DOCKER_ARM64_DAEMON_REQUIRED' },
      );
    }
    for (const changed of [
      { Id: 'another' },
      ...Object.keys(labels).map((key) => ({
        Config: { ...config, Labels: { ...labels, [key]: 'other' } },
      })),
    ]) {
      await assert.rejects(
        inspectPortableHost(image, {
          ...host,
          exec: async (_, args) => ok(args[0] === 'info' ? daemon : [{ ...observed, ...changed }]),
        }),
        { message: 'DOCKER_ARM64_IMAGE_MISMATCH' },
      );
    }
  },
);

// Failed cleanup deliberately retains a recovery program. Give it a disposable run of its own.
export async function simulatedRun<T>(world: SandboxWorld, play: (run: string) => Promise<T>) {
  const { env, run } = boundRun(directory(world), 'rAb9cX4');
  const previous = Object.entries(env).map(([key]) => [key, process.env[key]] as const);
  try {
    Object.assign(process.env, env);
    return await play(run);
  } finally {
    for (const [key, old] of previous) {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    }
  }
}

function inspect(launch: PortableLaunch, id: string, ended: boolean, fault: string) {
  const data = portableInspect(launch);
  const state = {
    ...data.State,
    ExitCode: ended && fault === 'unexpected exit' ? 1 : 0,
    Status: ended ? 'exited' : fault === 'running before attachment' ? 'running' : 'created',
  };
  if (fault === 'altered network') data.HostConfig.NetworkMode = 'bridge';
  if (fault === 'wrong mount') data.Mounts[0]!.Source = '/';
  data.Config.Env = fault === 'changed environment' ? [] : config.Env;
  const entry = { ...data, Id: id, State: state };
  const invalid: Record<string, unknown> = {
    'invalid list': { 0: entry, length: 1 },
    'duplicate entry': [entry, entry],
    'missing entry': [null],
    'wrong id': [{ ...entry, Id: id + '0' }],
    'missing mounts': [{ ...entry, Mounts: undefined }],
    'empty mounts': [{ ...entry, Mounts: [] }],
    'missing configuration': [{ ...entry, Config: undefined }],
    'missing state': [{ ...entry, State: undefined }],
  };
  return invalid[fault] ?? [entry];
}

function seedProcess(base: string, fault: string, closed: (signal: string | undefined) => void) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const emitter = new EventEmitter();
  let finished = false;
  const close = () => {
    if (finished) return;
    finished = true;
    stdout.end();
    queueMicrotask(() => emitter.emit('close', fault === 'failed process' ? 1 : 0));
  };
  if (fault === 'broken input') stdin.destroy();
  stdin.on('data', (bytes: Buffer) => {
    assert.equal(bytes.toString(), JSON.stringify({ end: base }) + '\n');
    const line =
      JSON.stringify({ kind: 'seeded', sha256: fault === 'rejected receipt' ? 'other' : base }) + '\n';
    if (fault !== 'missing receipt') stdout.write(line);
    if (fault === 'duplicate receipt') stdout.write(line);
    close();
  });
  return Object.assign(emitter, {
    stdin,
    stdout,
    stderr,
    kill: (signal: string) => {
      assert.equal(stdin.writableEnded, fault !== 'broken input');
      assert.equal(stdin.destroyed, true);
      assert.equal(stderr.readableFlowing, true);
      assert(stdin.listenerCount('error') > 0);
      closed(signal);
      close();
      return true;
    },
  }) as unknown as ChildProcessWithoutNullStreams;
}

function checkRecovery(program: string, name: string, volume: string) {
  const text = fs.readFileSync(program, 'utf8');
  const env = environment('desktop');
  const quote = (path: string) => "'" + path.replaceAll("'", "'\\''") + "'";
  const call =
    'env -i PATH=/usr/bin:/bin DOCKER_HOST=' +
    quote(env.DOCKER_HOST) +
    ' DOCKER_CONFIG=' +
    quote(env.DOCKER_CONFIG) +
    ' ' +
    cli;
  const lines = text.split('\n');
  assert.equal(lines.shift(), 'set -e');
  for (const instance of [name, name + '-seed']) {
    assert.equal(lines.shift(), 'present=$(' + call + ' ps -aq --filter name=^/' + instance + '$)');
    assert.equal(lines.shift(), 'if [ -n "$present" ]; then ' + call + ' rm --force ' + instance + '; fi');
  }
  assert.deepEqual(lines, [
    'present=$(' + call + ' volume ls -q --filter name=^' + volume + '$)',
    'if [ -n "$present" ]; then ' + call + ' volume rm ' + volume + '; fi',
    'rm ' + quote(program),
    '',
  ]);
}

Then(
  'the simulated portable Docker launch handles {string} with {string} and checks what remains',
  async function (fault: string, result: string) {
    const work = directory(this);
    const base = deltaBase(work);
    await simulatedRun(this, async (run) => {
      if (fault === 'successful build') fs.mkdirSync(join(run, 'removal'));
      const id = 'a'.repeat(64);
      let name = '',
        volume = '',
        program = '',
        seedKilled: string | undefined;
      let active: PortableLaunch | undefined, session: AbortSignal | undefined;
      let mounted = false,
        ended = false,
        played = false;
      const commands: (readonly string[])[] = [];
      const host: DockerHost = {
        ...client(image.engine),
        exec: async (file, args, options) => {
          assert.equal(file, cli);
          assert.equal(options.cwd, '/');
          assert.deepEqual(options.env, environment('desktop'));
          if (args[0] === 'info') return ok(daemon);
          if (args[0] === 'image') return ok([observed]);
          assert(options.signal);
          assert.equal(options.signal.aborted, false);
          commands.push(args);
          switch (args[0]) {
            case 'volume': {
              if (args[1] === 'create') {
                session = options.signal;
                volume = args.at(-1)!;
                assert.match(volume, /^aos-docker-[a-f0-9-]{36}-work$/);
                assert.deepEqual(args, ['volume', 'create', '--driver', 'local', volume]);
                name = volume.slice(0, -'-work'.length);
                program = removalProgram(run, name);
                checkRecovery(program, name, volume);
                mounted = fault !== 'missing volume';
                return ok(!mounted ? '' : fault === 'wrong volume name' ? 'other' : volume);
              }
              if (args[1] === 'inspect') {
                assert.deepEqual(args, ['volume', 'inspect', volume]);
                assert.equal(options.signal, session);
                return ok([
                  {
                    Name: volume,
                    Driver: fault === 'nonlocal volume' ? 'other' : 'local',
                    Scope: fault === 'unexpected volume scope' ? 'global' : 'local',
                    Mountpoint:
                      fault === 'relative mountpoint'
                        ? 'relative'
                        : '/var/lib/docker/volumes/' + volume + '/_data',
                    Options: null,
                  },
                ]);
              }
              assert(session?.aborted);
              if (args[1] === 'ls') {
                assert.deepEqual(args, ['volume', 'ls', '-q', '--filter', 'name=^' + volume + '$']);
                if (mounted && fault !== 'refused volume removal') assert.equal(fault, 'wrong volume name');
                return ok(mounted ? volume : '');
              }
              assert.deepEqual(args, ['volume', 'rm', volume]);
              assert(mounted && !active);
              mounted = fault === 'refused volume removal';
              return ok(volume);
            }
            case 'create': {
              assert(!active && mounted);
              if (fault === 'uncreated guest') return { code: 1, stdout: '' };
              const role = args[2]!.endsWith('-seed') ? 'seed' : 'build';
              assert.equal(args[2], role === 'seed' ? name + '-seed' : name);
              assert.equal(options.signal, session);
              active = { name: args[2]!, role, volume, policy: assets.policy, imageId };
              ended = false;
              return ok(
                fault === 'prefixed id'
                  ? 'x' + id
                  : ['suffixed id', 'refused container removal', 'refused volume removal'].includes(fault)
                    ? id + 'x'
                    : id,
              );
            }
            case 'inspect':
              assert(active);
              assert.deepEqual(args, ['inspect', id]);
              assert.equal(options.signal === session, !ended);
              return ok(inspect(active, id, ended, fault));
            case 'ps': {
              assert(session?.aborted);
              const sessionName = played ? name : name + '-seed';
              assert.deepEqual(args, ['ps', '-aq', '--filter', 'name=^/' + sessionName + '$']);
              return ok(active ? id : '');
            }
            case 'rm':
              assert(active);
              assert.deepEqual(args, session?.aborted ? ['rm', '--force', active.name] : ['rm', id]);
              if (fault !== 'refused container removal') active = undefined;
              return ok(id);
            default:
              return assert.fail('unexpected client operation');
          }
        },
        spawn: (file, args, options) => {
          assert.equal(file, cli);
          assert.deepEqual(args, ['start', '--attach', '--interactive', id]);
          assert.deepEqual(options, {
            cwd: '/',
            env: environment('desktop'),
            signal: session,
            killSignal: 'SIGKILL',
            detached: true,
            stdio: 'pipe',
          });
          assert.equal(active?.role, 'seed');
          return seedProcess(base, fault, (signal) => {
            seedKilled = signal;
            ended = true;
          });
        },
      };
      const build = async (guest: DockerContainer) => {
        played = true;
        assert.equal(guest.name, name);
        assert.equal(guest.baseSha256, base);
        assert.equal(guest.signal, session);
        assert.equal(guest.uid, 10001);
        if (fault === 'cancelled build') guest.stop();
        ended = true;
        return 'finished';
      };
      const start = () => withDockerContainer(work, 'build', assets, 0, build, host);

      const messages: string[] = [];
      const published = mock.method(fs, 'renameSync');
      const write = fs.writeSync;
      const captured = mock.method(fs, 'writeSync', (...args: Parameters<typeof write>) => {
        if (args[0] !== 2) return write(...args);
        messages.push(String(args[1]));
        return 0;
      });
      syncBuiltinESMExports();
      try {
        if (result === 'accepted') assert.deepEqual(await start(), { name, base, result: 'finished' });
        else await assert.rejects(start(), result === 'ZodError' ? { name: result } : { message: result });
      } finally {
        captured.mock.restore();
        published.mock.restore();
        syncBuiltinESMExports();
      }
      assert.deepEqual(
        published.mock.calls.map((call) => call.arguments),
        [[program + '.next', program]],
      );
      if (fault === 'cancelled build')
        assert.equal(commands.filter(([verb]) => verb === 'inspect').length, 3);
      assert.equal(played, fault === 'cancelled build' || result === 'accepted');
      if (played || seedKilled !== undefined) assert.equal(seedKilled, 'SIGKILL');
      const retained = result === 'DOCKER_CLEANUP_INCOMPLETE';
      assert.equal(fs.existsSync(program), retained);
      assert.equal(Boolean(active), fault === 'refused container removal');
      assert.equal(mounted, retained);
      if (retained) {
        assert.equal(messages.length, 1);
        assert(
          messages[0]!.includes('DOCKER_CLEANUP_FAILED: container ' + name + ' or private volume ' + volume),
        );
        assert(messages[0]!.includes('sh '));
        assert(messages[0]!.includes(program));
      } else {
        assert.deepEqual(messages, []);
        assert.deepEqual(commands.at(-1), ['volume', 'ls', '-q', '--filter', 'name=^' + volume + '$']);
      }
    });
  },
);
