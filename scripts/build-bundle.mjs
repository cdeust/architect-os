// @ts-check
// Transfer the commits of the passes of one Build between disposable runners, each the only child of the one before it.
// Never export the host's Git config, approval directory or checkout. The caller takes the expected values from the
// producing job.
// https://git-scm.com/docs/git-bundle#_specifying_references
import './require-run.mjs';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { StepNameSchema } from '@architect-os/contracts';
import { machineIndependentGitEnvironment, NO_TIME_LIMIT } from '@architect-os/sandbox/git-closed';
import { gitPassRepository, pausedWorkRef } from '../packages/sandbox/dist/src/pass-repository.js';
import { fingerprintTree, hostGit } from '../packages/sandbox/dist/src/tree-fingerprint.js';
import { fetchRevision, whileBytesArrive } from './stage-revision.mjs';

/** @typedef {{step: string, commit: string, parent: string}} Candidate */

// Only the producing job supplies these values. The archive has no manifest to interpret.
export function buildArtifact() {
  const { BUILD_RESULT, BUILD_SHA, BUNDLE_SHA256, EXECUTION_SHA, STEP, RUNNER_TEMP } = process.env;
  const step = StepNameSchema.safeParse(STEP);
  if (
    BUILD_RESULT !== 'success' ||
    !step.success ||
    !BUILD_SHA ||
    !/^[a-f0-9]{40}$/.test(BUILD_SHA) ||
    !BUNDLE_SHA256 ||
    !/^[a-f0-9]{64}$/.test(BUNDLE_SHA256) ||
    !EXECUTION_SHA ||
    !/^[a-f0-9]{40}$/.test(EXECUTION_SHA) ||
    EXECUTION_SHA === BUILD_SHA ||
    !RUNNER_TEMP
  )
    throw Error('BUILD_ARTIFACT_INVALID');
  const temp = realpathSync(RUNNER_TEMP);
  return {
    temp,
    folder: join(temp, 'candidate'),
    candidate: { step: step.data, parent: EXECUTION_SHA, commit: BUILD_SHA, sha256: BUNDLE_SHA256 },
  };
}
/** @param {string} worktree @param {string[]} args */
function git(worktree, args) {
  const env = machineIndependentGitEnvironment({
    GIT_TERMINAL_PROMPT: '0',
    GIT_NO_LAZY_FETCH: '1',
    ...whileBytesArrive,
  });
  try {
    return hostGit('build', worktree, args, env, NO_TIME_LIMIT).toString().trimEnd();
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

/**
 * The commits of the passes, first to last: from the parent to the claimed commit, each with one parent, the one before.
 * @param {string} worktree @param {Candidate} candidate
 */
function passesOf(worktree, { commit, parent }) {
  const range = ['rev-list', '--reverse', '--topo-order', '--parents', commit, '^' + parent];
  let before = parent;
  const passes = git(worktree, range)
    .split('\n')
    .map((line) => {
      const [sha, ...parents] = line.split(' ');
      if (parents.length !== 1 || parents[0] !== before) throw Error('BUILD_BUNDLE_PARENT_MISMATCH');
      return (before = /** @type {string} */ (sha));
    });
  return passes;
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
  passesOf(worktree, candidate);
  mkdirSync(folder, { mode: 0o700 });
  const path = join(folder, 'build.bundle');
  git(worktree, ['bundle', 'create', path, ref, '^' + candidate.parent]);
  verifyHead(worktree, path, candidate.commit, ref);
  return { ...candidate, sha256: await digest(path) };
}

/**
 * Read the commits of the passes into the object store of a checkout that stays at their parent. Answers them, first to
 * last: a receiver that judges each pass moves its checkout from one to the next.
 * @param {string} worktree @param {string} folder @param {Candidate & {sha256: string}} candidate
 */
export async function importBuild(worktree, folder, candidate) {
  const ref = checkout(worktree, candidate, candidate.parent);
  const path = join(folder, 'build.bundle');
  if ((await digest(path)) !== candidate.sha256) throw Error('BUILD_BUNDLE_DIGEST_MISMATCH');
  verifyHead(worktree, path, candidate.commit, ref);
  git(worktree, ['bundle', 'verify', path]);
  git(worktree, ['bundle', 'unbundle', path]);
  return passesOf(worktree, candidate);
}

/** Move a clean checkout to the pass that follows its own. @param {string} worktree @param {string} commit */
export function moveToPass(worktree, commit) {
  git(worktree, ['merge', '--ff-only', '--no-edit', '--no-stat', commit]);
}

/** @param {string} worktree @param {string} folder @param {Candidate & {sha256: string}} candidate */
export async function unpackBuild(worktree, folder, candidate) {
  await importBuild(worktree, folder, candidate);
  moveToPass(worktree, candidate.commit);
  checkout(worktree, candidate, candidate.commit);
}

/**
 * What a Build that waits holds in Git: the passes it refused, on its branch, and the work of the pass that waits, set
 * aside by the host outside every branch. Nothing is written when neither has a commit: Git makes no empty bundle.
 * @param {string} worktree @param {string} path
 * @param {{step: string, parent: string, commit: string, waiting: string, work?: string | undefined}} build
 */
export function packWaiting(worktree, path, { step, parent, commit, waiting, work }) {
  const refs = [
    ...(commit === parent ? [] : ['refs/heads/step/' + step]),
    ...(work === undefined ? [] : [pausedWorkRef(waiting)]),
  ];
  if (refs.length > 0) git(worktree, ['bundle', 'create', path, ...refs, '^' + parent]);
}

/**
 * Read back what `packWaiting` wrote, into a checkout at the parent. Answers the passes it refused, first to last; the
 * work set aside is an object of the store that no reference names yet.
 * @param {string} worktree @param {string} path @param {{step: string, parent: string}} build
 */
export function importWaiting(worktree, path, { step, parent }) {
  if (!existsSync(path)) return [];
  git(worktree, ['bundle', 'verify', path]);
  const heads = git(worktree, ['bundle', 'unbundle', path]).split('\n');
  const tip = heads.find((head) => head.endsWith(' refs/heads/step/' + step));
  return tip === undefined ? [] : passesOf(worktree, { step, parent, commit: tip.slice(0, 40) });
}

/** Name again the work a pass set aside before its Build changed machines. @param {string} worktree @param {string} waiting @param {string} work */
export function keepWork(worktree, waiting, work) {
  gitPassRepository(() => worktree).keepPausedWork(waiting, work);
}

// The job running candidate code has no issuer, API client or delivery key. The public
// parent is the only object it fetches. Keep the launcher's Git directory separate.
export async function prepareGateTree() {
  const { temp, candidate, folder } = buildArtifact();
  const { GITHUB_SHA: destination, BASE_SHA, GITHUB_WORKSPACE: launcher } = process.env;
  if (
    !launcher ||
    !destination ||
    !/^[a-f0-9]{40}$/.test(destination) ||
    destination !== BASE_SHA ||
    realpathSync(launcher) !== realpathSync(join(import.meta.dirname, '..')) ||
    git(launcher, ['rev-parse', 'HEAD']) !== destination
  )
    throw Error('BUILD_GATE_LAUNCHER_INVALID');
  const worktree = mkdtempSync(join(temp, 'gate-'));
  const ref = 'refs/remotes/origin/main';
  git(worktree, ['init', '-q', '-b', 'step/' + candidate.step]);
  git(worktree, fetchRevision(candidate.parent));
  git(worktree, ['merge-base', '--is-ancestor', destination, candidate.parent]);
  git(worktree, ['update-ref', '--no-deref', ref, destination]);
  git(worktree, ['checkout', '-q', '-B', 'step/' + candidate.step, candidate.parent]);
  await unpackBuild(worktree, folder, candidate);
  function verify() {
    checkout(worktree, candidate, candidate.commit);
    if (git(worktree, ['rev-parse', ref]) !== destination) throw Error('BUILD_GATE_DESTINATION_CHANGED');
  }
  verify();
  return { worktree, commit: candidate.commit, destination, verify };
}
