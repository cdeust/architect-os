import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs, {
  linkSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  realpathSync,
} from 'node:fs';
import https from 'node:https';
import { mock } from 'node:test';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Before, Then } from '@cucumber/cucumber';
import { checkDockerWorktree } from '../../src/docker-runtime.js';

// The native client can reach its fixture relay. A broken host fixture must never contact an external provider.
Before({ tags: '@openai-offline' }, function () {
  const local = globalThis.fetch;
  const guard = mock.method(
    globalThis,
    'fetch',
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw Error('OPENAI_OFFLINE_FIXTURE');
      return local(input, init);
    },
  );
  const calls = mock.method(https, 'request', () => {
    throw Error('OPENAI_OFFLINE_FIXTURE');
  });
  syncBuiltinESMExports();
  this.cleanups.push(() => {
    guard.mock.restore();
    calls.mock.restore();
    syncBuiltinESMExports();
  });
});

Then('Docker checks the workspace tree and path before any CLI call', function () {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'docker-tree-')));
  try {
    const tree = join(dir, 'work');
    mkdirSync(tree);
    fs.symlinkSync(tree, join(dir, 'alias'));
    assert.throws(() => checkDockerWorktree(join(dir, 'alias')), { message: 'DOCKER_WORKTREE' });
    fs.symlinkSync(join(dir, 'outside'), join(tree, 'link'));
    checkDockerWorktree(tree);
    const sub = join(tree, 'directory');
    mkdirSync(sub);
    writeFileSync(join(sub, 'ordinary'), 'safe');
    checkDockerWorktree(tree);
    assert.equal(childProcess.spawnSync('mkfifo', [join(sub, 'special')]).status, 0);
    assert.throws(() => checkDockerWorktree(tree), { message: 'DOCKER_WORKTREE_ENTRY' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
Then('Docker refuses a worktree with a hard link to an outside witness', function () {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'docker-links-')));
  try {
    const work = join(root, 'work');
    mkdirSync(work);
    writeFileSync(join(root, 'outside'), 'fixed');
    checkDockerWorktree(work);
    linkSync(join(root, 'outside'), join(work, 'inside'));
    assert.throws(() => checkDockerWorktree(work), { message: 'DOCKER_WORKTREE_ENTRY' });
    assert.equal(readFileSync(join(root, 'outside'), 'utf8'), 'fixed');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
