// @ts-check
// Before a hosted job works on a target, puts its repository beside the launcher (docs/design/journal/510.md): the
// checkout of the commit the event names, on the default branch, and the description that commit holds. The files of the
// target are data: nothing of them runs here. In the launcher's own repository there is nothing to put anywhere.
import './require-run.mjs';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { parse } from 'yaml';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { DECLARED_TARGET, LAUNCHER_REPOSITORY } from '@architect-os/sandbox/delivery-target';
import { ERROR_BASE_PATH, readErrorBase } from '../packages/sandbox/dist/src/error-base.js';
import { hostGit } from '../packages/sandbox/dist/src/tree-fingerprint.js';
import { hostTarget } from '../tools/deliver/dist/src/infrastructure/host-target.js';
import { tokenConfiguration } from '../tools/deliver/dist/src/infrastructure/git-repository.js';
import { requireBuildTarget } from '../tools/deliver/dist/src/infrastructure/hosted-delivery.js';
import { jobTarget, launcher, targetPlace } from './hosted-target.mjs';
import { fetchRevision } from './stage-revision.mjs';

const NOT_FROZEN = 'TARGET_LAUNCHER_NOT_FROZEN';
/** Where GitHub reads the workflows of a repository. */
const WORKFLOWS = '.github/workflows/';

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
 * Every job of a workflow that calls the launcher: the commit after the `@`, and the one it names in `launcher`. GitHub
 * reads the name of a repository in any case.
 * @param {string} text @returns {{ at: string | undefined, named: unknown }[]}
 */
function launcherCalls(text) {
  // A file that does not name the launcher is the project's own: what it holds is not judged.
  if (!text.toLowerCase().includes(LAUNCHER_REPOSITORY)) return [];
  /** @type {{ uses?: unknown, with?: { launcher?: unknown } }[]} */
  const jobs = Object.values(parse(text, { logLevel: 'error' })?.jobs ?? {});
  return jobs.flatMap(({ uses, with: given }) => {
    const [called = '', at] = String(uses).toLowerCase().split('@');
    return called.startsWith(LAUNCHER_REPOSITORY + '/') ? [{ at, named: given?.launcher }] : [];
  });
}

/**
 * The target calls this launcher at one commit, the one this checkout is at: `uses: <launcher>/<path>@<commit>`, the
 * same in the input, in the workflow that started this job and in every other one. A branch or a tag there would let
 * another code than the accepted one receive the secrets or write in the target; two commits would mix two loops.
 * @param {ReadonlyMap<string, string>} workflows every workflow of the target, by its path
 * @param {string} caller the path of the one that called this launcher @param {string} frozen
 */
function requireFrozenCalls(workflows, caller, frozen) {
  const head = git(launcher, ['rev-parse', 'HEAD'], NOT_FROZEN).toString().trim();
  const frozenIn = (/** @type {string} */ text) =>
    launcherCalls(text).map(({ at, named }) => at === frozen && named === frozen);
  let calls;
  try {
    calls = new Map([...workflows].map(([path, text]) => [path, frozenIn(text)]));
  } catch {
    // It names the launcher and is not a workflow: nothing says which commit it would call.
    throw Error(NOT_FROZEN);
  }
  if (head !== frozen || !calls.get(caller)?.length || [...calls.values()].flat().includes(false))
    throw Error(NOT_FROZEN);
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
  const listed = git(root, ['ls-tree', '-z', '--name-only', GITHUB_SHA, WORKFLOWS], 'TARGET_FILE_ABSENT');
  const paths = listed
    .toString()
    .split('\0')
    .filter((name) => /\.ya?ml$/.test(name));
  const workflows = new Map(paths.map((name) => [name, committed(name).toString()]));
  requireFrozenCalls(workflows, file, AOS_LAUNCHER);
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
