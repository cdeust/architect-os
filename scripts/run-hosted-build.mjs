// @ts-check
import './require-sandbox-room.mjs';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { runStep, stepDependencies } from '@architect-os/sandbox/step-tool';
import { ProcessGate } from '../tools/deliver/dist/src/infrastructure/process-gate.js';
import { packBuild } from './build-bundle.mjs';
import { keepRefusedPasses, relaunch } from './build-passes.mjs';
import { admitHostedBuild } from './hosted-build.mjs';
import { executionPath, publicErrors, sessionProcess, takeSubscription } from './hosted-launcher.mjs';
import { verifyHostedCommit } from './hosted-build-result.mjs';
import { keepRefusedBuild, publicPass, unservedSession } from './refused-build.mjs';

/** @typedef {import('./hosted-build.mjs').Admission} Admission */
/** @typedef {{ pass: import('./build-passes.mjs').Pass, line: ReturnType<typeof publicPass> }} Refused */

function context() {
  const {
    STAGE,
    STAGE_ATTEMPT,
    GITHUB_RUN_ATTEMPT,
    GITHUB_OUTPUT,
    RUNNER_TEMP,
    ARCHITECT_OS_RUNTIME_ROOT: root,
    ARCHITECT_OS_RUN_DIR: run,
  } = process.env;
  if (
    !root ||
    !run ||
    STAGE !== 'build' ||
    !STAGE_ATTEMPT ||
    !/^[1-9][0-9]*$/.test(STAGE_ATTEMPT) ||
    STAGE_ATTEMPT !== GITHUB_RUN_ATTEMPT
  )
    throw Error('BUILD_ATTEMPT_MISMATCH');
  if (!GITHUB_OUTPUT || !RUNNER_TEMP) throw Error('BUILD_CONTEXT_INVALID');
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

/** @param {unknown} entry a line of the public log */
const say = (entry) => console.error(JSON.stringify(entry));

/**
 * One pass, played by the code of a workstation. Only the host proxy of a session receives the subscription: Step and its
 * tools receive the runtime binding and the private admission path. Answers its exit code, with the refusal it named.
 * @param {ReturnType<typeof context>} at @param {string} PATH @param {ReturnType<typeof takeSubscription>} subscription
 */
const player =
  (at, PATH, subscription) =>
  async (/** @type {Admission} */ { worktree, path, folder }) => {
    const base = sessionProcess({ root: at.root, run: at.run, PATH, worktree });
    let named = 'BUILD_STEP_FAILED';
    const proc = {
      ...base,
      env: { ...base.env, ARCHITECT_OS_STEP_EVIDENCE: path },
      argv: [process.execPath, 'step', folder],
      stderr: publicErrors((entry) => {
        if ('step_refusal' in entry) named = entry.step_refusal;
        say(entry);
      }),
    };
    const unavailable = async () => {
      throw Error('BUILD_SUBSCRIPTION_UNAVAILABLE');
    };
    return { status: await runStep(stepDependencies(proc, unavailable, subscription)), named };
  };

/** Only a named refusal may reach the job log: network and Git errors can carry request data. @param {unknown} error */
function publicReason(error) {
  const reason = error instanceof Error ? error.message : '';
  return /^(?:ADMIT|BUILD|LOOP|PLAN|SPEC|STEP)_[A-Z_]+$/.test(reason) ? reason : 'BUILD_PREPARATION_FAILED';
}

/**
 * Play one pass after the other until one is accepted or none follows, and give the accepted one with the refused passes
 * before it to the next job.
 * @param {Admission} first @param {ReturnType<typeof player>} play @param {ReturnType<typeof context>} at
 * @param {Refused[]} refused the passes refused so far, which the caller keeps when this call ends without an accepted one
 */
async function playPasses(first, play, { temp, output }, refused) {
  const { base, parent, worktree } = first;
  for (let admission = first; ;) {
    const { status, named } = await play(admission);
    // 1 is a refused pass, with its commit. Any other failure left nothing to correct.
    if (status !== 0 && status !== 1) return { status, reason: named };
    const pass = verifyHostedCommit(admission, status === 0 ? 'passed' : 'refused');
    const line = publicPass(pass);
    say(line);
    if (status === 0) {
      const folder = join(temp, 'candidate');
      const { commit } = pass;
      const { sha256 } = await packBuild(worktree, folder, { step: base, parent, commit });
      keepRefusedPasses(
        folder,
        refused.map((before) => before.pass),
      );
      appendFileSync(output, 'build_sha=' + commit + '\nbundle_sha256=' + sha256 + '\n');
      return { status, reason: undefined };
    }
    refused.push({ pass, line });
    const unserved = unservedSession(pass);
    if (unserved) {
      say({ session_not_served: unserved });
      throw Error('BUILD_SESSION_NOT_SERVED');
    }
    admission = relaunch(admission, pass, temp);
  }
}

/** The same launcher owns admission and execution, of the first pass and of those its refusals call for. */
export async function runHostedBuild() {
  const at = context();
  const subscription = takeSubscription();
  const PATH = executionPath();
  const first = await admitHostedBuild();
  const { worktree } = first;
  await prepare(worktree, sessionProcess({ root: at.root, run: at.run, PATH, worktree }).env);
  /** @type {Refused[]} */
  const refused = [];
  /** @param {string} reason */
  const leave = (reason) => {
    if (refused.length > 0)
      say({ evidence: keepRefusedBuild(first, refused, reason, join(at.temp, 'refused-build')) });
  };
  try {
    const { status, reason } = await playPasses(first, player(at, PATH, subscription), at, refused);
    if (reason !== undefined) leave(reason);
    return status;
  } catch (error) {
    leave(publicReason(error));
    throw error;
  }
}

if (import.meta.main) {
  try {
    process.exitCode = await runHostedBuild();
  } catch (error) {
    console.error(publicReason(error));
    process.exitCode = 2;
  }
}
