// @ts-check
// The worktrees the loop makes in a checkout: the one a Build fills, and the one the checks of the proposed commit are
// played in (docs/design/journal/510.md). Both are written by the closed Git the host then compares them with. A Git that
// read the `.gitattributes` of the project would write other bytes, and the comparison would call them a change.
import './require-run.mjs';
import { join } from 'node:path';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { hostGit } from '../packages/sandbox/dist/src/tree-fingerprint.js';

/**
 * A new worktree of `checkout`, where the sandbox takes one: `<checkout>/.claude/worktrees/<name>`.
 * @param {string} checkout @param {string} name
 * @param {{ commit: string, branch?: string }} start without a branch, its head is detached
 */
export function linkWorktree(checkout, name, { commit, branch }) {
  const worktree = join(checkout, '.claude', 'worktrees', name);
  const head = branch === undefined ? ['--detach'] : ['-b', branch];
  const env = machineIndependentGitEnvironment({ GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' });
  // No limit of its own: the size of a project is not ours to know, and the job ends by itself.
  hostGit('worktree', checkout, ['worktree', 'add', '-q', ...head, worktree, commit], env, undefined);
  return worktree;
}
