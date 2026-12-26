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
import { createServer, connect } from 'node:net';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { Then } from '@cucumber/cucumber';
import {
  dockerPolicySchema,
  dockerMounts,
  dockerCreateArguments,
  requireDockerInspection,
  dockerRootless,
  type DockerLaunch,
} from '../../src/docker-contract.js';
import { applyDockerDelta, removeDockerStage, stageDockerWorktree } from '../../src/docker-worktree.js';
import { withDockerRelay } from '../../src/docker-runtime.js';

const policy = dockerPolicySchema.parse(
  JSON.parse(readFileSync(new URL('../../docker/isolation.json', import.meta.url), 'utf8')),
);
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
  gid: 10001,
  policy,
});
const imageId = 'sha256:' + 'd'.repeat(64);
const inspect = (config: DockerLaunch) => {
  const mounts = dockerMounts(config);
  return {
    Image: imageId,
    Name: '/' + config.name,
    State: { Running: false },
    Config: {
      Image: policy.image,
      User: '10001:10001',
      Entrypoint: ['/usr/bin/python3'],
      Cmd: ['-I', '/opt/aos-guest.py', config.role, '10001', '10001'],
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
      Memory: policy.memoryBytes,
      MemorySwap: policy.memoryBytes,
      NanoCpus: policy.nanoCpus,
      PidsLimit: policy.pidsLimit,
      Tmpfs: { '/tmp': `rw,nosuid,nodev,size=${policy.tmpBytes}` },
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
Then(
  'the Docker inspection fixture {string} is admitted only with the exact rootless contract',
  (kind: string) => {
    const cfg = launch(kind === 'review' ? 'review' : 'build'),
      got = inspect(cfg);
    const changes: Record<string, () => void> = {
      'wrong image': () => {
        got.Image = 'sha256:' + 'e'.repeat(64);
      },
      network: () => {
        got.HostConfig.NetworkMode = 'bridge';
      },
      privileged: () => {
        got.HostConfig.Privileged = true;
      },
      'root writable': () => {
        got.HostConfig.ReadonlyRootfs = false;
      },
      capability: () => {
        got.HostConfig.CapAdd = ['NET_ADMIN'];
      },
      'mount writable': () => {
        got.Mounts[1]!.RW = true;
      },
      'recursive mount': () => {
        got.HostConfig.Mounts[0]!.BindOptions.NonRecursive = false;
      },
      memory: () => {
        got.HostConfig.Memory = 0;
      },
      'pid limit': () => {
        got.HostConfig.PidsLimit = 0;
      },
      'wrong command': () => {
        got.Config.Cmd = ['bash'];
      },
      'wrong uid': () => {
        got.Config.User = '0:0';
      },
      'log driver': () => {
        got.HostConfig.LogConfig.Type = 'json-file';
      },
      'outside network': () => {
        Object.assign(got.NetworkSettings.Networks, { bridge: {} });
      },
    };
    changes[kind]?.();
    if (kind === 'build' || kind === 'review') {
      requireDockerInspection(cfg, imageId, got, true);
      const args = dockerCreateArguments(cfg);
      assert.ok(args.includes('--network') && args.includes('none') && args.includes('--read-only'));
      assert.equal(args.includes('--privileged'), false);
      assert.equal(
        args.some((a) => a.includes('/var/run/docker.sock')),
        false,
      );
      assert.equal(dockerMounts(cfg)[0]!.readOnly, kind === 'review');
    } else
      assert.throws(
        () => requireDockerInspection(cfg, imageId, got, kind !== 'rootful'),
        /DOCKER_INSPECTION_REFUSED/,
      );
    assert.equal(dockerRootless(['name=seccomp,profile=builtin', 'name=rootless'], 'systemd/2'), true);
    assert.equal(dockerRootless(['name=seccomp,profile=builtin'], 'systemd/2'), false);
  },
);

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
      if (kind === 'symlink parent') {
        symlinkSync('/tmp', join(original, 'bad'));
        delta.changes[0].path = 'bad/file';
      }
      if (kind === 'valid') {
        const result = applyDockerDelta(original, before.sha256, delta);
        assert.equal(result.changes, 2);
        assert.equal(readFileSync(join(original, 'a.txt'), 'utf8'), 'after');
        assert.equal(readFileSync(join(original, 'b.txt'), 'utf8'), 'new');
      } else {
        assert.throws(() => applyDockerDelta(original, before.sha256, delta));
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
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    let input = '';
    socket.on('data', (chunk) => (input += String(chunk)));
    socket.on('end', () => {
      assert.equal(input, 'fixture');
      socket.write('answer ');
      setTimeout(() => socket.end('tail'), 20);
    });
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    await withDockerRelay(path, address.port, async () => {
      const client = connect({ path, allowHalfOpen: true });
      await once(client, 'connect');
      const chunks: Buffer[] = [];
      client.on('data', (bytes) => chunks.push(Buffer.from(bytes)));
      client.end('fixture');
      await once(client, 'end');
      assert.equal(Buffer.concat(chunks).toString(), 'answer tail');
      client.destroy();
    });
    assert.throws(() => statSync(path), /ENOENT/);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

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
