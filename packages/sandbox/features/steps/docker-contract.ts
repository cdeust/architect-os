import assert from 'node:assert/strict';
import {
  readFileSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  statSync,
  chmodSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createServer, connect, Socket } from 'node:net';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { Then, type DataTable } from '@cucumber/cucumber';
import {
  armPolicySchema,
  dockerPolicySchema,
  dockerMounts,
  dockerCreateArguments,
  requireDockerInspection,
  dockerRootless,
  portableCreateArguments,
  requirePortableInspection,
  type DockerLaunch,
  type DockerPolicy,
  type PortableLaunch,
} from '../../src/docker-contract.js';
import { applyDockerDelta, removeDockerStage, stageDockerWorktree } from '../../src/docker-worktree.js';
import { withDockerRelay } from '../../src/docker-runtime.js';

export const policy: DockerPolicy = JSON.parse(
  readFileSync(new URL('../../docker/isolation.json', import.meta.url), 'utf8'),
);

Then('the guest checks the signed snapshots before installing the pinned packages', function () {
  const recipe = readFileSync(new URL('../../docker/arm64.dockerfile', import.meta.url), 'utf8');
  const install = recipe.split('apt-get install -y --no-install-recommends ');
  assert.equal(install.length, 2);
  const before = install[0]!;
  assert.ok(before.includes('Dir::Etc::sourceparts "-";'));
  assert.ok(before.includes('apt-get update --error-on=any'));
  assert.ok(before.includes('sha256sum --check --strict -'));
  const sources = before.split('\n').filter((line) => line.trimStart().startsWith("'deb "));
  assert.equal(sources.length, 2);
  for (const archive of ['debian', 'debian-security']) {
    const suite = archive.replace('debian', 'bookworm');
    const url = `https://snapshot.debian.org/archive/${archive}/`;
    const source = sources.find((line) => line.includes(url));
    assert.ok(source && source.includes('signed-by=/usr/share/keyrings/debian-archive-keyring.gpg'));
    const stamp = source.split(url)[1]!.split('/')[0]!;
    assert.match(stamp, /^\d{8}T\d{6}Z$/);
    assert.ok(source.includes(`${url}${stamp}/ ${suite} main'`));
    const index = `snapshot.debian.org_archive_${archive}_${stamp}_dists_${suite}_InRelease`;
    const pin = before.split('\n').find((line) => line.includes(index));
    assert.match(pin?.trim().split('  ')[0] ?? '', /^'[a-f0-9]{64}$/);
  }
  const packages = install[1]!.split('\\')[0]!.trim().split(/\s+/);
  assert.deepEqual(
    packages.map((pkg) => pkg.split('=')[0]),
    ['python3', 'findutils', 'git'],
  );
  for (const pkg of packages) assert.match(pkg, /^[a-z0-9-]+=[0-9][a-zA-Z0-9:.+~-]*$/);
});

const launch = (role: 'build' | 'review'): DockerLaunch => ({
  role,
  name: 'aos-docker-' + 'a'.repeat(36),
  workspace: '/stage/work',
  kit: '/stage/kit',
  guest: '/stage/entry.py',
  socket: '/stage/proxy.sock',
  empty: '/stage/empty',
  reservedSources: {
    '.git': '/stage/work/.git',
    '.claude': '/stage/work/.claude',
    '.codex': '/stage/empty',
    steps: '/stage/work/steps',
    reflection: '/stage/work/reflection',
  },
  uid: 10001,
  gid: 10002,
  policy,
});
export const imageId = 'sha256:' + 'd'.repeat(64);

// Model the daemon independently of the adapter that builds and verifies the bind list.
function expectedMounts(config: DockerLaunch) {
  const mounts = [
    { source: config.workspace, target: '/workspace', readOnly: config.role === 'review' },
    { source: config.kit, target: '/opt/aos-builder', readOnly: true },
    { source: config.guest, target: '/opt/aos-guest.py', readOnly: true },
    { source: config.socket, target: '/run/aos-responses.sock', readOnly: true },
  ];
  if (config.dependencies)
    mounts.push({ source: config.dependencies, target: '/workspace/node_modules', readOnly: true });
  if (config.role === 'build')
    for (const name of ['.git', '.claude', '.codex', 'steps', 'reflection'] as const)
      mounts.push({ source: config.reservedSources[name], target: '/workspace/' + name, readOnly: true });
  return mounts;
}

export const inspect = (config: DockerLaunch) => {
  const mounts = expectedMounts(config);
  return {
    Image: imageId,
    Name: '/' + config.name,
    State: { Running: false },
    Config: {
      Image: config.policy.image,
      User: `${config.uid}:${config.gid}`,
      Entrypoint: ['/usr/bin/python3'],
      Cmd: ['-I', '/opt/aos-guest.py', config.role, String(config.uid), String(config.gid)],
      WorkingDir: '/workspace',
      OpenStdin: true,
      Tty: false,
    },
    HostConfig: {
      Privileged: false,
      ReadonlyRootfs: true,
      CapDrop: ['ALL'],
      CapAdd: [] as string[],
      SecurityOpt: ['no-new-privileges', 'apparmor=unconfined'],
      PidMode: '',
      IpcMode: 'none',
      CgroupnsMode: 'private',
      UsernsMode: '',
      Init: true,
      LogConfig: { Type: 'none' },
      NetworkMode: 'none',
      PublishAllPorts: false,
      PortBindings: {},
      Memory: config.policy.memoryBytes,
      MemorySwap: config.policy.memoryBytes,
      NanoCpus: config.policy.nanoCpus,
      PidsLimit: config.policy.pidsLimit,
      Tmpfs: { '/tmp': `rw,nosuid,nodev,size=${config.policy.tmpBytes}` },
      Mounts: mounts.map((m) => ({
        Type: 'bind',
        Source: m.source,
        Target: m.target,
        ReadOnly: m.readOnly,
        BindOptions: { NonRecursive: true, Propagation: 'rprivate' },
      })),
    },
    Mounts: mounts.map((m) => ({
      Type: 'bind',
      Source: m.source,
      Destination: m.target,
      RW: !m.readOnly,
      Propagation: 'rprivate',
    })),
    NetworkSettings: { Networks: { none: {} } },
  };
};
// A portable guest has one daemon-owned volume. It never inherits the Linux controller's bind list.
export function portableInspect(config: PortableLaunch) {
  const { role, imageId, volume, policy } = config;
  const common = inspect(launch(role === 'seed' ? 'build' : role));
  const masks: Record<string, string> = {};
  if (role === 'build')
    for (const part of ['.git', '.claude', '.codex', 'steps', 'reflection'])
      masks['/workspace/' + part] = 'ro,nosuid,nodev,noexec';
  return {
    ...common,
    Id: '',
    Image: imageId,
    Name: '/' + config.name,
    State: { Running: false, ExitCode: 0 },
    Config: {
      ...common.Config,
      Env: [] as string[],
      Image: imageId,
      User: '10001:10001',
      Cmd: ['-I', '-B', '/opt/aos-builder/portable.py', role, '10001', '10001'],
    },
    HostConfig: {
      ...common.HostConfig,
      Init: false,
      SecurityOpt: ['no-new-privileges'],
      Memory: policy.memoryBytes,
      MemorySwap: policy.memoryBytes,
      NanoCpus: policy.nanoCpus,
      PidsLimit: policy.pidsLimit,
      Tmpfs: { '/tmp': `rw,nosuid,nodev,size=${policy.tmpBytes}`, ...masks },
      Mounts: [
        {
          Type: 'volume',
          Source: volume,
          Target: '/workspace',
          ReadOnly: role === 'review',
          VolumeOptions: {},
        },
      ],
    },
    Mounts: [
      {
        Type: 'volume',
        Name: volume,
        Source: '/var/lib/docker/volumes/' + volume + '/_data',
        Driver: 'local',
        Destination: '/workspace',
        RW: role !== 'review',
        Propagation: '',
      },
    ],
  };
}
Then('Docker requires complete asset identifiers and an explicit rootless capability', () => {
  assert.deepEqual(dockerPolicySchema.parse(policy), policy);
  for (const key of ['image', 'archive', 'archiveSha512', 'clientSha256'] as const) {
    for (const invalid of ['x' + policy[key], policy[key] + 'x'])
      assert.equal(dockerPolicySchema.safeParse({ ...policy, [key]: invalid }).success, false, key);
  }
  assert.ok(dockerRootless(['name=seccomp,profile=builtin', 'name=rootless'], 'systemd/2'));
  assert.ok(dockerRootless(['name=rootless,version=1'], 'systemd/2'));
  for (const options of [
    'name=rootless',
    ['name=seccomp'],
    ['xname=rootless'],
    ['name=rootlessX'],
    [['name=rootless']],
  ])
    assert.equal(dockerRootless(options, 'systemd/2'), false);
  assert.equal(dockerRootless(['name=rootless'], 'systemd/1'), false);
});

Then('Docker refuses invalid launch identities and overlapping or redirected mounts', () => {
  const cfg = launch('build');
  const invalid = (change: Partial<DockerLaunch>, message = 'DOCKER_LAUNCH_INVALID') =>
    assert.throws(() => dockerCreateArguments({ ...cfg, ...change }), { message }, JSON.stringify(change));
  for (const name of ['x' + cfg.name, cfg.name + 'x']) invalid({ name });
  for (const id of [0, 1.5]) {
    invalid({ uid: id });
    invalid({ gid: id });
  }
  invalid({ role: 'admin' as DockerLaunch['role'] });
  for (const kit of [
    'relative',
    '/stage/folder/../kit',
    '/stage/bad,kit',
    '/stage/bad:kit',
    '/stage/bad"kit',
    '/stage/bad\0kit',
    '/stage/bad\rkit',
    '/stage/bad\nkit',
    cfg.workspace + '/kit',
    cfg.socket,
    cfg.empty + '/kit',
  ])
    invalid({ kit });
  for (const dependencies of [
    '',
    'relative',
    cfg.workspace + '/node_modules',
    cfg.kit,
    cfg.kit + '/node_modules',
    '/stage',
  ])
    invalid({ dependencies });
  invalid({ kit: '/outside', guest: '/outside/' });
  invalid({ kit: '/stage', guest: '/other/entry', socket: '/other/proxy', empty: '/other/empty' });
  const selected = { ...cfg.reservedSources };
  invalid({ reservedSources: { ...selected, extra: '/stage/extra' } as DockerLaunch['reservedSources'] });
  invalid({ reservedSources: { ...selected, '.git': 'relative' } });
  for (const name of Object.keys(selected))
    invalid({ reservedSources: { ...selected, [name]: '/stage/other' } }, 'DOCKER_RESERVED_MOUNT_INVALID');
  invalid({ reservedSources: { ...selected, steps: cfg.empty } }, 'DOCKER_RESERVED_MOUNT_INVALID');
  // Sibling names sharing a prefix do not overlap. Either optional prompt directory may be absent.
  const allowed = {
    ...cfg,
    dependencies: cfg.kit + '-deps',
    reservedSources: {
      ...selected,
      '.claude': cfg.empty,
      '.codex': cfg.workspace + '/.codex',
    },
  };
  assert.deepEqual(dockerMounts(allowed), expectedMounts(allowed));
});

Then(
  'Docker confines the {string} role with and without a dependency mount',
  (role: DockerLaunch['role']) => {
    for (const dependencies of [undefined, '/project/node_modules']) {
      const cfg = { ...launch(role), dependencies };
      const mounts = expectedMounts(cfg);
      assert.deepEqual(dockerMounts(cfg), mounts);
      assert.deepEqual(dockerCreateArguments(cfg), [
        'create',
        '--name',
        cfg.name,
        '--platform',
        'linux/amd64',
        '--pull',
        'never',
        '--network',
        'none',
        '--read-only',
        '--cap-drop',
        'ALL',
        '--security-opt',
        'no-new-privileges',
        '--security-opt',
        'apparmor=unconfined',
        '--ipc',
        'none',
        '--cgroupns',
        'private',
        '--user',
        '10001:10002',
        '--pids-limit',
        String(policy.pidsLimit),
        '--memory',
        String(policy.memoryBytes),
        '--memory-swap',
        String(policy.memoryBytes),
        '--cpus',
        String(policy.nanoCpus / 1e9),
        '--init',
        '--log-driver',
        'none',
        '--interactive',
        '--tmpfs',
        '/tmp:rw,nosuid,nodev,size=' + policy.tmpBytes,
        '--workdir',
        '/workspace',
        ...mounts.flatMap(({ source, target, readOnly }) => [
          '--mount',
          [
            'type=bind',
            'source=' + source,
            'target=' + target,
            'bind-recursive=disabled',
            'bind-propagation=rprivate',
            ...(readOnly ? ['readonly'] : []),
          ].join(','),
        ]),
        '--entrypoint',
        '/usr/bin/python3',
        policy.image,
        '-I',
        '/opt/aos-guest.py',
        role,
        '10001',
        '10002',
      ]);
      const observed = inspect(cfg);
      observed.Mounts.reverse();
      requireDockerInspection(cfg, imageId, observed, true);
    }
  },
);

const refused = (facts: string) => ({ message: 'DOCKER_INSPECTION_REFUSED:' + facts });

Then('Docker verifies both the requested binds and each effective mount', () => {
  const cfg = launch('build');
  const got = inspect(cfg);
  const host = got.HostConfig;
  host.SecurityOpt[0] = 'no-new-privileges=true';
  Object.assign(host, { PidMode: null, UsernsMode: undefined, CapAdd: null });
  Reflect.deleteProperty(host.Mounts[0]!, 'ReadOnly');
  requireDockerInspection(cfg, imageId, got, true);
  requireDockerInspection(cfg, imageId, { ...got, NetworkSettings: undefined }, true);
  requireDockerInspection(cfg, imageId, { ...got, NetworkSettings: { Networks: null } }, true);
  const mountsRefused = () =>
    assert.throws(() => requireDockerInspection(cfg, imageId, got, true), refused('mounts'));
  Reflect.deleteProperty(host.Mounts[1]!, 'ReadOnly');
  mountsRefused();
  host.Mounts[1]!.ReadOnly = true;
  got.Mounts.push(got.Mounts[0]!);
  mountsRefused();
  got.Mounts.pop();
  host.Mounts.push(host.Mounts[0]!);
  mountsRefused();
  host.Mounts.pop();
  for (const id of ['x' + imageId, imageId + 'x'])
    assert.throws(() => requireDockerInspection(cfg, id, { ...got, Image: id }, true), refused('image'));
  assert.throws(() => requireDockerInspection(cfg, imageId, got, false), refused('process'));
  for (const raw of [null, 1, []])
    assert.throws(
      () => requireDockerInspection(cfg, imageId, raw, true),
      refused('image,network,process,mounts,limits,client'),
    );
});

function alterObservation(observed: Record<string, unknown>, field: string, value: string) {
  const path = field.split('.');
  const key = path.pop()!;
  let target = observed;
  for (const part of path) target = target[part] as Record<string, unknown>;
  target[key] = JSON.parse(value);
}
Then('Docker refuses these individual changes and reports the failed fact', (table: DataTable) => {
  const cfg = launch('build');
  for (const row of table.hashes()) {
    const observed = inspect(cfg);
    alterObservation(observed, row.field!, row.value!);
    assert.throws(() => requireDockerInspection(cfg, imageId, observed, true), refused(row.fact!), row.field);
  }
});

function portableLaunch(role: PortableLaunch['role']): PortableLaunch {
  const session = 'aos-docker-31679ec6-1fec-40e3-943c-e0028815bb06';
  return {
    name: session + (role === 'seed' ? '-seed' : ''),
    volume: session + '-work',
    role,
    imageId,
    policy: armPolicySchema.parse(
      JSON.parse(readFileSync(new URL('../../docker/arm64.json', import.meta.url), 'utf8')),
    ),
  };
}
Then('portable Docker confines the {string} role without host mounts', (role: PortableLaunch['role']) => {
  const cfg = portableLaunch(role);
  const observed = portableInspect(cfg);
  const host = observed.HostConfig;
  assert.deepEqual(portableCreateArguments(cfg), [
    'create',
    '--name',
    cfg.name,
    '--platform',
    'linux/arm64',
    '--pull',
    'never',
    '--network',
    'none',
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--ipc',
    'none',
    '--cgroupns',
    'private',
    '--user',
    '10001:10001',
    '--pids-limit',
    String(host.PidsLimit),
    '--memory',
    String(host.Memory),
    '--memory-swap',
    String(host.MemorySwap),
    '--cpus',
    String(host.NanoCpus / 1e9),
    '--init=false',
    '--log-driver',
    'none',
    '--interactive',
    ...Object.entries(host.Tmpfs).flatMap(([path, mode]) => ['--tmpfs', path + ':' + mode]),
    '--workdir',
    '/workspace',
    '--mount',
    'type=volume,source=' + cfg.volume + ',target=/workspace' + (role === 'review' ? ',readonly' : ''),
    '--entrypoint',
    '/usr/bin/python3',
    imageId,
    ...observed.Config.Cmd,
  ]);
  requirePortableInspection(cfg, observed);
  // The daemon may reorder the tmpfs map and omit default options.
  host.SecurityOpt[0] = 'no-new-privileges=true';
  const mount = host.Mounts[0]!;
  Reflect.deleteProperty(mount, 'VolumeOptions');
  if (role !== 'review') Reflect.deleteProperty(mount, 'ReadOnly');
  Object.assign(host, { Tmpfs: Object.fromEntries(Object.entries(host.Tmpfs).reverse()) });
  requirePortableInspection(cfg, observed);
  Object.assign(host, { VolumeDriver: 'local' });
  Object.assign(observed.Config, { Volumes: { '/workspace': {} } });
  requirePortableInspection(cfg, observed);
  if (role === 'review') {
    Reflect.deleteProperty(mount, 'ReadOnly');
    assert.throws(() => requirePortableInspection(cfg, observed), refused('mounts'));
  }
  for (const declared of [true, false]) {
    const changed = portableInspect(cfg);
    const target = declared ? changed.HostConfig : changed;
    Object.assign(target, { Mounts: { 0: target.Mounts[0], length: 1 } });
    assert.throws(() => requirePortableInspection(cfg, changed), refused('mounts'));
  }
  for (const path of Object.keys(host.Tmpfs)) {
    const changed = portableInspect(cfg);
    Reflect.deleteProperty(changed.HostConfig.Tmpfs, path);
    assert.throws(() => requirePortableInspection(cfg, changed), refused('mounts'), path);
  }
});

Then('portable Docker refuses substituted launch identities and non-ARM64 assets', () => {
  const cfg = portableLaunch('build');
  assert.equal(armPolicySchema.safeParse(policy).success, false);
  assert.equal(dockerPolicySchema.safeParse(cfg.policy).success, false);
  assert.equal(armPolicySchema.safeParse({ ...cfg.policy, archive: policy.archive }).success, false);
  for (const archive of ['x' + cfg.policy.archive, cfg.policy.archive + 'x'])
    assert.equal(armPolicySchema.safeParse({ ...cfg.policy, archive }).success, false);
  const bad: Partial<PortableLaunch>[] = [
    { name: cfg.name + '-seed' },
    { role: 'seed' },
    { role: 'other' as PortableLaunch['role'] },
    { volume: 'x' + cfg.volume },
    { volume: [cfg.volume] as unknown as string },
    { volume: 'aos-docker-' + 'b'.repeat(36) + '-work' },
    { volume: cfg.volume + ',volume-opt=device=/' },
    { imageId: 'guest:latest' },
    { imageId: 'x' + imageId },
    { imageId: [imageId] as unknown as string },
    { imageId: cfg.policy.image },
    { imageId: imageId + '0' },
  ];
  for (const change of bad) {
    const invalid = { ...cfg, ...change };
    const error = { message: 'DOCKER_LAUNCH_INVALID' };
    assert.throws(() => portableCreateArguments(invalid), error, JSON.stringify(change));
    assert.throws(
      () => requirePortableInspection(invalid, portableInspect(invalid)),
      error,
      JSON.stringify(change),
    );
  }
});
Then('portable Docker refuses each of these altered observations', (table: DataTable) => {
  for (const row of table.hashes()) {
    const cfg = portableLaunch(row.role as PortableLaunch['role']);
    const observed = portableInspect(cfg);
    alterObservation(observed, row.field!, row.value!);
    assert.throws(() => requirePortableInspection(cfg, observed), refused(row.fact!), row.field);
  }
});

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
Then(
  'the staged Docker delta fixture {string} never changes the original before host admission',
  (kind: string) => {
    const folder = mkdtempSync(join(tmpdir(), 'aos-docker-stage-fixture-')),
      original = join(folder, 'work'),
      stage = join(folder, 'stage');
    try {
      mkdirSync(original);
      writeFileSync(join(original, '.git'), 'gitdir: fixture');
      mkdirSync(join(original, 'steps'));
      mkdirSync(join(original, 'reflection'));
      writeFileSync(join(original, 'a.txt'), 'before');
      if (kind === 'symlink parent') symlinkSync(folder, join(original, 'bad'));
      const before = stageDockerWorktree(original, stage, false);
      writeFileSync(join(stage, 'a.txt'), 'after');
      writeFileSync(join(stage, 'b.txt'), 'new');
      assert.equal(readFileSync(join(original, 'a.txt'), 'utf8'), 'before');
      const source = new URL('../../docker/delta.py', import.meta.url).pathname;
      const py = spawnSync(
        'python3',
        [
          '-I',
          '-c',
          [
            'import importlib.util, pathlib, sys, json',
            "spec=importlib.util.spec_from_file_location('delta',sys.argv[1])",
            'd=importlib.util.module_from_spec(spec);spec.loader.exec_module(d)',
            'before,base=d.snapshot(pathlib.Path(sys.argv[2]))',
            'print(json.dumps(d.delta(pathlib.Path(sys.argv[3]),before,base)))',
          ].join('\n'),
          source,
          original,
          stage,
        ],
        { encoding: 'utf8' },
      );
      assert.equal(py.status, 0, py.stderr);
      const delta = JSON.parse(py.stdout);
      assert.equal(delta.base_sha256, before.sha256);
      if (kind === 'drift') writeFileSync(join(original, 'a.txt'), 'other');
      if (kind === 'protected path') delta.changes[0].path = 'steps/evidence';
      if (kind === 'traversal') delta.changes[0].path = '../outside';
      if (kind === 'bad digest') delta.changes[0].sha256 = digest('wrong');
      if (kind === 'symlink parent') delta.changes[0].path = 'bad/file';
      if (kind === 'valid') {
        const result = applyDockerDelta(original, before.sha256, delta);
        assert.equal(result.changes, 2);
        assert.equal(readFileSync(join(original, 'a.txt'), 'utf8'), 'after');
        assert.equal(readFileSync(join(original, 'b.txt'), 'utf8'), 'new');
      } else {
        const apply = () => applyDockerDelta(original, before.sha256, delta);
        if (kind === 'symlink parent') {
          assert.throws(apply, { message: 'DOCKER_DELTA_PATH' });
          assert.equal(existsSync(join(folder, 'file')), false);
        } else assert.throws(apply);
        assert.equal(readFileSync(join(original, 'a.txt'), 'utf8'), kind === 'drift' ? 'other' : 'before');
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  },
);
Then('the isolated Docker relay preserves a half-closed response and removes its socket', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aos-docker-relay-fixture-')),
    path = join(dir, 'relay.sock');
  const server = createServer({ allowHalfOpen: true });
  const read = async (socket: Socket) => {
    let text = '';
    socket.on('data', (chunk) => (text += String(chunk)));
    await once(socket, 'end');
    return text;
  };
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    await withDockerRelay(path, address.port, async () => {
      const incoming = once(server, 'connection');
      const client = connect({ path, allowHalfOpen: true });
      let upstream: Socket | undefined;
      try {
        const [[peer]] = await Promise.all([incoming, once(client, 'connect')]);
        assert.ok(peer instanceof Socket);
        upstream = peer;
        const reply = async () => {
          assert.equal(await read(peer), 'fixture');
          // Wait for the first write to flush, and observe any write failure until close.
          const closed = once(peer, 'close');
          peer.write('answer ', (error) => {
            if (!error) peer.end('tail');
          });
          await closed;
        };
        const exchange = Promise.all([read(client), reply()]);
        client.end('fixture');
        const [answer] = await exchange;
        assert.equal(answer, 'answer tail');
      } finally {
        client.destroy();
        upstream?.destroy();
      }
    });
    assert.throws(() => statSync(path), /ENOENT/);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

Then(
  'the guest relay delivers an answer that comes after a long silence and ends with its connection',
  () => {
    // The real relay runs with every duration it asks for divided by a hundred: a wait of one minute ends in 0.6 s,
    // before the answer that comes after 1.5 s. A relay that asks for no duration is unchanged.
    const program = [
      'import importlib.util, os, select, socket, sys, threading, time',
      "spec=importlib.util.spec_from_file_location('guest',sys.argv[1])",
      'g=importlib.util.module_from_spec(spec);spec.loader.exec_module(g)',
      'real=select.select',
      'def scaled(r,w,x,t=None): return real(r,w,x) if t is None else real(r,w,x,t/100)',
      'class Fast:',
      '    select=staticmethod(scaled)',
      'g.select=Fast',
      'wait=socket.socket.settimeout',
      'class Sock(socket.socket):',
      '    def settimeout(self,t): wait(self,t if t is None else t/100)',
      'g.socket.socket=Sock',
      "path=os.path.join(sys.argv[2],'s')",
      'g.SOCKET=path',
      'host=socket.socket(socket.AF_UNIX);host.bind(path);host.listen()',
      'def answer():',
      '    peer,_=host.accept()',
      '    assert peer.recv(100)==b"question"',
      '    time.sleep(1.5)',
      '    peer.sendall(b"answer");peer.close()',
      'threading.Thread(target=answer,daemon=True).start()',
      "with g.Server(('127.0.0.1',0),g.Relay) as relay:",
      '    threading.Thread(target=relay.serve_forever,daemon=True).start()',
      '    client=socket.create_connection(relay.server_address)',
      '    client.sendall(b"question")',
      '    got=b""',
      '    while part:=client.recv(100): got+=part',
      '    client.close()',
      '    relay.shutdown()',
      'print(got.decode())',
    ].join('\n');
    const dir = mkdtempSync(join(tmpdir(), 'aos-guest-relay-'));
    try {
      const guest = new URL('../../docker/codex-guest.py', import.meta.url).pathname;
      const run = spawnSync('python3', ['-I', '-B', '-c', program, guest, dir], { encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.stdout.trim(), 'answer');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

Then('the stopped private Docker stage can be removed without following a symlink', () => {
  const parent = mkdtempSync(join(tmpdir(), 'aos-docker-cleanup-fixture-'));
  const stage = join(parent, 'private');
  const outside = join(parent, 'original');
  mkdirSync(stage, { mode: 0o700 });
  mkdirSync(outside, { mode: 0o700 });
  writeFileSync(join(outside, 'witness'), 'original');
  mkdirSync(join(stage, 'kit'), { mode: 0o700 });
  writeFileSync(join(stage, 'kit', 'witness'), 'pinned');
  chmodSync(join(stage, 'kit'), 0o555);
  symlinkSync(outside, join(stage, 'elsewhere'));
  try {
    removeDockerStage(stage, process.getuid!());
    assert.equal(existsSync(stage), false);
    assert.equal(readFileSync(join(outside, 'witness'), 'utf8'), 'original');
    assert.equal(statSync(outside).mode & 0o777, 0o700);
  } finally {
    if (existsSync(join(stage, 'kit'))) chmodSync(join(stage, 'kit'), 0o700);
    rmSync(parent, { recursive: true, force: true });
  }
});

Then('guest-owned staging cleanup ignores protected mounts and symbolic links', () => {
  const parent = mkdtempSync(join(tmpdir(), 'aos-docker-guest-release-'));
  const stage = join(parent, 'stage'),
    original = join(parent, 'original');
  mkdirSync(stage, { mode: 0o700 });
  mkdirSync(original, { mode: 0o700 });
  mkdirSync(join(stage, 'nested'), { mode: 0o755 });
  mkdirSync(join(stage, 'steps'), { mode: 0o700 });
  chmodSync(join(stage, 'steps'), 0o555);
  symlinkSync(original, join(stage, 'link'));
  try {
    const source = new URL('../../docker/delta.py', import.meta.url).pathname;
    const py = spawnSync(
      'python3',
      [
        '-I',
        '-c',
        'import importlib.util, sys, os; from pathlib import Path; s=importlib.util.spec_from_file_location("delta",sys.argv[1]); d=importlib.util.module_from_spec(s); s.loader.exec_module(d); d.release_owned_directories(Path(sys.argv[2]),os.getuid())',
        source,
        stage,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(py.status, 0, py.stderr);
    assert.equal(statSync(join(stage, 'nested')).mode & 0o777, 0o777);
    assert.equal(statSync(join(stage, 'steps')).mode & 0o777, 0o555);
    assert.equal(statSync(original).mode & 0o777, 0o700);
    assert.equal(statSync(stage).mode & 0o777, 0o700);
  } finally {
    chmodSync(join(stage, 'steps'), 0o700);
    rmSync(parent, { recursive: true, force: true });
  }
});
