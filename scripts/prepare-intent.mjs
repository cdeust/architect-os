// The first job of intent-delivery.yml runs only the main checkout. The App runs on a separate runner.
import './require-run.mjs';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { foldedPath, INTENT_MAX_BYTES, IntentRefusal, parseIntent } from '@architect-os/contracts';
import { isStepName, loadIntentForm } from '@architect-os/sandbox';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { hostGit } from '../packages/sandbox/dist/src/tree-fingerprint.js';
import { tokenConfiguration } from '../tools/deliver/dist/src/infrastructure/git-repository.js';

function require(condition, reason) {
  if (!condition) throw Error(reason);
}

// Same Git call bound as prepare-project.mjs. Only network calls receive the repository credential.
function git(cwd, args, extra = {}) {
  const env = machineIndependentGitEnvironment({
    GIT_TERMINAL_PROMPT: '0',
    GIT_NO_LAZY_FETCH: '1',
    ...extra,
  });
  try {
    return hostGit('intent', cwd, args, env, 60_000);
  } catch {
    throw Error('INTENT_GIT_FAILED');
  }
}

function commitIntent(repo, base, name, intent) {
  const dir = 'steps/' + name;
  const path = dir + '/intent.md';
  const paths = git(repo, ['ls-tree', '-r', '-z', '--name-only', base]).toString().split('\0');
  require(!paths.some((p) => p === 'steps' || p === dir || p.startsWith(dir + '/')) &&
    foldedPath(paths, [dir]) === undefined, 'INTENT_PATH_OCCUPIED');
  const root = mkdtempSync(join(tmpdir(), 'intent-'));
  const tree = join(root, 'worktree');
  const branch = 'step/' + name;
  // The local feature branch stays on main until review. Only the proposal gets the new commit.
  git(repo, ['worktree', 'add', '-q', '-b', branch, '--', tree, base]);
  try {
    mkdirSync(join(tree, dir), { recursive: true });
    writeFileSync(join(tree, path), intent, { flag: 'wx', mode: 0o644 });
    git(tree, ['add', '--', path]);
    const staged = git(tree, ['write-tree']).toString().trim();
    // A rerun at the same main SHA and with the same bytes must produce the same commit.
    const date = git(tree, ['show', '-s', '--format=%cI', base]).toString().trim();
    const identity = {
      GIT_AUTHOR_NAME: 'Architect OS',
      GIT_AUTHOR_EMAIL: 'intent@architect-os.invalid',
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_NAME: 'Architect OS',
      GIT_COMMITTER_EMAIL: 'intent@architect-os.invalid',
      GIT_COMMITTER_DATE: date,
    };
    const head = git(
      tree,
      ['commit-tree', staged, '-p', base, '-m', 'Propose the intent for ' + name],
      identity,
    )
      .toString()
      .trim();
    require(git(tree, ['diff', '--name-status', '-z', base, head]).toString() === 'A\0' + path + '\0' &&
      git(tree, ['cat-file', 'blob', head + ':' + path]).equals(
        Buffer.from(intent),
      ), 'INTENT_COMMIT_MISMATCH');
    return head;
  } finally {
    // Remove only the new file and its index entry, never force a dirty worktree away.
    git(tree, ['restore', '--staged', '--worktree', '--', path]);
    git(repo, ['worktree', 'remove', tree]);
    git(repo, ['branch', '-d', '--', branch]);
    rmdirSync(root);
  }
}

function prepareIntent({ name, intent, base }, address, auth) {
  require(typeof name === 'string' && isStepName(name) && /^[a-f0-9]{40}$/.test(base), 'INTENT_REF_INVALID');
  require(typeof intent === 'string' &&
    Buffer.byteLength(intent) <= INTENT_MAX_BYTES &&
    intent.isWellFormed(), 'INTENT_FILE_INVALID');
  parseIntent(loadIntentForm(), intent);
  const repo = process.cwd();
  const remote = (...args) => git(repo, args, auth).toString().trim();
  const step = 'refs/heads/step/' + name;
  const proposal = 'refs/heads/intent/' + name;
  require(git(repo, ['rev-parse', 'HEAD']).toString().trim() === base, 'INTENT_BASE_MOVED');
  const head = commitIntent(repo, base, name, intent);
  const refs = new Map(
    remote('ls-remote', '--heads', address, 'refs/heads/main', step, proposal)
      .split('\n')
      .map((line) => line.split('\t').reverse()),
  );
  require(refs.get('refs/heads/main') === base, 'INTENT_BASE_MOVED');
  if (refs.has(step) || refs.has(proposal)) {
    require(refs.get(step) === base && refs.get(proposal) === head, 'INTENT_REF_OCCUPIED');
  } else {
    // Empty leases mean that neither ref may already exist. The pair is created in one transaction.
    remote(
      'push',
      '--atomic',
      '--recurse-submodules=no',
      '--force-with-lease=' + step + ':',
      '--force-with-lease=' + proposal + ':',
      address,
      base + ':' + step,
      head + ':' + proposal,
    );
  }
  return head;
}

try {
  const { GITHUB_EVENT_PATH, GITHUB_OUTPUT, GITHUB_SHA, GITHUB_TOKEN } = process.env;
  require(GITHUB_TOKEN && GITHUB_OUTPUT, 'INTENT_ENVIRONMENT_INVALID');
  const { step, intent } = JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8')).inputs;
  const address = 'https://github.com/cdeust/architect-os';
  const head = prepareIntent(
    { name: step, intent, base: GITHUB_SHA },
    address,
    tokenConfiguration({ address, token: GITHUB_TOKEN }),
  );
  appendFileSync(GITHUB_OUTPUT, 'name=' + step + '\nhead=' + head + '\n');
} catch (error) {
  const code = error instanceof IntentRefusal ? error.code : error.message;
  console.error(/^INTENT_[A-Z_]+$/.test(code) ? code : 'INTENT_PREPARATION_FAILED');
  process.exitCode = 1;
}
