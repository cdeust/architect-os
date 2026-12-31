// @ts-check
// Before a hosted job works on a target, puts its repository beside the launcher (docs/design/journal/510.md): the
// checkout of the commit the event names, on the default branch, and the description that commit holds. The files of the
// target are data: nothing of them runs here. In the launcher's own repository there is nothing to put anywhere.
import './require-run.mjs';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { DECLARED_TARGET, LAUNCHER_REPOSITORY } from '@architect-os/sandbox/delivery-target';
import { ERROR_BASE_PATH, readErrorBase } from '../packages/sandbox/dist/src/error-base.js';
import { hostGit } from '../packages/sandbox/dist/src/tree-fingerprint.js';
import { hostTarget } from '../tools/deliver/dist/src/infrastructure/host-target.js';
import { tokenConfiguration } from '../tools/deliver/dist/src/infrastructure/git-repository.js';
import { requireBuildTarget } from '../tools/deliver/dist/src/infrastructure/hosted-delivery.js';
import { jobTarget, launcher, targetPlace } from './hosted-target.mjs';
import { fetchRevision } from './stage-revision.mjs';

/** @param {string} cwd @param {string[]} args @param {string} code @param {Record<string, string>} [own] */
function git(cwd, args, code, own = {}) {
  const env = machineIndependentGitEnvironment({ GIT_TERMINAL_PROMPT: '0', ...own });
  try {
    // No limit of its own: the size of a target is not ours to know, and the job ends by itself.
    return hostGit('target', cwd, args, env, undefined);
  } catch {
    // What git printed can hold a word of the target or of the forge.
    throw Error(code);
  }
}

/**
 * The commit this launcher was called at is frozen, by the caller the target holds: `uses: <launcher>/<path>@<commit>`,
 * the same in the input. A branch or a tag there would let another code than the accepted one receive the secrets.
 * @param {string} caller the workflow of the target that called this one @param {string} frozen
 */
function requireFrozenCall(caller, frozen) {
  const head = git(launcher, ['rev-parse', 'HEAD'], 'TARGET_LAUNCHER_NOT_FROZEN').toString().trim();
  const calls = [...caller.matchAll(/^\s*uses:\s*([^\s@]+)@(\S+)/gm)].filter(([, called]) =>
    called?.startsWith(LAUNCHER_REPOSITORY + '/'),
  );
  if (head !== frozen || calls.length === 0 || calls.some(([, , at]) => at !== frozen))
    throw Error('TARGET_LAUNCHER_NOT_FROZEN');
}

/** @param {{ root: string, path: string }} place @param {NodeJS.ProcessEnv} env */
function placeForeign({ root, path }, env) {
  const { AOS_LAUNCHER = '', GITHUB_REF, GITHUB_REPOSITORY, GITHUB_SHA = '', GITHUB_TOKEN: token } = env;
  const address = 'https://github.com/' + GITHUB_REPOSITORY;
  const file = env.GITHUB_WORKFLOW_REF?.slice(GITHUB_REPOSITORY?.length).match(/^\/([^@]+)@/)?.[1];
  if (!token || !file) throw Error('TARGET_ENVIRONMENT_INVALID');
  mkdirSync(root, { mode: 0o700 });
  git(root, ['init', '-q'], 'TARGET_CHECKOUT_FAILED');
  git(root, ['remote', 'add', 'origin', address], 'TARGET_CHECKOUT_FAILED');
  const fetch = fetchRevision(address, GITHUB_SHA);
  git(root, [...fetch, '--depth=1'], 'TARGET_CHECKOUT_FAILED', tokenConfiguration({ address, token }));
  git(root, ['checkout', '-q', '--detach', GITHUB_SHA], 'TARGET_CHECKOUT_FAILED');
  /** @param {string} name */
  const committed = (name) => git(root, ['cat-file', 'blob', GITHUB_SHA + ':' + name], 'TARGET_FILE_ABSENT');
  requireFrozenCall(committed(file).toString(), AOS_LAUNCHER);
  writeFileSync(path, committed(DECLARED_TARGET), { flag: 'wx', mode: 0o400 });
  if (jobTarget(env).ref !== GITHUB_REF) throw Error('TARGET_DESTINATION_NOT_DEFAULT_BRANCH');
  const described = hostTarget(path);
  if (described.ok) requireBuildTarget(described.target, GITHUB_REPOSITORY);
  // Step reads the errors of the target before it builds: absent, a Build would be refused after a paid Spec and Plan.
  if (typeof readErrorBase(committed(ERROR_BASE_PATH).toString()) === 'string')
    throw Error('TARGET_ERROR_BASE_INVALID');
}

try {
  const { foreign, ...place } = targetPlace();
  if (foreign) placeForeign(place, process.env);
  else if (process.env.AOS_LAUNCHER) throw Error('TARGET_LAUNCHER_UNEXPECTED');
  // The job that opens a pull request has no checkout: it compares the application of its token with this one.
  const { GITHUB_OUTPUT: output } = process.env;
  if (output) appendFileSync(output, 'application=' + jobTarget().application + '\n');
} catch (error) {
  const code = error instanceof Error ? error.message : '';
  console.error(/^(?:TARGET|HOSTED|BUILD_DELIVERY)_[A-Z_]+$/.test(code) ? code : 'TARGET_PLACEMENT_FAILED');
  process.exitCode = 1;
}
