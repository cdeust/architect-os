// @ts-check
import './require-sandbox-room.mjs';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { runStep, stepDependencies } from '@architect-os/sandbox/step-tool';
import { ProcessGate } from '../tools/deliver/dist/src/infrastructure/process-gate.js';
import { packBuild } from './build-bundle.mjs';
import { keepBuild, keepRefusedPasses, relaunch, resumeBuild, waitingHere } from './build-passes.mjs';
import { admitHostedBuild } from './hosted-build.mjs';
import { executionPath, publicErrors, sessionProcess, takeSubscription } from './hosted-launcher.mjs';
import { verifyHostedCommit } from './hosted-build-result.mjs';
import { sessionsSeconds } from './planning-launcher.mjs';
import { takeUp } from './stage-resume.mjs';

/** @typedef {import('./hosted-build.mjs').Admission} Admission */
/** @typedef {import('./build-passes.mjs').Pass} Pass */

/** The step of loop-stage.yml that starts the sessions: what an earlier attempt spent is read from its conclusion. */
const PAID = { job: 'loop / build', step: 'Recheck the Plan and run the admitted Step' };

/**
 * The word job-retry.yml reads, by the reason of a pause: the job run again goes on from what is kept. It runs the job
 * again for the first two by itself; the others wait for the person who puts the account or the runner right.
 * @type {Record<string, string>}
 */
const PAUSED = {
  STEP_MODEL_UNAVAILABLE: 'UNREACHED',
  STEP_TIME_SPENT: 'TIME_SPENT',
  STEP_ACCOUNT_REFUSED: 'ACCOUNT',
  STEP_HOST_UNAVAILABLE: 'HOST_UNAVAILABLE',
};

function context() {
  const {
    STAGE,
    GITHUB_OUTPUT,
    RUNNER_TEMP,
    ARCHITECT_OS_RUNTIME_ROOT: root,
    ARCHITECT_OS_RUN_DIR: run,
  } = process.env;
  if (!root || !run || STAGE !== 'build' || !GITHUB_OUTPUT || !RUNNER_TEMP)
    throw Error('BUILD_CONTEXT_INVALID');
  return { root, run, output: GITHUB_OUTPUT, temp: RUNNER_TEMP };
}

/**
 * Only the admitted parent has the launcher's manifests and scripts. Prepare it before any session edits the tree.
 * Otherwise Node can follow the launcher's workspace links instead.
 * @param {string} worktree @param {NodeJS.ProcessEnv} env
 */
async function prepare(worktree, env) {
  const preparation = new ProcessGate(
    worktree,
    ['npm', 'run', 'typecheck'],
    'reports/build-prepare.log',
    env,
  );
  if ((await preparation.install()) !== 0) throw Error('BUILD_INSTALL_FAILED');
  if ((await preparation.run()) !== 0) throw Error('BUILD_COMPILE_FAILED');
}

/**
 * One pass, played by the code of a workstation. Only the host proxy of a session receives the subscription: Step and its
 * tools receive the runtime binding and the private admission path.
 * @param {ReturnType<typeof context>} at @param {string} PATH @param {string} subscription @param {number} endsAt
 */
const player =
  (at, PATH, subscription, endsAt) =>
  (/** @type {Admission} */ { worktree, path, folder }) => {
    const base = sessionProcess({ root: at.root, run: at.run, PATH, worktree });
    const proc = {
      ...base,
      env: { ...base.env, ARCHITECT_OS_STEP_EVIDENCE: path },
      argv: [process.execPath, 'step', folder],
      stderr: publicErrors((entry) => console.error(JSON.stringify(entry))),
      // What the job is at, line by line: the filter above keeps no other line of the step.
      progress: process.stderr,
    };
    const refused = async () => {
      throw Error('BUILD_SUBSCRIPTION_UNAVAILABLE');
    };
    return runStep(stepDependencies(proc, refused, subscription, endsAt));
  };

/** Only a named refusal may reach the job log: network and Git errors can carry request data. @param {unknown} error */
function publicReason(error) {
  const reason = error instanceof Error ? error.message : '';
  return /^(?:ADMIT|BUILD|LOOP|PLAN|SPEC|STAGE|STEP)_[A-Z_]+$/.test(reason)
    ? reason
    : 'BUILD_PREPARATION_FAILED';
}

/**
 * Leave to a person the passes of a Build that stops for good. The refusal stays the cause the job reports: what cannot be
 * kept is named, never thrown.
 * @param {Admission} first @param {readonly Pass[]} refused @param {string} temp
 */
function leaveRefused(first, refused, temp) {
  if (refused.length === 0) return;
  try {
    keepBuild(first, refused, join(temp, 'refused-build'));
  } catch (error) {
    console.error(publicReason(error));
  }
}

/**
 * What follows a pass, by how its Step ended: the decision alone, without a file or a process (journal 427).
 * @param {{ passed: boolean, refused: boolean, waits: boolean }} facts Step passed the pass, refused it on its work, or
 * left it waiting for the model, the account or the machine; none of the three when it could not judge it.
 */
export function afterPass({ passed, refused, waits }) {
  if (passed) return 'deliver';
  if (refused) return 'relaunch';
  return waits ? 'wait' : 'stop';
}

/**
 * Play one pass after the other until one is accepted, one waits, or one moved nothing. Answers the exit code of the last,
 * with the pass that was accepted.
 * @param {Admission} first @param {{ admission: Admission, refused: Pass[] }} from
 * @param {(admission: Admission) => Promise<number>} play @param {string} temp
 * @returns {Promise<{ status: number, refused: Pass[], accepted?: Pass }>}
 */
async function playPasses(first, { admission, refused }, play, temp) {
  for (;;) {
    const status = await play(admission);
    const at = waitingHere(admission.step);
    const next = afterPass({ passed: status === 0, refused: status === 1, waits: at !== undefined });
    if (next === 'deliver') return { status, refused, accepted: verifyHostedCommit(admission, 'passed') };
    if (next === 'stop') leaveRefused(first, refused, temp);
    if (next === 'wait' && at !== undefined) {
      keepBuild(first, refused, join(temp, 'pause'), { step: admission.step, at });
      console.log('::notice title=Claude session failure::' + PAUSED[at.pause.code]);
    }
    if (next !== 'relaunch') return { status, refused };
    const pass = verifyHostedCommit(admission, 'refused');
    refused = [...refused, pass];
    try {
      admission = relaunch(admission, pass, temp);
    } catch (error) {
      leaveRefused(first, refused, temp);
      throw error;
    }
  }
}

/** The same launcher owns admission and execution, of the first pass and of those its refusals call for. */
export async function runHostedBuild() {
  const at = context();
  const endsAt = Date.now() + sessionsSeconds * 1000;
  const subscription = takeSubscription();
  const PATH = executionPath();
  const kept = join(at.temp, 'paused-session');
  const taken = await takeUp(process.env, PAID, kept);
  const first = await admitHostedBuild();
  const { base, worktree, parent } = first;
  await prepare(worktree, sessionProcess({ root: at.root, run: at.run, PATH, worktree }).env);
  const from =
    taken.mode === 'resume'
      ? resumeBuild(first, kept, taken.session, at.temp)
      : { admission: first, refused: [] };
  const played = await playPasses(first, from, player(at, PATH, subscription, endsAt), at.temp);
  if (played.accepted === undefined) return played.status;
  const { commit } = played.accepted;
  const folder = join(at.temp, 'candidate');
  const { sha256 } = await packBuild(worktree, folder, { step: base, parent, commit });
  keepRefusedPasses(folder, played.refused, base);
  appendFileSync(at.output, 'build_sha=' + commit + '\nbundle_sha256=' + sha256 + '\n');
  return played.status;
}

if (import.meta.main) {
  try {
    process.exitCode = await runHostedBuild();
  } catch (error) {
    console.error(publicReason(error));
    process.exitCode = 2;
  }
}
