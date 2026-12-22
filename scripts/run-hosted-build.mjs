// @ts-check
import './require-sandbox-room.mjs';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { runStep, stepDependencies } from '@architect-os/sandbox/step-tool';
import { ProcessGate } from '../tools/deliver/dist/src/infrastructure/process-gate.js';
import { admitHostedBuild } from './hosted-build.mjs';
import { executionPath, publicErrors, sessionProcess, takeSubscription } from './hosted-launcher.mjs';
import { verifyHostedBuildResult } from './hosted-build-result.mjs';
import { packBuild } from './build-bundle.mjs';

// The same launcher owns admission and execution. Only the host proxy of a session receives the subscription.
// Step and its tools receive the runtime binding and the private admission path.
export async function runHostedBuild() {
  const {
    STAGE,
    STAGE_ATTEMPT,
    GITHUB_RUN_ATTEMPT,
    GITHUB_OUTPUT,
    EXECUTION_SHA,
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
  if (!GITHUB_OUTPUT || !EXECUTION_SHA || !RUNNER_TEMP) throw Error('BUILD_CONTEXT_INVALID');
  const subscription = takeSubscription();
  const PATH = executionPath();
  const admission = await admitHostedBuild();
  const { worktree, path, folder } = admission;
  const base = sessionProcess({ root, run, PATH, worktree });
  const proc = {
    ...base,
    env: { ...base.env, ARCHITECT_OS_STEP_EVIDENCE: path },
    argv: [process.execPath, 'step', folder],
    stderr: publicErrors((entry) => console.error(JSON.stringify(entry))),
  };
  // Only the admitted parent has the launcher's manifests and scripts. Prepare it before any
  // session edits the tree. Otherwise Node can follow the launcher's workspace links instead.
  const preparation = new ProcessGate(
    worktree,
    ['npm', 'run', 'typecheck'],
    'reports/build-prepare.log',
    proc.env,
  );
  if ((await preparation.install()) !== 0) throw Error('BUILD_INSTALL_FAILED');
  if ((await preparation.run()) !== 0) throw Error('BUILD_COMPILE_FAILED');
  const status = await runStep(
    stepDependencies(
      proc,
      async () => {
        throw Error('BUILD_SUBSCRIPTION_UNAVAILABLE');
      },
      subscription,
    ),
  );
  // Even a refused pass can have a commit. Never expose it to the next job.
  if (status !== 0) return status;
  const candidate = verifyHostedBuildResult(admission, EXECUTION_SHA, status);
  const { commit, sha256 } = await packBuild(worktree, join(RUNNER_TEMP, 'candidate'), candidate);
  appendFileSync(GITHUB_OUTPUT, 'build_sha=' + commit + '\nbundle_sha256=' + sha256 + '\n');
  return 0;
}

if (import.meta.main) {
  try {
    process.exitCode = await runHostedBuild();
  } catch (error) {
    // Network and Git errors can carry request data. Only a named refusal may reach the job log.
    const reason = error instanceof Error ? error.message : '';
    console.error(
      /^(?:ADMIT|BUILD|LOOP|PLAN|SPEC)_[A-Z_]+$/.test(reason) ? reason : 'BUILD_PREPARATION_FAILED',
    );
    process.exitCode = 2;
  }
}
