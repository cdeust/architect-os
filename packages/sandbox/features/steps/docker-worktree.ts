import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { mock } from 'node:test';
import { Then } from '@cucumber/cucumber';
import {
  applyDockerDelta,
  deltaBase,
  dockerDeltaSchema,
  removeDockerStage,
  sendDockerTree,
  stageDockerWorktree,
  type DockerDelta,
} from '../../src/docker-worktree.js';

const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const mode = (file: string) => fs.lstatSync(file).mode & 0o777;
const write = (path: string, data = Buffer.from('new'), executable = false) => ({
  op: 'write' as const,
  path,
  content: data.toString('base64'),
  sha256: digest(data),
  executable,
});
const remove = (path: string) => ({ op: 'remove' as const, path });
const delta = (base_sha256: string, ...changes: DockerDelta['changes']) => ({ base_sha256, changes });

function withProject(check: (root: string, stage: string) => void) {
  const parent = fs.mkdtempSync(join(tmpdir(), 'dc-work-'));
  const root = join(parent, 'project');
  // Cleanup also has to work after a partial copy or a deliberately refused stage.
  function unseal(path: string) {
    if (!fs.lstatSync(path).isDirectory()) return;
    fs.chmodSync(path, 0o700);
    for (const name of fs.readdirSync(path)) unseal(join(path, name));
  }
  try {
    fs.mkdirSync(root);
    fs.writeFileSync(join(root, '.git'), 'gitdir: fixture');
    fs.mkdirSync(join(root, 'reflection'));
    fs.mkdirSync(join(root, 'steps'));
    check(root, join(parent, 'stage'));
  } finally {
    unseal(parent);
    fs.rmSync(parent, { recursive: true });
  }
}

// Only replace a filesystem boundary during the synchronous operation that needs it.
function observing<T>(methods: { mock: { restore(): void } }[], check: () => T): T {
  syncBuiltinESMExports();
  try {
    return check();
  } finally {
    for (const method of methods) method.mock.restore();
    syncBuiltinESMExports();
  }
}

Then('Docker stages the source tree with empty placeholders for all five reserved paths', () => {
  for (const review of [false, true])
    withProject((root, stage) => {
      const data = Buffer.from([0, 0xff, 1]);
      fs.writeFileSync(join(root, 'a.txt'), data);
      fs.chmodSync(join(root, 'a.txt'), 0o640);
      fs.mkdirSync(join(root, 'a'));
      fs.mkdirSync(join(root, 'a', 'steps'));
      fs.writeFileSync(join(root, 'a', 'steps', 'run'), 'script');
      fs.chmodSync(join(root, 'a', 'steps', 'run'), 0o710);
      fs.symlinkSync('a.txt', join(root, '☃'));
      for (const directory of [root, join(root, 'a')]) {
        fs.mkdirSync(join(directory, 'node_modules'));
        fs.writeFileSync(join(directory, 'node_modules', 'dependency'), 'not staged');
      }
      fs.mkdirSync(join(root, 'steps', 'nested'));
      fs.writeFileSync(join(root, 'steps', 'nested', 'check'), 'protected');
      fs.chmodSync(join(root, 'steps', 'nested', 'check'), 0o710);
      for (const name of ['.claude', '.codex', 'reflection']) {
        fs.mkdirSync(join(root, name), { recursive: true });
        fs.writeFileSync(join(root, name, 'host-only'), 'private fixture');
      }
      const made = mock.method(fs, 'mkdirSync');
      const written = mock.method(fs, 'writeFileSync');
      const before = observing([made, written], () => stageDockerWorktree(root, stage, review));
      const entries = [
        ['a.txt', 'file', digest(data), false],
        ['a/steps/run', 'file', digest('script'), true],
        ['☃', 'symlink', 'a.txt', false],
      ];
      assert.deepEqual(before, { entries, sha256: digest(JSON.stringify(entries)) });
      // Entries start private even on a host with a permissive umask.
      for (const call of made.mock.calls) assert.deepEqual(call.arguments[1], { mode: 0o700 });
      for (const call of written.mock.calls) assert.deepEqual(call.arguments[2], { mode: 0o600, flag: 'wx' });
      assert.equal(mode(stage), review ? 0o755 : 0o777);
      assert.equal(mode(join(stage, 'a')), 0o777);
      assert.equal(mode(join(stage, 'a.txt')), 0o666);
      assert.equal(mode(join(stage, 'a', 'steps', 'run')), 0o777);
      assert.deepEqual(fs.readFileSync(join(stage, 'a.txt')), data);
      assert.equal(fs.readlinkSync(join(stage, '☃')), 'a.txt');
      assert.equal(fs.existsSync(join(stage, 'node_modules')), false);
      assert.equal(fs.existsSync(join(stage, 'a', 'node_modules')), false);
      for (const path of ['.git', 'steps', 'reflection', '.claude', '.codex']) {
        assert.equal(mode(join(stage, path)), 0o555, path);
        assert.deepEqual(fs.readdirSync(join(stage, path)), [], path);
      }
      assert.equal(fs.readFileSync(join(root, '.git'), 'utf8'), 'gitdir: fixture');
      assert.equal(fs.readFileSync(join(root, 'steps/nested/check'), 'utf8'), 'protected');
      assert.equal(mode(join(root, 'a.txt')), 0o640);
      assert.equal(mode(join(root, 'a/steps/run')), 0o710);
      assert.equal(mode(join(root, 'steps/nested/check')), 0o710);
      assert.equal(applyDockerDelta(root, before.sha256, delta(before.sha256)).changes, 0);
    });
});

Then('Docker refuses unsafe project entries and missing or linked evidence', () => {
  withProject((root, stage) => {
    stageDockerWorktree(root, stage, true);
    for (const optional of ['.claude', '.codex']) assert.deepEqual(fs.readdirSync(join(stage, optional)), []);
  });
  for (const path of ['file', 'steps/file'])
    withProject((root, stage) => {
      const file = join(root, path);
      const message = path === 'file' ? 'DOCKER_WORKTREE_ENTRY' : 'DOCKER_RESERVED_PATH';
      fs.linkSync(join(root, '.git'), file);
      const stageNow = () => stageDockerWorktree(root, stage, false);
      assert.throws(stageNow, { message });
    });
  withProject((root, stage) => {
    fs.symlinkSync('../.git', join(root, 'reflection', 'evidence'));
    assert.throws(() => stageDockerWorktree(root, stage, false), { message: 'DOCKER_RESERVED_PATH' });
  });
  withProject((root, stage) => {
    fs.symlinkSync('absent', join(root, '.codex'));
    assert.throws(() => stageDockerWorktree(root, stage, false), { message: 'DOCKER_RESERVED_PATH' });
  });
  withProject((root, stage) => {
    fs.unlinkSync(join(root, '.git'));
    assert.throws(() => stageDockerWorktree(root, stage, false), { message: 'DOCKER_RESERVED_PATH' });
  });
  withProject((root, stage) => {
    fs.writeFileSync(join(root, 'invalid\nname'), 'ignored?');
    assert.throws(() => stageDockerWorktree(root, stage, false), { name: 'ZodError' });
  });
  withProject((root, stage) => {
    // Report FIFO metadata without ever opening a blocking pipe.
    const file = join(root, 'fifo');
    fs.writeFileSync(file, 'placeholder');
    const lstat = fs.lstatSync;
    const fifo = mock.method(fs, 'lstatSync', (path: fs.PathLike, options?: fs.StatOptions) => {
      const result = lstat(path, options);
      return path === file ? Object.assign(result!, { mode: fs.constants.S_IFIFO | 0o600 }) : result;
    });
    observing([fifo], () =>
      assert.throws(() => stageDockerWorktree(root, stage, false), { message: 'DOCKER_WORKTREE_ENTRY' }),
    );
  });
});

Then(
  'Docker sends links as links and refuses a changed or multiply linked file before sending its contents',
  async () => {
    const root = fs.mkdtempSync(join(tmpdir(), 'dc-send-'));
    try {
      const file = join(root, 'run');
      fs.symlinkSync('run', join(root, 'link'));
      fs.writeFileSync(file, 'original');
      fs.chmodSync(file, 0o700);
      const base = deltaBase(root);
      const link = { path: 'link', symlink: 'run' };
      const frames: unknown[] = [];
      assert.equal(await sendDockerTree(root, async (frame) => void frames.push(frame)), base);
      assert.deepEqual(frames, [
        link,
        { path: 'run', content: Buffer.from('original').toString('base64'), executable: true },
        { end: base },
      ]);
      for (const [message, change] of [
        ['DOCKER_WORKTREE_CHANGED', () => fs.writeFileSync(file, 'replaced')],
        ['DOCKER_WORKTREE_ENTRY', () => fs.linkSync(file, join(root, 'also'))],
      ] as const) {
        const partial: unknown[] = [];
        await assert.rejects(
          sendDockerTree(root, async (frame) => {
            partial.push(frame);
            if (partial.length === 1) change();
          }),
          { message },
        );
        assert.deepEqual(partial, [link]);
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);

Then(
  'Docker rechecks each destination during validation and publication and rolls back earlier writes',
  () => {
    for (const previous of [true, false])
      for (const phase of ['validation', 'publication'])
        withProject((root) => {
          const path = join(root, 'second');
          if (previous) fs.writeFileSync(path, 'old');
          const base = deltaBase(root);
          const lstat = fs.lstatSync;
          const first = join(root, 'first');
          const published = mock.method(fs, 'renameSync');
          const replaced = mock.method(fs, 'lstatSync', (file: fs.PathLike, options?: fs.StatOptions) => {
            if (
              file === path &&
              options?.throwIfNoEntry === false &&
              fs.existsSync(first) === (phase === 'publication')
            ) {
              if (previous) {
                fs.unlinkSync(path);
                fs.mkdirSync(path);
              } else fs.writeFileSync(path, 'independent');
            }
            return lstat(file, options);
          });
          observing([replaced, published], () =>
            assert.throws(() => applyDockerDelta(root, base, delta(base, write('first'), write('second'))), {
              message: 'DOCKER_DELTA_PATH',
            }),
          );
          assert.deepEqual(
            published.mock.calls.map((call) => call.arguments[1]),
            phase === 'validation' ? [] : [first],
          );
          assert(!fs.existsSync(first));
          if (previous) assert(fs.lstatSync(path).isDirectory());
          else assert.equal(fs.readFileSync(path, 'utf8'), 'independent');
        });
  },
);

Then('Docker only accepts bounded changes at ordinary project paths', () => {
  withProject((root) => {
    // Simulate a case-folding lookup even on a case-sensitive filesystem.
    fs.mkdirSync(join(root, 'Src'));
    const base = deltaBase(root);
    const lstat = fs.lstatSync;
    const folding = mock.method(fs, 'lstatSync', (file: fs.PathLike, options?: fs.StatOptions) =>
      lstat(file === join(root, 'src') ? join(root, 'Src') : file, options),
    );
    observing([folding], () =>
      assert.throws(() => applyDockerDelta(root, base, delta(base, write('src/new'))), {
        message: 'DOCKER_DELTA_PATH',
      }),
    );
    assert.deepEqual(fs.readdirSync(join(root, 'Src')), []);
  });
  const base = digest('[]');
  for (const path of [
    '',
    '/abs',
    'a//b',
    'a/',
    './b',
    'a/../b',
    'a\\b',
    'a\0b',
    'a\rb',
    'a\nb',
    'node_modules/x',
    'src/node_modules/x',
    'src/NoDe_MoDuLeS/x',
    '.git/config',
    '.GiT/config',
    '.claude/prompt',
    '.codex/config',
    'steps/a',
    'reflection',
    'a'.repeat(1025),
  ])
    assert.equal(dockerDeltaSchema.safeParse(delta(base, remove(path))).success, false, path);
  for (const hash of ['a' + base, base + 'a', base.toUpperCase()]) {
    assert.equal(dockerDeltaSchema.safeParse(delta(hash)).success, false);
    assert.equal(dockerDeltaSchema.safeParse(delta(base, { ...write('a'), sha256: hash })).success, false);
  }
  const changes = Array.from({ length: 512 }, (_, index) => remove('src/steps/' + index));
  assert.ok(dockerDeltaSchema.safeParse(delta(base, ...changes)).success);
  assert.equal(dockerDeltaSchema.safeParse(delta(base, ...changes, write('more'))).success, false);
  assert.equal(dockerDeltaSchema.safeParse(delta(base, { ...write('file'), content: '???' })).success, false);
});

Then('Docker rejects stale or overlapping changes and links at any depth', () =>
  withProject((root, stage) => {
    const prior = join(root, 'existing');
    fs.writeFileSync(prior, 'before');
    fs.mkdirSync(join(root, 'directory'));
    fs.symlinkSync('directory', join(root, 'parent'));
    fs.symlinkSync('missing', join(root, 'dangling'));
    const { sha256: base } = stageDockerWorktree(root, stage, false);
    assert.equal(deltaBase(root), base);
    const apply = (...changes: DockerDelta['changes']) =>
      applyDockerDelta(root, base, delta(base, ...changes));
    for (const changes of [
      [write('duplicate'), write('duplicate')],
      [write('dir'), write('dir/file')],
      [write('dir/file'), write('dir')],
      [write('parent/child')],
      [write('dangling/child')],
      [write('existing/child')],
      [write('dangling')],
      [write('directory')],
      [remove('missing')],
    ]) {
      assert.throws(() => apply(...changes), { message: 'DOCKER_DELTA_PATH' });
    }
    assert.throws(() => applyDockerDelta(root, base, delta(digest('another'), remove('existing'))), {
      message: 'DOCKER_DELTA_BASE',
    });
    assert.throws(() => apply(write('new/path'), remove('existing'), { ...write('bad'), sha256: base }), {
      message: 'DOCKER_DELTA_DIGEST',
    });
    assert.equal(fs.existsSync(join(root, 'new')), false);
    assert.deepEqual(fs.readdirSync(join(root, 'directory')), []);
    assert.equal(fs.readFileSync(prior, 'utf8'), 'before');
    fs.writeFileSync(prior, 'concurrent change');
    assert.throws(() => apply(remove('existing')), { message: 'DOCKER_DELTA_BASE' });
    assert.equal(fs.readFileSync(prior, 'utf8'), 'concurrent change');
  }),
);

Then('Docker applies binary writes and removals with the intended modes', () =>
  withProject((root, stage) => {
    const existing = join(root, 'src', 'run');
    fs.mkdirSync(dirname(existing));
    fs.writeFileSync(existing, 'old');
    fs.chmodSync(existing, 0o751);
    fs.writeFileSync(join(root, 'gone'), 'delete');
    const { sha256: base } = stageDockerWorktree(root, stage, false);
    const bytes = Buffer.from([0xff, 0, 7]);
    const changes = delta(
      base,
      write('src/run-first'),
      write('src/run', bytes),
      write('src/run-more'),
      write('lib/deep/main', bytes, true),
      remove('gone'),
    );
    const made = mock.method(fs, 'mkdirSync');
    const written = mock.method(fs, 'writeFileSync');
    const result = observing([made, written], () => applyDockerDelta(root, base, changes));
    assert.deepEqual(result, {
      base_sha256: base,
      delta_sha256: digest(JSON.stringify(changes)),
      changes: 5,
    });
    for (const call of made.mock.calls) assert.deepEqual(call.arguments[1], { mode: 0o755 });
    for (const call of written.mock.calls) {
      assert.match(basename(String(call.arguments[0])), /^\.aos-docker-write-/);
      assert.deepEqual(call.arguments[2], { mode: 0o600, flag: 'wx' });
    }
    assert.equal(fs.existsSync(join(root, 'gone')), false);
    assert.deepEqual(fs.readFileSync(existing), bytes);
    assert.equal(mode(existing), 0o640);
    assert.equal(mode(join(root, 'src', 'run-first')), 0o644);
    assert.equal(mode(join(root, 'src', 'run-more')), 0o644);
    assert.equal(mode(join(root, 'lib/deep/main')), 0o755);
    assert.deepEqual(fs.readFileSync(join(root, 'lib/deep/main')), bytes);
  }),
);

Then('Docker rolls back names, contents, modes and temporary files', () =>
  withProject((root, stage) => {
    for (const name of ['rewrite', 'delete']) {
      fs.writeFileSync(join(root, name), 'original ' + name);
      fs.chmodSync(join(root, name), 0o750);
    }
    const { sha256: base } = stageDockerWorktree(root, stage, false);
    const changes = delta(base, write('rewrite'), remove('delete'), write('lib/deep/ok'), write('lib/fail'));
    const rename = fs.renameSync;
    const restored: string[] = [];
    let failed = false;
    const publish = mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
      if (to === join(root, 'lib/fail')) {
        assert.equal(fs.existsSync(join(root, 'delete')), false);
        assert.equal(fs.readFileSync(join(root, 'lib/deep/ok'), 'utf8'), 'new');
        failed = true;
        throw Error('publication refused');
      }
      if (failed) restored.push(basename(String(to)));
      rename(from, to);
    });
    const names = fs.readdirSync(root);
    observing([publish], () =>
      assert.throws(() => applyDockerDelta(root, base, changes), { message: 'publication refused' }),
    );
    assert.deepEqual(restored, ['delete', 'rewrite']);
    assert.deepEqual(fs.readdirSync(root), names);
    for (const name of ['rewrite', 'delete']) {
      assert.equal(fs.readFileSync(join(root, name), 'utf8'), 'original ' + name);
      assert.equal(mode(join(root, name)), 0o750);
    }
  }),
);

const fileLimit = 16 * 1024 * 1024;
Then('Docker checks the observed length, per-file limit and whole snapshot size', () =>
  withProject((root) => {
    const block = Buffer.alloc(fileLimit);
    const hash = digest(block);
    const entries = Array.from(
      { length: 32 },
      (_, i) => [String(i).padStart(2, '0'), 'file', hash, false] as const,
    );
    const base = digest(JSON.stringify(entries));
    const check = () => applyDockerDelta(root, base, delta(base));
    const sparse = (name: string, size: number) => {
      const file = join(root, name);
      fs.writeFileSync(file, '');
      fs.truncateSync(file, size);
    };
    sparse('00', fileLimit + 1);
    assert.throws(check, { message: 'DOCKER_WORKTREE_ENTRY' });
    sparse('00', fileLimit - 1);
    // Real sparse-file metadata, with a single shared read buffer for all 32 full files.
    const read = fs.readFileSync;
    const bytes = mock.method(fs, 'readFileSync', (...args: Parameters<typeof read>) =>
      dirname(String(args[0])) === root && basename(String(args[0])) !== 'extra' ? block : read(...args),
    );
    observing([bytes], () => {
      assert.throws(check, { message: 'DOCKER_WORKTREE_LIMIT' });
      for (const [name] of entries) sparse(name, fileLimit);
      assert.equal(check().changes, 0);
      sparse('extra', 1);
      assert.throws(check, { message: 'DOCKER_WORKTREE_LIMIT' });
    });
  }),
);

Then('Docker enforces both the file and aggregate delta limits before writing', () =>
  withProject((root) => {
    const base = digest('[]');
    const bytes = Buffer.alloc(fileLimit + 3);
    const tooLong = write('oversized', bytes);
    assert.equal(dockerDeltaSchema.safeParse(delta(base, tooLong)).success, false);
    // These two inputs have identical encoded lengths. The decoded byte count must decide.
    const full = write('full', bytes.subarray(0, fileLimit));
    const over = write('over', bytes.subarray(0, fileLimit + 1));
    assert.equal(over.content.length, full.content.length);
    const four = Array.from({ length: 4 }, (_, n) => ({ ...full, path: 'file' + n }));
    const apply = (...changes: DockerDelta['changes']) =>
      applyDockerDelta(root, base, delta(base, ...changes));
    // At 64 MiB a valid patch reaches publication. Stop at the first write to avoid publishing the payload.
    const disk = mock.method(fs, 'writeFileSync', () => {
      throw Error('disk full');
    });
    observing([disk], () => {
      assert.throws(() => apply(over), { message: 'DOCKER_DELTA_DIGEST' });
      assert.throws(() => apply(...four, write('extra', Buffer.from([1]))), {
        message: 'DOCKER_DELTA_DIGEST',
      });
      assert.equal(disk.mock.callCount(), 0);
      assert.throws(() => apply(...four), { message: 'disk full' });
      assert.equal(disk.mock.callCount(), 1);
    });
  }),
);

Then('Docker cleanup refuses unsafe roots and preserves other owners and link targets', () =>
  withProject((root, stage) => {
    const uid = fs.lstatSync(root).uid;
    const refuse = (path: string, owner: number) =>
      assert.throws(() => removeDockerStage(path, owner), { message: 'DOCKER_CLEANUP_ROOT' });
    fs.chmodSync(join(root, '.git'), 0o600);
    refuse(join(root, '.git'), uid);
    fs.mkdirSync(stage);
    fs.chmodSync(stage, 0o710);
    refuse(stage, uid);
    fs.chmodSync(stage, 0o700);
    refuse(stage, uid + 1);
    fs.chmodSync(root, 0o755);
    fs.symlinkSync(root, join(stage, 'link'));
    const child = join(stage, 'foreign');
    fs.mkdirSync(child);
    fs.chmodSync(child, 0o755);
    const owned = join(child, 'owned');
    fs.mkdirSync(owned);
    fs.writeFileSync(join(owned, 'pin'), 'asset');
    fs.chmodSync(owned, 0o555);
    const lstat = fs.lstatSync;
    const foreign = mock.method(fs, 'lstatSync', (path: fs.PathLike, options?: fs.StatOptions) => {
      const found = lstat(path, options);
      return path === child ? Object.assign(found!, { uid: uid + 1 }) : found;
    });
    const removeTree = fs.rmSync;
    const concurrent = mock.method(fs, 'rmSync', (path: fs.PathLike, options?: fs.RmOptions) => {
      assert.equal(mode(child), 0o755);
      assert.equal(mode(owned), 0o700);
      // Another cleanup may finish between inspection and deletion.
      removeTree(path, { recursive: true });
      removeTree(path, options);
    });
    observing([foreign, concurrent], () => removeDockerStage(stage, uid));
    assert.equal(fs.existsSync(stage), false);
    assert.equal(mode(root), 0o755);
    assert.equal(fs.readFileSync(join(root, '.git'), 'utf8'), 'gitdir: fixture');
    fs.mkdirSync(stage, { mode: 0o700 });
    fs.writeFileSync(join(stage, 'nested-file'), 'asset');
    removeDockerStage(stage, uid);
    assert.equal(fs.existsSync(stage), false);
  }),
);
