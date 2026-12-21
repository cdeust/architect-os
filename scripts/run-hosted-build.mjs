// @ts-check
import './require-sandbox-room.mjs';
import { appendFileSync, readFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { resolveExecutable, stepFederation } from '@architect-os/sandbox';
import { runStep, stepDependencies } from '@architect-os/sandbox/step-tool';
import { runLocations } from '@architect-os/sandbox/runtime-context';
import { ProcessGate } from '../tools/deliver/dist/src/infrastructure/process-gate.js';
import { admitHostedBuild } from './hosted-build.mjs';
import { verifyHostedBuildResult } from './hosted-build-result.mjs';
import { packBuild } from './build-bundle.mjs';

// npm ci verifies the package archives. The SDK's native optional package has no .bin link.
// Select it from the launcher's installation even if a different Claude is on the runner PATH.
function executionPath() {
  const root = dirname(import.meta.dirname);
  const sdk = '@anthropic-ai/claude-agent-sdk';
  const name = sdk + '-' + process.platform + '-' + process.arch;
  const directory = join(root, 'node_modules', name);
  try {
    const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).packages;
    const version = lock['node_modules/' + sdk].optionalDependencies[name];
    const installed = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
    if (
      version &&
      installed.name === name &&
      installed.version === version &&
      lock['node_modules/' + name].version === version &&
      resolveExecutable('claude', directory) === join(directory, 'claude')
    )
      return [directory, dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter);
  } catch {
    // A name, a version and an executable in the exact directory are all required.
  }
  throw Error('BUILD_NATIVE_CLI_UNAVAILABLE');
}

// The same launcher owns admission and execution. Only the authenticated host receives the OIDC
// request data. Step and its tools receive the runtime binding and the private admission path.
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
    ARCHITECT_OS_ADMISSION_BINDING,
    ARCHITECT_OS_HOST_XDG_CONFIG_HOME,
    HOME,
    USER,
    LOGNAME,
    SHELL,
    LANG,
    LC_ALL,
    LC_CTYPE,
    ACTIONS_ID_TOKEN_REQUEST_URL,
    ACTIONS_ID_TOKEN_REQUEST_TOKEN,
    RULE,
    ORGANIZATION,
    ACCOUNT,
    WORKSPACE,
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
  const identity = {
    ACTIONS_ID_TOKEN_REQUEST_URL,
    ACTIONS_ID_TOKEN_REQUEST_TOKEN,
    RULE,
    ORGANIZATION,
    ACCOUNT,
    WORKSPACE,
  };
  const PATH = executionPath();
  const admission = await admitHostedBuild();
  const { worktree, path, folder } = admission;
  const proc = {
    env: {
      HOME,
      USER,
      LOGNAME,
      PATH,
      SHELL,
      LANG,
      LC_ALL,
      LC_CTYPE,
      ...runLocations(root, run),
      ARCHITECT_OS_RUNTIME_ROOT: root,
      ARCHITECT_OS_RUN_DIR: run,
      ARCHITECT_OS_ADMISSION_BINDING,
      ARCHITECT_OS_HOST_XDG_CONFIG_HOME,
      ARCHITECT_OS_STEP_EVIDENCE: path,
      INIT_CWD: worktree,
    },
    argv: [process.execPath, 'step', folder],
    execPath: process.execPath,
    cwd: () => worktree,
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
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
      (limitSeconds) => stepFederation(identity, AbortSignal.timeout(limitSeconds * 1000)),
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
