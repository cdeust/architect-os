// Local project provisioner. The trusted launcher owns all Git calls; no Step or remote action.
import './require-run.mjs';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { machineIndependentGitEnvironment, NO_TIME_LIMIT } from '../packages/sandbox/dist/src/git-closed.js';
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

const SETUP_IDENTITY = {
  GIT_AUTHOR_NAME: 'Architect OS project setup',
  GIT_AUTHOR_EMAIL: 'setup@architect-os.invalid',
  GIT_COMMITTER_NAME: 'Architect OS project setup',
  GIT_COMMITTER_EMAIL: 'setup@architect-os.invalid',
};

function prepare(path, name) {
  require(isAbsolute(path) && isStepName(name), 'use an absolute checkout path and a valid Step name');
  const launcher = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
  const repo = realpathSync(path);
  const separate = repo !== launcher && !repo.startsWith(launcher + sep) && !launcher.startsWith(repo + sep);
  require(separate, 'the project and launcher must be separate checkouts');
  const source = lstatSync(join(launcher, '.git'), { throwIfNoEntry: false });
  require(source, 'project preparation is unavailable in the preview archive');
  const gitEntry = lstatSync(join(repo, '.git'), { throwIfNoEntry: false });
  require(gitEntry?.isDirectory(), 'select the root of a normal Git checkout');
  // What each call sets for itself goes through machineIndependentGitEnvironment, which refuses a name it fixes.
  const git = (cwd, args, own = {}, input) => {
    const env = { GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', ...own };
    return hostGit('prepare-project', cwd, args, machineIndependentGitEnvironment(env), NO_TIME_LIMIT, input);
  };
  const gitText = (cwd, ...args) => git(cwd, args).toString('utf8').trim();
  const toplevel = gitText(repo, 'rev-parse', '--show-toplevel');
  require(toplevel === repo, 'Git must resolve to the selected checkout');
  // The configuration is read without following its includes: a conditional include (`onbranch:step/**`,
  // `gitdir:**/worktrees/**`) is evaluated against the checkout here, but against the new worktree when
  // `git worktree add` checks the files out, and could declare a filter there. Its presence is refused instead.
  const configKeys = git(repo, ['config', '--null', '--name-only', '--list', '--no-includes'])
    .toString('utf8')
    .split('\0')
    .map((key) => key.toLowerCase());
  const includes = configKeys.some((key) => key.startsWith('include.') || key.startsWith('includeif.'));
  require(!includes, 'a checkout with Git include directives must be provisioned explicitly');
  const filters = configKeys.some((key) => key.startsWith('filter.'));
  require(!filters, 'a checkout with Git filters must be provisioned explicitly');
  // `core.hooksPath=/dev/null` empties the hook directory only: a hook the configuration declares
  // (`hook.<name>.command`) would still run after the checkout of `git worktree add`.
  const hooks = configKeys.some((key) => key.startsWith('hook.'));
  require(!hooks, 'a checkout with Git hooks in its configuration must be provisioned explicitly');
  const partial = configKeys.some((key) => /^extensions\.partialclone$|^remote\..+\.promisor$/.test(key));
  require(!partial, 'use a complete local Git clone');
  const branch = 'step/' + name;
  git(repo, ['check-ref-format', 'refs/heads/' + branch]);
  const existing = gitText(repo, 'for-each-ref', '--format=%(refname)', 'refs/heads/' + branch);
  require(!existing, 'the Step branch already exists');
  const base = gitText(repo, 'rev-parse', '--verify', 'HEAD^{commit}');
  require(/^[a-f0-9]{40}$/.test(base), 'the checkout must have a SHA-1 commit');
  const gitlink = containsGitlink(git(repo, ['ls-tree', '-r', '-z', base]));
  require(!gitlink, 'Git submodules are not supported by Step');
  require(!gitText(repo, 'ls-tree', base, '--', '.claude/worktrees'), 'the worktree directory is tracked');
  const reflection = gitText(repo, 'ls-tree', base, '--', 'reflection');
  require(!reflection || reflection.startsWith('040000 tree '), 'reflection is not a tracked directory');
  const ledger = gitText(repo, 'ls-tree', base, '--', ERROR_BASE_PATH);
  if (ledger) {
    require(/^100(644|755) blob /.test(ledger), 'the reflection ledger must be a regular file');
    const original = git(repo, ['show', base + ':' + ERROR_BASE_PATH]).toString('utf8');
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
  // The commit that adds the empty ledger is built from objects, before any branch or worktree exists: no ignore
  // rule, index or hook of the project takes part, and a refusal up to here leaves the project as it was.
  const start = ledger ? base : ledgerCommit(git, repo, base);
  git(repo, ['worktree', 'add', '-b', branch, '--', worktree, start]);
  require(resolveWorktree(worktree).repo === repo, 'Git did not register the expected linked worktree');
  const prepared = readErrorBase(readFileSync(join(worktree, ERROR_BASE_PATH), 'utf8'));
  require(typeof prepared !== 'string', 'the prepared reflection ledger is invalid');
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

// `base` with the canonical empty ledger added at ERROR_BASE_PATH, written in a private index.
function ledgerCommit(git, repo, base) {
  const empty = serializeErrorBase({ version: 1, reflected: [], provenance: [], entries: [] });
  const hashOf = (args, own, input) => git(repo, args, own, input).toString('utf8').trim();
  const blob = hashOf(['hash-object', '-w', '--no-filters', '--stdin'], {}, Buffer.from(empty, 'utf8'));
  const folder = mkdtempSync(join(tmpdir(), 'aos-prepare-'));
  try {
    const index = { GIT_INDEX_FILE: join(folder, 'index') };
    git(repo, ['read-tree', base], index);
    git(repo, ['update-index', '--add', '--cacheinfo', '100644,' + blob + ',' + ERROR_BASE_PATH], index);
    const tree = hashOf(['write-tree'], index);
    const message = 'Initialize Architect OS reflection ledger';
    return hashOf(['commit-tree', '--no-gpg-sign', '-p', base, '-m', message, tree], SETUP_IDENTITY);
  } finally {
    rmSync(folder, { recursive: true });
  }
}

try {
  const [path, name, ...rest] = process.argv.slice(2);
  require(path && name && rest.length === 0, 'usage: prepare-project /absolute/project Step-name');
  process.stdout.write(JSON.stringify(prepare(path, name)) + '\n');
} catch (error) {
  process.stderr.write('prepare-project: ' + error.message + '\n');
  process.exitCode = 2;
}
