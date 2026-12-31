// Steps of features/repository/upstream-worktree.feature (docs/design/journal/510.md): the job `check` of
// upstream-branch.yml over a target whose attributes change the bytes of a file.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { build, runCommand, scene } from '../../tools/deliver/features/steps/upstream-command.js';
import { Given, ROOT, stored, Then, When } from './helpers.js';
import { committed, newWorkspace, playCommand, targetCheckout, VALUES } from './upstream-workflow.js';

Given(
  'the project writes {string} with the line ends of Windows, by {string}',
  function (path: string, attributes: string) {
    Object.assign(scene(this).shared, { [path]: 'echo a\necho b\n', '.gitattributes': `${attributes}\n` });
  },
);

Given('the maintainer changed {string} too', function (path: string) {
  scene(this).moved[path] = 'echo a\necho theirs\n';
});

Given('the target is prepared by a command that leaves its files alone', function () {
  const { root, description } = scene(this);
  const environment = join(root, 'aos-environment');
  description!['prepare'] = { environment, commands: [['mkdir', environment]] };
});

/** The bytes a folder holds at a path, and those Git stores there. */
interface Bytes {
  readonly held: string;
  readonly stored: string;
}

When('the job check of upstream-branch.yml runs on the merge of the Build', async function () {
  const { git, work, hashOf } = build(this);
  const { check } = committed().jobs;
  const workspace = newWorkspace(this);
  symlinkSync(work, join(workspace, 'target'));
  // The launcher is the checkout of this suite, with what it built and installed.
  for (const name of ['scripts', 'node_modules']) symlinkSync(join(ROOT, name), join(workspace, name));
  const read = (folder: string): Bytes => ({
    held: readFileSync(join(folder, 'make.bat'), 'latin1'),
    stored: git(folder, 'cat-file', 'blob', 'HEAD:make.bat'),
  });
  // The fixture wrote the file by its attributes. actions/checkout gives its git the environment of its step:
  // https://github.com/actions/checkout/blob/d23441a48e516b6c34aea4fa41551a30e30af803/src/git-command-manager.ts#L628
  assert.equal(read(work).held, 'echo a\r\necho b\r\n');
  rmSync(join(work, 'make.bat'));
  const { env } = targetCheckout(check);
  const args = ['checkout', '--progress', '--force', hashOf('after')];
  const written = spawnSync('git', args, { cwd: work, env: { ...process.env, ...env }, encoding: 'utf8' });
  assert.equal(written.status, 0, written.stderr);
  const [folder, commit, ...words] = playCommand(check, workspace, process.env);
  const expected = join(work, '.claude/worktrees/upstream');
  this.state['bytes'] = [read(work), read(expected)];
  // `HEAD` is the name of a head on no branch.
  this.state['asked'] = {
    place: [folder, commit, git(folder!, 'rev-parse', '--abbrev-ref', 'HEAD').trim()],
    words,
  };
  this.state['expected'] = {
    place: [expected, hashOf('after'), 'HEAD'],
    words: [
      ...['--prefix', workspace, 'run', '--silent', 'deliver', '--', '--upstream', 'check'],
      ...[VALUES.STEP, VALUES.BEFORE, VALUES.AFTER],
    ],
  };
  scene(this).worktree = folder!;
  await runCommand(this, 'check step <before> <after>', undefined);
});

Then('the checkout of the job and its worktree hold "make.bat" as Git stores it', function () {
  const bytes = { held: 'echo a\necho b\n', stored: 'echo a\necho b\n' };
  assert.deepEqual(this.state['bytes'], [bytes, bytes]);
});

Then('the launcher was asked for a check, in the linked worktree at the merge, on no branch', function () {
  assert.deepEqual(this.state['asked'], this.state['expected']);
});

When(
  /^the program that makes the worktree is given (no folder|a folder that is no checkout)$/,
  function (given) {
    const folder = mkdtempSync(join(newWorkspace(this), 'no-checkout-'));
    const args = [
      '--import',
      'tsx',
      'scripts/upstream-worktree.mjs',
      ...(given === 'no folder' ? [] : [folder]),
    ];
    this.state['ended'] = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' });
  },
);

Then('it stops with {string} alone', function (code: string) {
  const { status, stdout, stderr } = stored<ReturnType<typeof spawnSync>>(this, 'ended');
  assert.deepEqual([status, stdout, stderr], [1, '', `${code}\n`]);
});
