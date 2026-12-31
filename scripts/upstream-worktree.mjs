// @ts-check
// `upstream-worktree.mjs <checkout>`: the worktree of a target where `upstream / check` plays its checks, at the commit
// the job checked out (docs/design/journal/510.md).
import './require-run.mjs';
import { realpathSync } from 'node:fs';
import { linkWorktree } from './linked-worktree.mjs';

try {
  linkWorktree(realpathSync(String(process.argv[2])), 'upstream', { commit: 'HEAD' });
} catch {
  // What git printed can hold a word of the target.
  console.error('UPSTREAM_WORKTREE_FAILED');
  process.exitCode = 1;
}
