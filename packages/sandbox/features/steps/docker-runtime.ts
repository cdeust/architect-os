import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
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
import { promisify } from 'node:util';
import { withResponsesHttp } from '../../src/responses-http.js';
import { Given, stored, Then, When } from './helpers.js';
import { dockerCreateArguments, type DockerLaunch, type DockerRole } from '../../src/docker-contract.js';
import {
  DockerInterrupted,
  productionDockerHost,
  requireDockerHost,
  withDockerContainer,
  withDockerRelay,
  type DockerAssets,
  type DockerHost,
} from '../../src/docker-runtime.js';
import { removeDockerStage } from '../../src/docker-worktree.js';
import { imageId, inspect, policy } from './docker-contract.js';

const id = 'a0'.repeat(32);
const guestUid = 10001;
const signals = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const;
const mode = (path: string) => lstatSync(path).mode & 0o777;
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const image = { Id: imageId, RepoDigests: [policy.image], Architecture: policy.architecture, Os: 'linux' };
const initial = (launch: DockerLaunch) => ({
  ...inspect(launch),
  Id: id,
  State: { Running: false, ExitCode: 0 },
});
type Inspection = ReturnType<typeof initial>;

interface Trial {
  preflight?: DockerAssets['policy'];
  role?: DockerRole;
  modules?: string;
  local?: boolean;
  platform?: NodeJS.Platform;
  arch?: NodeJS.Architecture;
  uid?: number | null;
  prepare?: (work: string, assets: DockerAssets) => DockerAssets;
  missing?: 'docker' | 'python3';
  probe?: 'failure' | 'rootful' | 'signal' | 'wrong cgroup' | 'malformed';
  images?: unknown;
  created?: string | Error;
  before?: (valid: Inspection) => unknown;
  after?: (valid: Inspection) => unknown;
  attach?: boolean;
  interrupt?: (typeof signals)[number];
  stopped?: boolean;
  visible?: string;
  remaining?: string;
  useError?: unknown;
  releaseError?: unknown;
  /** The daemon never answers the removal; the operator sends this signal while it is awaited. */
  hung?: (typeof signals)[number];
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
  const interrupt = (sig: (typeof signals)[number]) => {
    const added = process.listeners(sig).filter((listener) => !original.get(sig)!.includes(listener));
    assert.equal(added.length, 1);
    added[0]!(sig);
  };
  const events: string[] = [];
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
        if (args[0] === 'ps' || args[0] === 'rm') {
          // The cleanup starts once the work was told to stop, whose signal does not end it.
          assert.equal(active?.aborted, true);
          assert.ok(signal);
          assert.equal(signal.aborted, false);
          assert.deepEqual(options, { cwd: '/', signal, killSignal: 'SIGKILL', maxBuffer: Infinity, env });
        } else if (trial.preflight) {
          assert.deepEqual(options, { cwd: '/', maxBuffer: Infinity, env });
        } else {
          assert.ok(signal);
          assert.equal(signal.aborted, false);
          assert.deepEqual(options, { cwd: '/', signal, killSignal: 'SIGKILL', maxBuffer: Infinity, env });
          active ??= signal;
          assert.equal(signal, active);
        }
        const output = (value: string) => ({ stdout: value + '\n' });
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
        switch (args[0]) {
          case 'info': {
            if (probeCount++ === 0) {
              events.push('security');
              assert.deepEqual(args, ['info', '--format', '{{json .SecurityOptions}}']);
              if (trial.probe === 'signal') interrupt('SIGINT');
              if (trial.probe === 'failure' || trial.probe === 'signal') throw Error('private daemon stderr');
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
            if (trial.created instanceof Error) throw trial.created;
            return output(trial.created ?? id);
          }
          case 'inspect': {
            assert.ok(launch);
            assert.deepEqual(args, ['inspect', id]);
            const before = inspectCount++ === 0;
            events.push(before ? 'before' : 'after');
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
            if (trial.hung) {
              const killed = once(signal!, 'abort').then(() => 'killed');
              interrupt(trial.hung);
              const end = await Promise.race([killed, delay(1000, 'still waiting', { ref: false })]);
              assert.equal(end, 'killed', 'the signal is swallowed: the host waits for the daemon');
              throw Error('private kill report');
            }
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
      assert.deepEqual(options, { cwd: '/', env, signal: active, killSignal: 'SIGKILL', stdio: 'pipe' });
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
    return { events, failure, name: launch?.name, retained: !!root && existsSync(root) };
  } finally {
    for (const sig of signals) {
      for (const listener of process.listeners(sig))
        if (!original.get(sig)!.includes(listener)) process.off(sig, listener);
    }
    if (root && existsSync(root)) removeDockerStage(root, process.getuid!());
    rmSync(parent, { recursive: true, force: true });
  }
}

const prepared = ['security', 'cgroup', 'image', 'install', 'create'];
const released = ['lookup', 'remove', 'confirmed', 'release'];
const completed = [...prepared, 'before', 'use', 'after'];

Then('Docker checks the host admission before touching a worktree or daemon', async () => {
  assert.deepEqual(productionDockerHost(), {
    platform: process.platform,
    arch: process.arch,
    getuid: process.getuid,
    exists: existsSync,
    exec: promisify(execFile),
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
    'SBX_WORKTREE_ENTRY',
  );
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
  for (const interrupt of signals) {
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
    'SBX_COMMAND_FAILED',
    'DOCKER_INSPECTION_REFUSED:network',
    'DOCKER_INSPECTION_REFUSED:limits,client',
  ])
    await sanitized(Error(code), Error(clean), clean, code);
  for (const unsafe of [
    Error('private DOCKER_FAILED'),
    Error('SBX_FAILED:private'),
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

Given('the Docker daemon does not answer the removal of a container after {}', function (work: string) {
  this.state['hungTrial'] = { stopped: work === 'a stopped session' } satisfies Trial;
});
When('the operator sends {string} during the cleanup', async function (signal: 'SIGTERM' | 'SIGINT') {
  const trial = stored<Trial>(this, 'hungTrial');
  this.state['cleanup'] = await exercise({ ...trial, hung: signal }, 'DOCKER_CLEANUP_INTERRUPTED');
});
Then(
  'the host stops waiting with "DOCKER_CLEANUP_INTERRUPTED", names {} and keeps the stage',
  function (named: string) {
    const { failure, events, retained } = stored<Awaited<ReturnType<typeof exercise>>>(this, 'cleanup');
    const { message, cause } = failure as Error;
    assert.equal(message, 'DOCKER_CLEANUP_INTERRUPTED');
    assert.equal((cause as Error | undefined)?.message ?? 'no other failure', named);
    assert.deepEqual(events.slice(-2), ['lookup', 'remove']);
    assert.ok(retained);
  },
);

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
