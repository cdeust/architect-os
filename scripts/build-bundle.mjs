// @ts-check
// Transfer a single child commit between disposable runners. Never export the host's Git config,
// approval directory or checkout. The caller takes the expected values from the producing job.
// https://git-scm.com/docs/git-bundle#_specifying_references
import './require-run.mjs';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { StepNameSchema } from '@architect-os/contracts';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { fingerprintTree, hostGit } from '../packages/sandbox/dist/src/tree-fingerprint.js';

/** @typedef {{step: string, commit: string, parent: string}} Candidate */
/** @param {string} worktree @param {string[]} args */
function git(worktree, args) {
  const env = machineIndependentGitEnvironment({ GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' });
  try {
    return hostGit('build', worktree, args, env, 60_000).toString().trimEnd();
  } catch {
    // Neither a Git error nor a bundle header is suitable for the workflow log.
    throw Error('BUILD_BUNDLE_GIT_FAILED');
  }
}

/** @param {string} worktree @param {Candidate} candidate @param {string} head */
function checkout(worktree, { step, commit, parent }, head) {
  const ref = 'refs/heads/step/' + step;
  if (
    !StepNameSchema.safeParse(step).success ||
    ![commit, parent].every((sha) => /^[0-9a-f]{40}$/.test(sha)) ||
    commit === parent ||
    git(worktree, ['symbolic-ref', 'HEAD']) !== ref
  )
    throw Error('BUILD_BUNDLE_CONTEXT_INVALID');
  const snapshot = fingerprintTree(worktree);
  if (!snapshot.clean || snapshot.commit !== head) throw Error('BUILD_BUNDLE_CHECKOUT_CHANGED');
  return ref;
}

/** @param {string} worktree @param {Candidate} candidate */
function child(worktree, { commit, parent }) {
  if (git(worktree, ['rev-list', '--parents', '-1', commit]) !== commit + ' ' + parent)
    throw Error('BUILD_BUNDLE_PARENT_MISMATCH');
}

/** @param {string} path */
async function digest(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || realpathSync(path) !== path)
    throw Error('BUILD_BUNDLE_FILE_INVALID');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/** @param {string} worktree @param {string} path @param {string} commit @param {string} ref */
function verifyHead(worktree, path, commit, ref) {
  if (git(worktree, ['bundle', 'list-heads', path]) !== commit + ' ' + ref)
    throw Error('BUILD_BUNDLE_HEAD_MISMATCH');
}

/** @param {string} worktree @param {string} folder @param {Candidate} candidate */
export async function packBuild(worktree, folder, candidate) {
  const ref = checkout(worktree, candidate, candidate.commit);
  child(worktree, candidate);
  mkdirSync(folder, { mode: 0o700 });
  const path = join(folder, 'build.bundle');
  git(worktree, ['bundle', 'create', path, ref, '^' + candidate.parent]);
  verifyHead(worktree, path, candidate.commit, ref);
  return { ...candidate, sha256: await digest(path) };
}

/** @param {string} worktree @param {string} folder @param {Candidate & {sha256: string}} candidate */
export async function unpackBuild(worktree, folder, candidate) {
  const ref = checkout(worktree, candidate, candidate.parent);
  const path = join(folder, 'build.bundle');
  if ((await digest(path)) !== candidate.sha256) throw Error('BUILD_BUNDLE_DIGEST_MISMATCH');
  verifyHead(worktree, path, candidate.commit, ref);
  git(worktree, ['bundle', 'verify', path]);
  git(worktree, ['bundle', 'unbundle', path]);
  child(worktree, candidate);
  git(worktree, ['merge', '--ff-only', '--no-edit', '--no-stat', candidate.commit]);
  checkout(worktree, candidate, candidate.commit);
}
