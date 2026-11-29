// Local project provisioner. The trusted launcher owns all Git calls; no Step or remote action.
import './require-run.mjs';
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { machineIndependentGitEnvironment } from '../packages/sandbox/dist/src/git-closed.js';
import { hostGit, fingerprintTree } from '../packages/sandbox/dist/src/tree-fingerprint.js';
import { containsGitlink } from '../packages/sandbox/dist/src/git-worktree.js';
import { resolveWorktree } from '../packages/sandbox/dist/src/worktree.js';
import {
  ERROR_BASE_PATH,
  readErrorBase,
  serializeErrorBase,
} from '../packages/sandbox/dist/src/error-base.js';
import { isStepName } from '../packages/sandbox/dist/src/step-record.js';

function require(condition, message) {
  if (!condition) throw new Error(message);
}

function prepare(path, name) {
  require(isAbsolute(path) && isStepName(name), 'use an absolute checkout path and a valid Step name');
  const launcher = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
  const repo = realpathSync(path);
  require(repo !== launcher &&
    !repo.startsWith(launcher + sep) &&
    !launcher.startsWith(repo + sep), 'the project and launcher must be separate checkouts');
  require(!lstatSync(join(launcher, '.aos-bundle'), {
    throwIfNoEntry: false,
  }), 'project preparation is unavailable in the preview archive');
  require(lstatSync(join(repo, '.git'), {
    throwIfNoEntry: false,
  })?.isDirectory(), 'select the root of a normal Git checkout');
  const env = machineIndependentGitEnvironment({ GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' });
  const git = (cwd, ...args) => hostGit('prepare-project', cwd, args, env, 60_000);
  const gitText = (cwd, ...args) =>
    git(cwd, ...args)
      .toString('utf8')
      .trim();
  require(gitText(repo, 'rev-parse', '--show-toplevel') ===
    repo, 'Git must resolve to the selected checkout');
  const configKeys = git(repo, 'config', '--null', '--name-only', '--list', '--includes')
    .toString('utf8')
    .split('\0');
  require(!configKeys.some((key) =>
    key.toLowerCase().startsWith('filter.'),
  ), 'a checkout with Git filters must be provisioned explicitly');
  require(!configKeys.some((key) =>
    /^extensions\.partialclone$|^remote\..+\.promisor$/i.test(key),
  ), 'use a complete local Git clone');
  const branch = 'step/' + name;
  git(repo, 'check-ref-format', 'refs/heads/' + branch);
  require(!gitText(
    repo,
    'for-each-ref',
    '--format=%(refname)',
    'refs/heads/' + branch,
  ), 'the Step branch already exists');
  const base = gitText(repo, 'rev-parse', '--verify', 'HEAD^{commit}');
  require(/^[a-f0-9]{40}$/.test(base), 'the checkout must have a SHA-1 commit');
  require(!containsGitlink(
    git(repo, 'ls-tree', '-r', '-z', base),
  ), 'Git submodules are not supported by Step');
  require(!gitText(repo, 'ls-tree', base, '--', '.claude/worktrees'), 'the worktree directory is tracked');
  const reflection = gitText(repo, 'ls-tree', base, '--', 'reflection');
  require(!reflection || reflection.startsWith('040000 tree '), 'reflection is not a tracked directory');
  const ledger = gitText(repo, 'ls-tree', base, '--', ERROR_BASE_PATH);
  if (ledger) {
    require(/^100(644|755) blob /.test(ledger), 'the reflection ledger must be a regular file');
    const original = git(repo, 'show', base + ':' + ERROR_BASE_PATH).toString('utf8');
    require(typeof readErrorBase(original) !== 'string', 'the existing reflection ledger is invalid');
  }
  const worktreeParent = join(repo, '.claude', 'worktrees');
  for (const directory of [join(repo, '.claude'), worktreeParent]) {
    const entry = lstatSync(directory, { throwIfNoEntry: false });
    if (entry) require(entry.isDirectory(), 'the worktree parent must be a real directory');
    else mkdirSync(directory, { mode: 0o700 });
  }
  const worktree = join(worktreeParent, name);
  require(!lstatSync(worktree, { throwIfNoEntry: false }), 'the Step worktree path already exists');
  git(repo, 'worktree', 'add', '-b', branch, '--', worktree, base);
  require(resolveWorktree(worktree).repo === repo, 'Git did not register the expected linked worktree');
  if (!ledger) {
    const directory = join(worktree, 'reflection');
    if (!reflection) mkdirSync(directory, { mode: 0o700 });
    writeFileSync(
      join(worktree, ERROR_BASE_PATH),
      serializeErrorBase({ version: 1, reflected: [], provenance: [], entries: [] }),
      { flag: 'wx', mode: 0o600 },
    );
    git(worktree, 'add', '--', ERROR_BASE_PATH);
    const staged = gitText(worktree, 'diff', '--cached', '--name-only');
    require(staged === ERROR_BASE_PATH, 'expected only the new reflection ledger in the index');
    const identity = {
      GIT_AUTHOR_NAME: 'Architect OS project setup',
      GIT_AUTHOR_EMAIL: 'setup@architect-os.invalid',
      GIT_COMMITTER_NAME: 'Architect OS project setup',
      GIT_COMMITTER_EMAIL: 'setup@architect-os.invalid',
    };
    hostGit(
      'prepare-project',
      worktree,
      ['commit', '--no-gpg-sign', '-m', 'Initialize Architect OS reflection ledger'],
      { ...env, ...identity },
      60_000,
    );
  }
  require(typeof readErrorBase(readFileSync(join(worktree, ERROR_BASE_PATH), 'utf8')) !==
    'string', 'the prepared reflection ledger is invalid');
  const fingerprint = fingerprintTree(worktree);
  require(fingerprint.clean, 'the prepared linked worktree is not clean');
  return {
    status: 'prepared',
    worktree,
    branch,
    base_commit: base,
    prepared_commit: fingerprint.commit,
    initialized_reflection: !ledger,
  };
}

try {
  const [path, name, ...rest] = process.argv.slice(2);
  require(path && name && rest.length === 0, 'usage: prepare-project /absolute/project Step-name');
  process.stdout.write(JSON.stringify(prepare(path, name)) + '\n');
} catch (error) {
  process.stderr.write('prepare-project: ' + error.message + '\n');
  process.exitCode = 2;
}
