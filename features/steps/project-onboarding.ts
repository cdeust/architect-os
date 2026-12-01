import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { After } from '@cucumber/cucumber';
import { Given, ROOT, Then, When, stored } from './helpers.js';

const step = 'demo-feature';
const branch = 'step/' + step;
const source = 'export const original = true;\n';

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', cwd, ...args], {
    encoding: 'utf8',
  }).trim();
}

Given('an external project checkout with a committed source file', function () {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'aos-project-')));
  this.state['projectScratch'] = scratch;
  const repo = join(scratch, 'third party');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'index.js'), source);
  git(repo, 'add', 'index.js');
  git(
    repo,
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@invalid',
    'commit',
    '--no-gpg-sign',
    '-qm',
    'Initial',
  );
  this.state['projectRepo'] = repo;
  this.state['projectCommit'] = git(repo, 'rev-parse', 'HEAD');
});

After(function () {
  if (typeof this.state['projectScratch'] === 'string')
    rmSync(this.state['projectScratch'], { recursive: true });
});

Given('the named Step branch already exists in the external project', function () {
  git(stored<string>(this, 'projectRepo'), 'branch', branch);
});

Given("the external project's worktree parent is a symbolic link", function () {
  const repo = stored<string>(this, 'projectRepo');
  const outside = join(stored<string>(this, 'projectScratch'), 'outside');
  mkdirSync(outside);
  mkdirSync(join(repo, '.claude'));
  symlinkSync(outside, join(repo, '.claude', 'worktrees'));
});

Given('the external project declares a Git filter', function () {
  git(stored<string>(this, 'projectRepo'), 'config', 'filter.fixture.smudge', 'cat');
});

// `includeIf.onbranch:step/**.path` is false in the checkout and true in the worktree prepared on `step/<name>`;
// `include.path` holds in both. A filter the included file declares, with the attributes of the shared git directory,
// would run when `git worktree add` checks the files out.
Given(
  'the external project declares a Git filter in a file its configuration includes by {string}',
  function (key: string) {
    const repo = stored<string>(this, 'projectRepo');
    const marker = join(stored<string>(this, 'projectScratch'), 'filter-ran');
    this.state['projectFilterMarker'] = marker;
    const gitDirectory = join(repo, '.git');
    writeFileSync(
      join(gitDirectory, 'included.config'),
      '[filter "fixture"]\n\tsmudge = "touch \'' + marker + '\'; cat"\n',
    );
    git(repo, 'config', key, 'included.config');
    mkdirSync(join(gitDirectory, 'info'), { recursive: true });
    writeFileSync(join(gitDirectory, 'info', 'attributes'), '* filter=fixture\n');
  },
);

// `core.hooksPath=/dev/null` (git-closed.json) empties the hook directory, not the hooks a configuration declares
// (`hook.<name>.command` and `hook.<name>.event`, git 2.54): `git worktree add` would run this one after its checkout.
Given(
  'the external project declares in its Git configuration a hook that runs after a checkout',
  function () {
    const repo = stored<string>(this, 'projectRepo');
    const marker = join(stored<string>(this, 'projectScratch'), 'hook-ran');
    this.state['projectFilterMarker'] = marker;
    git(repo, 'config', 'hook.fixture.command', "touch '" + marker + "'");
    git(repo, 'config', 'hook.fixture.event', 'post-checkout');
  },
);

Then('the command the project declared never ran', function () {
  assert.equal(existsSync(stored<string>(this, 'projectFilterMarker')), false);
});

Given('the external project commits a rule that ignores the reflection directory', function () {
  const repo = stored<string>(this, 'projectRepo');
  writeFileSync(join(repo, '.gitignore'), 'reflection/\n');
  git(repo, 'add', '.gitignore');
  git(
    repo,
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@invalid',
    'commit',
    '--no-gpg-sign',
    '-qm',
    'Ignore reflection',
  );
  this.state['projectCommit'] = git(repo, 'rev-parse', 'HEAD');
});

When('the Architect OS project provisioner prepares it', function () {
  this.state['projectResult'] = spawnSync(
    join(ROOT, 'aos'),
    ['--', 'node', 'scripts/prepare-project.mjs', stored<string>(this, 'projectRepo'), step],
    { cwd: ROOT, encoding: 'utf8', timeout: 20_000 },
  );
});

Then('it creates a clean Step worktree with only the empty reflection ledger added', function () {
  const repo = stored<string>(this, 'projectRepo');
  const base = stored<string>(this, 'projectCommit');
  const { status, stderr, stdout } = stored<{ status: number; stderr: string; stdout: string }>(
    this,
    'projectResult',
  );
  assert.equal(status, 0, stderr);
  const worktree = join(repo, '.claude', 'worktrees', step);
  const commit = git(worktree, 'rev-parse', 'HEAD');
  assert.deepEqual(JSON.parse(stdout), {
    status: 'prepared',
    worktree,
    branch,
    base_commit: base,
    prepared_commit: commit,
    initialized_reflection: true,
  });
  assert.equal(git(worktree, 'branch', '--show-current'), branch);
  assert.equal(git(worktree, 'status', '--porcelain'), '');
  assert.equal(git(worktree, 'diff', '--name-status', base, 'HEAD'), 'A\treflection/errors.json');
  assert.deepEqual(JSON.parse(readFileSync(join(worktree, 'reflection/errors.json'), 'utf8')), {
    version: 1,
    reflected: [],
    provenance: [],
    entries: [],
  });
});

Then('project setup refuses {string} without creating a worktree', function (diagnostic: string) {
  const repo = stored<string>(this, 'projectRepo');
  const result = stored<{ status: number; stderr: string; stdout: string }>(this, 'projectResult');
  assert.equal(result.status, 2, result.stderr);
  assert.equal(result.stderr, 'prepare-project: ' + diagnostic + '\n');
  assert.equal(result.stdout, '');
  assert.equal(existsSync(join(repo, '.claude', 'worktrees', step)), false);
});

Then('the external checkout keeps its original commit and its original source file', function () {
  const repo = stored<string>(this, 'projectRepo');
  assert.equal(git(repo, 'rev-parse', 'HEAD'), stored<string>(this, 'projectCommit'));
  assert.equal(readFileSync(join(repo, 'index.js'), 'utf8'), source);
});

Given('the external project has a committed canonical reflection ledger', function () {
  const repo = stored<string>(this, 'projectRepo');
  const directory = join(repo, 'reflection');
  mkdirSync(directory);
  const content = readFileSync(join(ROOT, 'reflection/errors.json'), 'utf8');
  writeFileSync(join(directory, 'errors.json'), content);
  git(repo, 'add', 'reflection/errors.json');
  git(
    repo,
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@invalid',
    'commit',
    '--no-gpg-sign',
    '-qm',
    'Existing ledger',
  );
  this.state['projectCommit'] = git(repo, 'rev-parse', 'HEAD');
  this.state['projectLedger'] = content;
});

Then('the new clean Step worktree reuses the original commit and reflection ledger', function () {
  const repo = stored<string>(this, 'projectRepo');
  const base = stored<string>(this, 'projectCommit');
  const result = stored<{ status: number; stderr: string; stdout: string }>(this, 'projectResult');
  assert.equal(result.status, 0, result.stderr);
  const worktree = join(repo, '.claude', 'worktrees', step);
  assert.deepEqual(JSON.parse(result.stdout), {
    status: 'prepared',
    worktree,
    branch,
    base_commit: base,
    prepared_commit: base,
    initialized_reflection: false,
  });
  assert.equal(git(worktree, 'status', '--porcelain'), '');
  assert.equal(readFileSync(join(worktree, 'reflection/errors.json'), 'utf8'), stored(this, 'projectLedger'));
});
