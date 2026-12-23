import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withInput } from '@architect-os/sandbox/child-input';
import { Then } from './helpers.js';

Then(
  'a Build bundle with {string} leaves the consumer at {string} and reports {string}',
  async (change: string, head: string, result: string) => {
    const { packBuild, unpackBuild } = await import(
      new URL('../../scripts/build-bundle.mjs', import.meta.url).href
    );
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'build-bundle-')));
    const src = join(dir, 'producer');
    const dst = join(dir, 'consumer');
    const folder = join(dir, 'product');
    const git = (cwd: string, ...args: string[]) =>
      execFileSync(
        'git',
        [
          '-c',
          'core.hooksPath=/dev/null',
          '-c',
          'user.name=Fixture',
          '-c',
          'user.email=test@example.invalid',
          '-c',
          'commit.gpgsign=false',
          ...args,
        ],
        { cwd, encoding: 'utf8' },
      ).trim();
    try {
      mkdirSync(src);
      git(src, 'init', '-q', '-b', 'step/change');
      writeFileSync(join(src, 'plan.md'), 'approved page');
      git(src, 'add', 'plan.md');
      git(src, 'commit', '-qm', 'Reviewed Plan');
      const parent = git(src, 'rev-parse', 'HEAD');
      git(src, 'clone', '-q', '--no-local', src, dst);
      // Every pass but the one that is accepted.
      const refused = change === 'a thousand passes' ? 999 : change === 'two passes' ? 1 : 0;
      const commits = Array.from({ length: refused }, (_, index) => {
        const from = index === 0 ? `from ${parent}\n` : '';
        return `commit refs/heads/step/change\ncommitter Fixture <test@example.invalid> 1766448000 +0000\ndata 7\nRefused\n${from}`;
      });
      const written = withInput(commits.join('\n'), (stdin) =>
        spawnSync('git', ['fast-import', '--quiet'], { cwd: src, encoding: 'utf8', stdio: [stdin] }),
      );
      assert.equal(written.status, 0, written.stderr);
      const bytes = Buffer.from([0, 1, 255, 10]);
      writeFileSync(join(src, 'change.bin'), bytes);
      git(src, 'add', 'change.bin');
      git(src, 'commit', '-qm', 'Built change');
      if (change === 'merge commit') {
        git(src, 'switch', '-q', '-c', 'other', parent);
        git(src, 'commit', '--allow-empty', '-qm', 'other');
        git(src, 'switch', '-q', 'step/change');
        git(src, 'merge', '--no-ff', '-qm', 'merge', 'other');
      }
      if (change === 'no pass') git(src, 'reset', '-q', '--hard', parent);
      const commit = git(src, 'rev-parse', 'HEAD');
      if (change === 'dirty source') appendFileSync(join(src, 'plan.md'), 'extra');
      const transfer = async () => {
        const receipt = await packBuild(src, folder, { step: 'change', parent, commit });
        const bundle = join(folder, 'build.bundle');
        if (change === 'changed bytes') appendFileSync(bundle, 'extra');
        if (change === 'linked file') linkSync(bundle, join(dir, 'alias'));
        if (change === 'another claimed child') receipt.commit = '1'.repeat(40);
        if (change === 'another parent') receipt.parent = '1'.repeat(40);
        if (change === 'another destination ref') git(dst, 'branch', '-m', 'step/another');
        if (change === 'dirty destination') writeFileSync(join(dst, 'untracked'), 'unrelated');
        await unpackBuild(dst, folder, receipt);
      };
      if (result === 'transferred') {
        await transfer();
        assert.deepEqual(readFileSync(join(dst, 'change.bin')), bytes);
        const received = git(dst, 'rev-list', '--parents', 'HEAD', '^' + parent).split('\n');
        assert.equal(received.length, refused + 1);
        assert.ok(received.at(-1)?.endsWith(' ' + parent));
        assert.equal(git(dst, 'status', '--porcelain'), '');
      } else await assert.rejects(transfer(), { message: result });
      assert.equal(git(dst, 'rev-parse', 'HEAD'), head === 'child' ? commit : parent);
      assert.equal(readFileSync(join(dst, 'plan.md'), 'utf8'), 'approved page');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
