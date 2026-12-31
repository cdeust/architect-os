// The job `revert` of bands.yml (docs/design/journal/406.md): reverts one commit of main on a new branch, without a model.
// The commit was found in the list of the detection before it came here. Only the push receives the token.
import './require-run.mjs';
import { appendFileSync } from 'node:fs';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { hostGit } from '../packages/sandbox/dist/src/tree-fingerprint.js';
import { tokenConfiguration } from '../tools/deliver/dist/src/infrastructure/git-repository.js';
import { jobTarget } from './hosted-target.mjs';

const refuse = (code) => {
  throw Error('REVERT_' + code);
};

/** Runs git in the checkout; any failure is the refusal `code`, without what git printed. */
function git(args, code, environment = {}) {
  const env = machineIndependentGitEnvironment({ GIT_TERMINAL_PROMPT: '0', ...environment });
  try {
    return hostGit('revert', process.cwd(), args, env, 60_000).toString().trim();
  } catch {
    return refuse(code);
  }
}

function checkCommit(sha) {
  if (!git(['rev-list', '--first-parent', 'HEAD'], 'GIT_FAILED').split('\n').includes(sha))
    refuse('NOT_ON_MAIN');
  const parents = git(['show', '-s', '--format=%P', sha], 'GIT_FAILED').split(' ');
  // A merge has two sides and git cannot tell which one to undo.
  if (parents.length !== 1 || parents[0] === '') refuse('NOT_ONE_PARENT');
  const paths = git(
    ['diff-tree', '--no-commit-id', '-r', '--name-only', '--no-renames', '-z', sha],
    'GIT_FAILED',
  );
  // GitHub refuses a push that changes a workflow with the token of a job.
  if (paths.split('\0').some((path) => path.startsWith('.github/workflows/'))) refuse('CHANGES_A_WORKFLOW');
}

function push(branch, head, token) {
  const { address } = jobTarget();
  const ref = 'refs/heads/' + branch;
  const auth = tokenConfiguration({ address, token });
  const [held] = git(['ls-remote', '--heads', address, ref], 'REMOTE_UNREAD', auth).split('\t');
  // A rerun makes the same commit: its identity and its dates are those of main.
  if (held === head) return;
  if (held !== '') refuse('BRANCH_EXISTS');
  // An empty lease never replaces a branch, even with a fast-forward.
  git(['push', '--force-with-lease=' + ref + ':', address, head + ':' + ref], 'PUSH_FAILED', auth);
}

try {
  const { BREACH, GITHUB_OUTPUT, GITHUB_SHA, GITHUB_TOKEN, REVERT } = process.env;
  if (!GITHUB_TOKEN || !GITHUB_OUTPUT || !/^ci_test_failure_rate-[0-9-]{10}-3sigma$/.test(BREACH ?? ''))
    refuse('ENVIRONMENT_INVALID');
  if (!/^[0-9a-f]{40}$/.test(REVERT ?? '')) refuse('COMMIT_INVALID');
  if (git(['rev-parse', 'HEAD'], 'GIT_FAILED') !== GITHUB_SHA) refuse('BASE_MOVED');
  checkCommit(REVERT);
  const date = git(['show', '-s', '--format=%cI', 'HEAD'], 'GIT_FAILED');
  const identity = {
    GIT_AUTHOR_NAME: 'Architect OS',
    GIT_AUTHOR_EMAIL: 'bands@architect-os.invalid',
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: 'Architect OS',
    GIT_COMMITTER_EMAIL: 'bands@architect-os.invalid',
    GIT_COMMITTER_DATE: date,
  };
  // Later commits that touch the same lines, or a revert already made, stop here: a person resolves them.
  git(['revert', '--no-edit', REVERT], 'NOT_APPLIED', identity);
  const head = git(['rev-parse', 'HEAD'], 'GIT_FAILED');
  const branch = 'bands/' + BREACH;
  push(branch, head, GITHUB_TOKEN);
  const title = 'Revert ' + REVERT.slice(0, 12) + ' after the breach ' + BREACH;
  appendFileSync(GITHUB_OUTPUT, 'branch=' + branch + '\nhead=' + head + '\ntitle=' + title + '\n');
} catch (error) {
  const known = /^REVERT_[A-Z_]+$/.test(error.message);
  console.error('::error title=Control bands::' + (known ? error.message : 'REVERT_FAILED'));
  process.exitCode = 1;
}
