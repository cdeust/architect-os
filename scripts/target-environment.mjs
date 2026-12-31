// @ts-check
// The project a target declares how to install (`prepare` in its description, docs/design/journal/510.md), for the jobs
// that play its checks. `prepare` plays the commands of the target in a job that holds no secret and packs the one folder
// they fill; `restore` puts that folder back at the same absolute path in another job, and runs nothing of it: an
// installed environment holds its own path, and a check names its programs by it. The commands are code we did not write,
// so what they leave is judged only where it is used, in the sandbox of the checks.
import './require-run.mjs';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  createReadStream,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { runToEnd, runToFile } from '../tools/deliver/dist/src/infrastructure/host-process.js';
import { jobTarget, launcher } from './hosted-target.mjs';

/** The programs of the machine alone: nothing the launcher installed or the job was given is found first. */
const PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

/** @param {string} temp the folder of this job @returns {Record<string, string>} all a command of a target is told */
function closedEnvironment(temp) {
  const own = (/** @type {string} */ name) => mkdtempSync(join(temp, 'prepare-' + name + '-'));
  return { PATH, HOME: own('home'), TMPDIR: own('tmp'), LANG: 'C.UTF-8', CI: 'true' };
}

/** @param {string} path */
async function digest(path) {
  if (!lstatSync(path).isFile()) throw Error('TARGET_ENVIRONMENT_MISMATCH');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * The folder the target declares, which nothing of this job holds yet: neither the launcher, nor the folder of the job,
 * nor a folder that was there before.
 * @param {string} declared @param {string} temp
 */
function vacant(declared, temp) {
  const outside = [launcher, temp].every((folder) => relative(folder, declared).startsWith('../'));
  if (!outside || lstatSync(declared, { throwIfNoEntry: false })) throw Error('TARGET_ENVIRONMENT_OCCUPIED');
  mkdirSync(dirname(declared), { recursive: true });
  if (realpathSync(dirname(declared)) !== dirname(declared)) throw Error('TARGET_ENVIRONMENT_OCCUPIED');
  return declared;
}

/** @param {string[]} args @param {string} temp */
function tar(args, temp) {
  if (runToEnd('tar', args, temp, { PATH, LANG: 'C.UTF-8' })?.status !== 0)
    throw Error('TARGET_ENVIRONMENT_ARCHIVE_FAILED');
}

/**
 * @typedef {{ temp: string, root: string, archive: string,
 *   prepare?: { environment: string, commands: string[][] } | undefined }} Job
 */

/** @param {Job} job @param {string | undefined} output */
async function install({ temp, root, archive, prepare }, output) {
  if (!prepare) return;
  const environment = vacant(prepare.environment, temp);
  const env = closedEnvironment(temp);
  for (const [index, [program = '', ...args]] of prepare.commands.entries()) {
    const log = join(temp, 'prepare-' + index + '.log');
    const status = await runToFile(program, args, root, log, env);
    // One text by command, quoted: a line of the target that starts by `::` would be an order to the runner.
    console.error(JSON.stringify({ command: [program, ...args], status, said: readFileSync(log, 'utf8') }));
    if (status !== 0) throw Error('TARGET_PREPARATION_FAILED');
  }
  if (!lstatSync(environment, { throwIfNoEntry: false })?.isDirectory())
    throw Error('TARGET_ENVIRONMENT_ABSENT');
  mkdirSync(dirname(archive), { mode: 0o700 });
  tar(['-cf', archive, '-C', environment, '.'], temp);
  if (output) appendFileSync(output, 'sha256=' + (await digest(archive)) + '\n');
}

/**
 * The archive comes from a job that ran the code of the target. It is the one the workflow names by its digest, and it is
 * read into a new, empty folder, without the option that would let a member leave it.
 * source: https://www.gnu.org/software/tar/manual/html_section/Security.html#Security-rules-of-thumb
 * @param {Job} job @param {string | undefined} sha256
 */
async function restore({ temp, archive, prepare }, sha256) {
  if (!prepare) return;
  if (!sha256 || (await digest(archive)) !== sha256) throw Error('TARGET_ENVIRONMENT_MISMATCH');
  const environment = vacant(prepare.environment, temp);
  mkdirSync(environment, { mode: 0o755 });
  tar(['-xf', archive, '-C', environment, '--no-same-owner'], temp);
}

try {
  const { RUNNER_TEMP, GITHUB_OUTPUT, ENVIRONMENT_SHA256 } = process.env;
  const { foreign, root, prepare } = jobTarget();
  if (!foreign || !RUNNER_TEMP) throw Error('TARGET_ENVIRONMENT_INVALID');
  const temp = realpathSync(RUNNER_TEMP);
  const job = { temp, root, prepare, archive: join(temp, 'environment', 'environment.tar') };
  if (process.argv[2] === 'prepare') await install(job, GITHUB_OUTPUT);
  else if (process.argv[2] === 'restore') await restore(job, ENVIRONMENT_SHA256);
  else throw Error('TARGET_ENVIRONMENT_INVALID');
} catch (error) {
  const code = error instanceof Error ? error.message : '';
  console.error(/^(?:TARGET|HOSTED)_[A-Z_]+$/.test(code) ? code : 'TARGET_PREPARATION_FAILED');
  process.exitCode = 1;
}
