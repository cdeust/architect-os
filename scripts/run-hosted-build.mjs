// @ts-check
import './require-sandbox-room.mjs';
import { appendFileSync, rmSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';

// Resolve installed packages and the TypeScript loader only after the runtime guard.
const { runStep, stepDependencies } = await import('@architect-os/sandbox/step-tool');
const { afterPass, outcomeOf } = await import('../packages/sandbox/dist/src/pass-end.js');
const { ProcessGate } = await import('../tools/deliver/dist/src/infrastructure/process-gate.js');
const { packBuild } = await import('./build-bundle.mjs');
const { keepRefusedPasses, relaunch } = await import('./build-passes.mjs');
const { admitHostedBuild } = await import('./hosted-build.mjs');
const { openaiHost } = await import('./openai-host.mjs');
const { responsesAgent } = await import('./openai-agent.mjs');
const { executionPath, publicErrors, sessionProcess, stepErrors, takeSubscription } =
  await import('./hosted-launcher.mjs');
const { verifyHostedCommit } = await import('./hosted-build-result.mjs');
const { targetPlace } = await import('./hosted-target.mjs');
const { keepRefusedBuild, nameTheStop, openaiTrace, publicPass, stoppedCheck, unservedSession } =
  await import('./refused-build.mjs');

/** @typedef {import('./hosted-build.mjs').Admission} Admission */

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
 * Otherwise Node can follow the launcher's workspace links instead. A target of another repository was installed by a job
 * without a secret (target-environment.mjs): nothing of it runs here outside the sandbox.
 * @param {string} worktree @param {NodeJS.ProcessEnv} env
 */
async function prepare(worktree, env) {
  if (targetPlace().foreign) return;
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
 * tools receive the runtime binding and the private admission path. Answers its exit code, with the refusal Step named:
 * the errors of a session go to another stream, so what it writes there is never read as one.
 * @param {ReturnType<typeof context>} at @param {string} PATH @param {ReturnType<typeof takeSubscription>} subscription
 */
const player =
  (at, PATH, subscription, direct) =>
  async (/** @type {Admission} */ { worktree, path, folder }) => {
    const base = sessionProcess({ root: at.root, run: at.run, PATH, worktree });
    const proc = {
      ...base,
      env: { ...base.env, ARCHITECT_OS_STEP_EVIDENCE: path },
      argv: [process.execPath, 'step', folder],
      stderr: publicErrors(say),
    };
    let named = 'BUILD_STEP_FAILED';
    const stderr = stepErrors((entry) => {
      named = entry.step_refusal;
      say(entry);
    });
    const unavailable = async () => {
      throw Error('BUILD_SUBSCRIPTION_UNAVAILABLE');
    };
    const step = stepDependencies(proc, unavailable, subscription, direct);
    return { status: await runStep({ ...step, stderr }), named };
  };

/** Only a named refusal may reach the job log: network and Git errors can carry request data. @param {unknown} error */
function publicReason(error) {
  const reason = error instanceof Error ? error.message : '';
  return /^(?:ADMIT|BUILD|LOOP|PLAN|SPEC|STEP|HOSTED)_[A-Z_]+$/.test(reason)
    ? reason
    : 'BUILD_PREPARATION_FAILED';
}

/**
 * Play one pass after the other until one is accepted or none follows, and give the accepted one with the refused passes
 * before it to the next job. What refused a pass is kept before the next one starts: GitHub can stop the job in any pass.
 * What follows a pass is read in the proved table (pass-end.ts): only a refusal pays for another builder.
 * @param {Admission} first @param {ReturnType<typeof player>} play @param {ReturnType<typeof context>} at
 * @param {string} evidence the folder of what refused the passes, until one is accepted
 * @param {ReturnType<typeof openaiTrace>} [trace]
 */
async function playPasses(first, play, { temp, output }, evidence, trace) {
  const { base, parent, worktree } = first;
  /** @type {Parameters<typeof keepRefusedBuild>[1]} */
  const refused = [];
  for (let admission = first; ;) {
    const { status, named } = await play(admission);
    const outcome = outcomeOf(status);
    // Any other end left no pass to read, and nothing to correct.
    if (outcome === undefined) return { status, reason: named };
    const pass = verifyHostedCommit(admission, outcome);
    const line = publicPass(pass);
    say(line);
    const unserved = unservedSession(pass);
    const turn = afterPass(outcome, unserved !== undefined);
    if (turn === 'deliver') {
      const folder = join(temp, 'candidate');
      const { commit } = pass;
      const { sha256 } = await packBuild(worktree, folder, { step: base, parent, commit });
      keepRefusedPasses(
        folder,
        refused.map((before) => before.pass),
      );
      appendFileSync(output, 'build_sha=' + commit + '\nbundle_sha256=' + sha256 + '\n');
      rmSync(evidence, { recursive: true, force: true });
      return { status, reason: undefined };
    }
    refused.push({ pass, line });
    say({ evidence: keepRefusedBuild(first, refused, evidence, trace) });
    if (turn !== 'relaunch') {
      say(turn === 'BUILD_CHECK_NOT_ESTABLISHED' ? stoppedCheck(pass) : { session_not_served: unserved });
      throw Error(turn);
    }
    admission = relaunch(admission, pass, temp);
  }
}

/** The same launcher owns admission and execution, of the first pass and of those its refusals call for. */
export async function runHostedBuild() {
  const at = context();
  const provider = process.env.AOS_STAGE_PROVIDER ?? 'anthropic';
  if (provider !== 'anthropic' && provider !== 'openai') throw Error('HOSTED_PROVIDER_UNAVAILABLE');
  if (provider === 'openai' && process.env.CLAUDE_CODE_OAUTH_TOKEN)
    throw Error('BUILD_PROVIDER_CREDENTIAL_MISMATCH');
  const subscription = provider === 'anthropic' ? takeSubscription() : undefined;
  const host = provider === 'openai' ? openaiHost(process.env) : undefined;
  const PATH =
    provider === 'anthropic'
      ? executionPath()
      : [dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter);
  // This independently reconstructs the provider from the exact bytes of the accepted Intent and the complete policy.
  const first = await admitHostedBuild();
  if ((first.provider ?? 'anthropic') !== provider) throw Error('BUILD_PROVIDER_CREDENTIAL_MISMATCH');
  const evidence = join(at.temp, 'refused-build');
  const trace = host && openaiTrace(first, evidence);
  const direct = trace
    ? responsesAgent(host, { origin: first.parent, files: first.approvedPaths }, trace.record)
    : undefined;
  const { worktree } = first;
  await prepare(worktree, sessionProcess({ root: at.root, run: at.run, PATH, worktree }).env);
  try {
    const { status, reason } = await playPasses(
      first,
      player(at, PATH, subscription, direct),
      at,
      evidence,
      trace,
    );
    if (reason !== undefined) nameTheStop(evidence, reason);
    return status;
  } catch (error) {
    nameTheStop(evidence, publicReason(error));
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
