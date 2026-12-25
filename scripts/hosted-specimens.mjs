// @ts-check
// The four commands of specimens.yml (docs/design/journal/433.md), run by the trusted checkout of main. What a branch
// brings is read from its commit, as text: no program of it runs, and no job that reads it writes to it.
import './require-sandbox-room.mjs';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { decisionsIn, isUnanswered, SILENCE } from '@architect-os/contracts';
import { saysNothing } from '@architect-os/sandbox/github-answer';
import { committedTree } from '../packages/sandbox/dist/src/committed-tree.js';
import { GitHubForge } from '../tools/loop/dist/src/infrastructure/github-forge.js';
import {
  basesOf,
  delivered,
  deliveryOf,
  EVIDENCE,
  REGISTER,
  replaysOf,
  specimensAt,
} from '../packages/sandbox/dist/src/hosted-specimens.js';
import { runSpecimens, specimenDependencies } from '../packages/sandbox/dist/src/specimen-tool.js';
import {
  issueSpecimenAdmission,
  productionAdmissionHost,
} from '../packages/sandbox/dist/src/step-admission-issuer.js';
import { NATIVE, nativePinOf, pathOfNative, sessionProcess, takeSubscription } from './hosted-launcher.mjs';
import { branchOf } from './specimen-branch.mjs';

const { env } = process;
const root = process.cwd();
/** The launcher of main: this checkout. */
const own = join(root, 'packages/sandbox');
const decide = decisionsIn(readFileSync(join(root, 'rattle/tables/specimen_replay.tsv'), 'utf8'));

const API = 'https://api.github.com';

/** The jobs one matrix may start; more replays than that share them, one after the other. */
// source: https://docs.github.com/en/actions/reference/limits, "Job matrix": 256 jobs per workflow run
const MATRIX_JOBS = 256;

/** @param {string} line */
const say = (line) => {
  console.log(line);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, line + '\n');
};

/** @param {string} name @param {string} value */
const output = (name, value) => appendFileSync(String(env.GITHUB_OUTPUT), name + '=' + value + '\n');

/** @param {string} name */
const required = (name) => {
  const value = env[name];
  if (!value) throw Error('SPECIMEN_ENVIRONMENT_INVALID');
  return value;
};

/** The text of the lock file of a commit. @param {string} commit */
function lockAt(commit) {
  const tree = committedTree(root, ['package-lock.json'], undefined, commit);
  return tree.bytes([...tree.entries]).join('');
}

/**
 * What the launcher of main gives to the specimens of a branch. GitHub says which of the commits they start from are in
 * the history of main: the checkout of a job holds one commit of it.
 * @param {ReturnType<typeof specimensAt>} branch @param {string | undefined} token
 */
async function owedBy(branch, token) {
  const forge = new GitHubForge({
    api: API,
    repository: 'cdeust/architect-os',
    token: String(token),
    saysNothing,
  });
  const merged = new Set();
  for (const base of basesOf(branch))
    if (await forge.descends(base, required('GITHUB_SHA'))) merged.add(base);
  return replaysOf(decide, specimensAt(root, 'HEAD'), branch, merged);
}

/** Says what is refused, then what is owed, one line for each specimen and model. */
function sayReplays(/** @type {string} */ owed, /** @type {Awaited<ReturnType<typeof owedBy>>} */ replays) {
  for (const reason of replays.refused) say('- refused: ' + reason);
  for (const { specimen, model, sessions } of replays.plays)
    say('- ' + owed + ': ' + specimen + ' ' + model + ', ' + sessions + ' to play');
}

/** Says what a branch gets at `commit`, and gives it. @param {string} commit */
async function gets(commit) {
  const replays = await owedBy(specimensAt(root, commit), env.GITHUB_TOKEN);
  sayReplays('owed', replays);
  if (replays.plays.length + replays.refused.length === 0) say('- every specimen of the branch is settled');
  return replays;
}

/** What the branch owes, as the matrix of the job that plays it. */
async function plan() {
  const head = branchOf(env.BRANCH, env.GITHUB_TOKEN).head();
  say('Specimens of ' + env.BRANCH + ' at ' + head);
  const { plays, refused } = await gets(head);
  const replays = plays.flatMap(({ sessions, ...replay }) => Array.from({ length: sessions }, () => replay));
  const jobs = Array.from({ length: Math.min(replays.length, MATRIX_JOBS) }, (_, job) => ({
    name: job + 1 + ' ' + replays[job]?.specimen,
    replays: replays.filter((_replay, index) => index % MATRIX_JOBS === job),
  }));
  output('head', head);
  output('jobs', JSON.stringify(jobs));
  // Nothing is to be played: what is refused is the answer.
  return plays.length === 0 && refused.length > 0 ? 1 : 0;
}

/**
 * The Claude Code that the branch pins, as a package of its own for `npm ci`: its version and the digest of its archive,
 * which npm checks. Where it comes from and what else is installed are not the branch's to say.
 * @param {string} lock
 */
function packageOf(lock) {
  const pin = nativePinOf(lock);
  if (!pin || !/^\d+\.\d+\.\d+$/.test(pin.version)) throw Error('SPECIMEN_CLAUDE_CODE_UNPINNED');
  const { version, integrity } = pin;
  const own = { name: 'claude-code', version: '0.0.0', private: true, dependencies: { [NATIVE]: version } };
  const file = NATIVE.slice(NATIVE.indexOf('/') + 1) + '-' + version + '.tgz';
  const resolved = 'https://registry.npmjs.org/' + NATIVE + '/-/' + file;
  return {
    'package.json': own,
    'package-lock.json': {
      name: own.name,
      version: own.version,
      lockfileVersion: 3,
      requires: true,
      packages: { '': own, ['node_modules/' + NATIVE]: { version, resolved, integrity } },
    },
  };
}

/** Writes that package, for the step that installs it. */
function claudeCode() {
  const head = required('HEAD_SHA');
  branchOf(env.BRANCH, env.GITHUB_TOKEN).fetch(head);
  const folder = join(required('RUNNER_TEMP'), 'claude-code');
  mkdirSync(folder, { mode: 0o700 });
  for (const [name, content] of Object.entries(packageOf(lockAt(head))))
    writeFileSync(join(folder, name), JSON.stringify(content));
  return 0;
}

/**
 * The word job-retry.yml reads, by what kept a session from being a replay (`sessionIncident`). It runs the job again for
 * the first two by itself; the last waits for the person who puts the account right.
 * @type {Record<string, string>}
 */
const INCIDENTS = { 'rate-limit': 'UNREACHED', upstream: 'UNREACHED', authentication: 'ACCOUNT' };

/**
 * What a replay says in a public log: the code of its refusal and the class of its incident, never the words of a
 * session. The incident is kept, for the job to stop at it.
 */
function publicWords() {
  /** @type {{ incident?: string }} */
  const heard = {};
  const errors = new Writable({
    write(chunk, _encoding, done) {
      const [, code, incident] =
        /^architect-os specimens: ([A-Z][A-Z_]+)(?: ([a-z]+(?:-[a-z]+)*)(?=\n$))?/.exec(String(chunk)) ?? [];
      if (code) say('- ' + code + (incident ? ' ' + incident : ''));
      if (code === 'SPECIMEN_SESSION_NOT_SERVED') heard.incident = incident;
      done();
    },
  });
  const words = new Writable({
    write(chunk, _encoding, done) {
      say('- ' + String(chunk).trimEnd());
      done();
    },
  });
  return { heard, errors, words };
}

/**
 * What a specimen starts from, and the receipt of one that builds, issued by the host of this job on the bytes of the
 * branch.
 * @param {ReturnType<typeof specimensAt>} branch @param {string} id
 */
function startOf(branch, id) {
  const { specimens } = JSON.parse(branch.readSpecimens());
  const { tool, base } = specimens.find((/** @type {{ id: string }} */ specimen) => specimen.id === id);
  if (tool !== 'code.json') return { base };
  const host = {
    ...productionAdmissionHost(own),
    readLauncher: branch.readLauncher,
    specimens: () => branch,
    specimensCommitted: () => true,
  };
  return { base, receipt: issueSpecimenAdmission(id, host).path };
}

/**
 * Plays one session of this job, by its place in `REPLAYS`, into a folder of its own: the run that plays it is the one
 * its line names. The credential of the model leaves the environment first.
 * @param {string} index
 */
async function replay(index) {
  const subscription = takeSubscription();
  const temporary = required('RUNNER_TEMP');
  const commit = required('HEAD_SHA');
  const { specimen, model } = JSON.parse(required('REPLAYS'))[index];
  const folder = join(temporary, 'replays', index);
  if (existsSync(join(folder, 'line.json'))) {
    say('- ' + specimen + ' ' + model + ' was played by an earlier attempt');
    return 0;
  }
  const { fetch } = branchOf(env.BRANCH, env.GITHUB_TOKEN);
  delete env.GITHUB_TOKEN;
  fetch(commit);
  const branch = specimensAt(root, commit);
  const { base, receipt } = startOf(branch, specimen);
  fetch(base);
  const proc = sessionProcess({
    root: required('ARCHITECT_OS_RUNTIME_ROOT'),
    run: required('ARCHITECT_OS_RUN_DIR'),
    PATH: pathOfNative(join(temporary, 'claude-code'), lockAt(commit)),
    worktree: root,
  });
  const { heard, errors, words } = publicWords();
  const session = {
    ...proc,
    env: { ...proc.env, ARCHITECT_OS_SPECIMEN_EVIDENCE: receipt },
    stderr: errors,
    stdout: words,
  };
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const status = await runSpecimens({
    ...specimenDependencies(session, own, subscription),
    ...branch,
    arguments: ['replay', specimen, model],
    // The register comes with its line added: the line alone is what this session played.
    writeResults: (text) => writeFileSync(join(folder, 'line.json'), text.slice(branch.readResults().length)),
    writeEvidence: (_file, text) => writeFileSync(join(folder, 'evidence.json'), text),
  });
  // 0 and 1 are answers, a specimen that held and one that missed: the register keeps both.
  if (status < 2) return 0;
  const word = INCIDENTS[heard.incident ?? ''];
  if (word) console.log('::notice title=Claude session failure::' + word);
  return status;
}

/** What the jobs played, each in its folder: the artifact of the job, then the replay. @param {string} folder */
const keptIn = (folder) =>
  (existsSync(folder) ? readdirSync(folder, { recursive: true, encoding: 'utf8' }) : [])
    .filter((path) => path.endsWith('line.json'))
    .sort()
    .map((path) => ({
      line: readFileSync(join(folder, path), 'utf8').trimEnd(),
      evidence: readFileSync(join(folder, path, '..', 'evidence.json'), 'utf8'),
    }));

/** Adds what was played to the branch as it is now, then says what it still owes. */
async function deliver() {
  const branch = branchOf(env.BRANCH, required('GH_TOKEN'));
  const played = keptIn(join(required('RUNNER_TEMP'), 'replays'));
  // Each turn follows a push of somebody else: it ends when this one comes first.
  for (;;) {
    const head = branch.head();
    const sources = specimensAt(root, head);
    const delivery = deliveryOf(decide, sources, played);
    const files = Object.entries(delivery.evidence).map(([file, text]) => [EVIDENCE + '/' + file, text]);
    // The whole register is checked as it will be, before anything is pushed.
    const left = await owedBy(delivered(sources, delivery), env.GH_TOKEN);
    const message = 'Record ' + files.length + ' hosted replays of the specimens';
    const all = Object.fromEntries([[REGISTER, delivery.register], ...files]);
    if (files.length > 0 && !branch.commit(head, all, message)) continue;
    say('Added ' + files.length + ' replays to ' + env.BRANCH);
    sayReplays('still owed', left);
    // What was played is kept: the job that says red for the rest is a step of its own, which job-retry.yml knows.
    output('owed', String(left.plays.length + left.refused.length));
    return 0;
  }
}

/** @type {Record<string, (...given: string[]) => number | Promise<number>>} */
const COMMANDS = { plan, 'claude-code': claudeCode, replay, deliver };

try {
  const [, , name = '', ...given] = process.argv;
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command || command.length !== given.length)
    throw Error('SPECIMENS_USAGE plan | claude-code | replay <index> | deliver');
  process.exitCode = await command(...given);
} catch (error) {
  // The word for which job-retry.yml starts the job again (docs/design/journal/445.md).
  if (isUnanswered(error)) console.log(SILENCE);
  // The log is public: a refusal of this repository by its name, and the kind of any other failure.
  const message = error instanceof Error ? error.message : '';
  const named = /^(?:SPECIMENS?|ADMIT|STAGE|LOOP|RUNTIME)_[A-Z_]+/.test(message)
    ? message
    : 'SPECIMEN_FAILED';
  console.error('architect-os specimens: ' + named);
  process.exitCode = 2;
}
