// Git plumbing shared by the two proposal jobs. Only the trusted main checkout runs code.
// The accepted tree is loaded into a private index. Neither checkout nor a clean filter touches its files.
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { foldedPath } from '@architect-os/contracts';
import { isStepName } from '@architect-os/sandbox';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { hostGit } from '../packages/sandbox/dist/src/tree-fingerprint.js';
import { tokenConfiguration } from '../tools/deliver/dist/src/infrastructure/git-repository.js';

const address = 'https://github.com/cdeust/architect-os';

function touches(paths, dir, allowReports = false) {
  return (
    paths.some(
      (p) =>
        p === 'steps' ||
        p === dir ||
        (p.startsWith(dir + '/') && !(allowReports && p.startsWith(dir + '/reports/'))),
    ) || foldedPath(paths, [dir]) !== undefined
  );
}

// A later unrelated change leaves the proposal's parent alone. Compare each first-parent delta,
// including merges, so that a modification followed by a revert cannot revive a previous decision.
function checkAdvance(git, base, tip, dir) {
  if (base === tip) return;
  // A force-push may have made the expected base unavailable to this fresh checkout.
  // Ignoring a missing exclusion still requires the last first parent to be exactly base.
  const oldest = git(['rev-list', '--first-parent', '--parents', '--ignore-missing', tip, '^' + base])
    .toString()
    .trim()
    .split('\n')
    .at(-1);
  if (oldest.split(' ')[1] !== base) throw Error('SPEC_BASE_DIVERGED');
  const changed = git([
    'log',
    '--format=',
    '--first-parent',
    '--diff-merges=first-parent',
    '--name-only',
    '--no-renames',
    '--ignore-submodules=none',
    '-z',
    base + '..' + tip,
  ])
    .toString()
    .split('\0');
  if (touches(changed, dir, true)) throw Error('SPEC_BASE_DIVERGED');
}

function checkPaths(git, kind, base, name) {
  const dir = 'steps/' + name;
  const entries = git(['ls-tree', '-r', '-z', base]).toString().split('\0');
  if (kind === 'spec') {
    const intent = entries.findIndex(
      (entry) =>
        entry.startsWith('100644 blob ') && entry.slice(entry.indexOf('\t') + 1) === dir + '/intent.md',
    );
    if (intent < 0) throw Error('SPEC_PATH_OCCUPIED');
    entries.splice(intent, 1);
  }
  if (
    touches(
      entries.map((entry) => entry.slice(entry.indexOf('\t') + 1)),
      dir,
      kind === 'spec',
    )
  )
    throw Error(kind.toUpperCase() + '_PATH_OCCUPIED');
}

function commitFiles(git, kind, base, name, files) {
  const dir = 'steps/' + name;
  const root = mkdtempSync(join(tmpdir(), 'aos-stage-'));
  const tree = join(root, 'worktree');
  const index = join(root, 'index');
  const inTree = (args, input, env = {}) => git(args, { GIT_INDEX_FILE: index, ...env }, tree, input);
  // An unborn HEAD has an empty, clean worktree throughout. No branch ref is written.
  git(['worktree', 'add', '-q', '--orphan', '-b', basename(root), '--', tree]);
  try {
    inTree(['read-tree', base]);
    const paths = Object.keys(files)
      .sort()
      .map((file) => dir + '/' + file);
    for (const path of paths) {
      const blob = inTree(['hash-object', '-w', '--no-filters', '--stdin'], files[basename(path)])
        .toString()
        .trim();
      inTree(['update-index', '--add', '--cacheinfo', '100644,' + blob + ',' + path]);
    }
    const staged = inTree(['write-tree']).toString().trim();
    // Deterministic identity and parent date make a lost push response recoverable in another checkout.
    const date = inTree(['show', '-s', '--format=%cI', base]).toString().trim();
    const email = kind + '@architect-os.invalid';
    const head = inTree(
      ['commit-tree', staged, '-p', base, '-m', 'Propose the ' + kind + ' for ' + name],
      undefined,
      {
        GIT_AUTHOR_NAME: 'Architect OS',
        GIT_AUTHOR_EMAIL: email,
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_NAME: 'Architect OS',
        GIT_COMMITTER_EMAIL: email,
        GIT_COMMITTER_DATE: date,
      },
    )
      .toString()
      .trim();
    const changes = git([
      'diff-tree',
      '--no-commit-id',
      '-r',
      '--name-status',
      '--no-renames',
      '--ignore-submodules=none',
      '-z',
      base,
      head,
    ]).toString();
    if (
      git(['show', '-s', '--format=%P', head]).toString().trim() !== base ||
      changes !== paths.map((path) => 'A\0' + path + '\0').join('') ||
      !paths.every(
        (path) =>
          git(['ls-tree', head, '--', path]).toString().startsWith('100644 blob ') &&
          git(['cat-file', 'blob', head + ':' + path]).equals(files[basename(path)]),
      )
    )
      throw Error(kind.toUpperCase() + '_COMMIT_MISMATCH');
    return head;
  } finally {
    git(['worktree', 'remove', tree]);
    rmSync(index, { force: true });
    rmdirSync(root);
  }
}

function validateRef(kind, name, base) {
  if (typeof name !== 'string' || !isStepName(name) || !/^[a-f0-9]{40}$/.test(base))
    throw Error(kind.toUpperCase() + '_REF_INVALID');
}

// The paid job and the publisher must agree about the entire first-parent interval.
function proposalBase(kind, name, base, token) {
  const refuse = (reason) => {
    throw Error(kind.toUpperCase() + '_' + reason);
  };
  const repo = process.cwd();
  const auth = tokenConfiguration({ address, token });
  // Same bound as prepare-project.mjs. Only network calls receive the repository credential.
  function git(args, extra = {}, cwd = repo, input) {
    const env = machineIndependentGitEnvironment({
      GIT_TERMINAL_PROMPT: '0',
      GIT_NO_LAZY_FETCH: '1',
      ...extra,
    });
    try {
      return hostGit(kind, cwd, args, env, 60_000, input);
    } catch {
      if (kind === 'spec' && args[0] === 'push') refuse('PUSH_FAILED');
      refuse('GIT_FAILED');
    }
  }
  const initial = kind === 'intent';
  const step = 'refs/heads/step/' + name;
  const branch = kind + '/' + name + (initial ? '' : '/' + base);
  const proposal = 'refs/heads/' + branch;
  const main = 'refs/heads/main';
  if (initial && git(['rev-parse', 'HEAD']).toString().trim() !== base) refuse('BASE_MOVED');
  const remoteRefs = () =>
    new Map(
      git(['ls-remote', '--heads', address, main, step, proposal], auth)
        .toString()
        .trim()
        .split('\n')
        .map((line) => line.split('\t').reverse()),
    );
  const refs = remoteRefs();
  const tip = refs.get(step);
  if (initial) {
    if (refs.get(main) !== base) refuse('BASE_MOVED');
  } else {
    if (!tip) refuse('STEP_MISSING');
    git(
      [
        'fetch',
        '--no-tags',
        '--no-recurse-submodules',
        '--no-write-fetch-head',
        '--no-auto-maintenance',
        '--refmap=',
        address,
        tip,
      ],
      auth,
    );
    checkAdvance(git, base, tip, 'steps/' + name);
  }
  checkPaths(git, kind, base, name);
  return { git, auth, initial, step, branch, proposal, remoteRefs, refs, tip, refuse };
}

export function checkSpecBase(name, base, token) {
  validateRef('spec', name, base);
  const { refs, proposal } = proposalBase('spec', name, base, token);
  if (refs.has(proposal)) throw Error('SPEC_PROPOSAL_EXISTS');
}

export function prepareStage(kind, name, base, token, readFiles) {
  validateRef(kind, name, base);
  const files = readFiles();
  const { git, auth, initial, step, branch, proposal, remoteRefs, refs, tip, refuse } = proposalBase(
    kind,
    name,
    base,
    token,
  );
  const head = commitFiles(git, kind, base, name, files);
  const wanted = initial
    ? [
        [step, base],
        [proposal, head],
      ]
    : [[proposal, head]];
  if (wanted.some(([ref]) => refs.has(ref))) {
    if (!wanted.every(([ref, sha]) => refs.get(ref) === sha)) refuse('REF_OCCUPIED');
  } else {
    // An empty lease never permits replacing a ref, even with a fast-forward.
    git(
      [
        'push',
        '--atomic',
        '--recurse-submodules=no',
        ...wanted.map(([ref]) => '--force-with-lease=' + ref + ':'),
        address,
        ...wanted.map(([ref, sha]) => sha + ':' + ref),
      ],
      auth,
    );
  }
  if (!initial) {
    // The target may have moved during publication. A retry rereads it without changing our proposal.
    const observed = remoteRefs();
    if (observed.get(proposal) !== head) refuse('REF_OCCUPIED');
    if (observed.get(step) !== tip) refuse('BASE_MOVED');
  }
  return { head, branch, base: initial ? base : tip };
}
