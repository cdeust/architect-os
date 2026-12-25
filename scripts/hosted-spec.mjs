import './require-sandbox-room.mjs';
import { publicGenerationError, requireReviewedDefine } from './define-refusal.mjs';
import { explained, keepRefusal } from './refused-stage.mjs';
import { hash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { defineGrounding, reviewFolder, StepNameSchema } from '@architect-os/contracts';
import { loadPlanForm } from '@architect-os/sandbox';
import { saysNothing } from '@architect-os/sandbox/github-answer';
import { codeToolSession, toolDependencies } from '@architect-os/sandbox/step-tool';
import { planningDirectory, runHostedDefine } from '../tools/define/dist/src/planning.js';
import { claudeSessions } from '../tools/define/dist/src/infrastructure/claude-sessions.js';
import { GitHubForge } from '../tools/loop/dist/src/infrastructure/github-forge.js';
import { packSpecStage, readSpecStage } from '../tools/plan/dist/src/application/spec-stage.js';
import {
  executionPath,
  planningWorktree,
  publicErrors,
  sessionProcess,
  takeSubscription,
} from './hosted-launcher.mjs';
import { generateHostedPlan } from './hosted-plan.mjs';
import { sessionsSeconds, settingsForLauncher } from './planning-launcher.mjs';
import { keepPaused, restorePaused, takeUp } from './stage-resume.mjs';

function groundingFor(stage, execution, env) {
  const define_grounding_sha256 = env.DEFINE_GROUNDING_SHA256;
  try {
    if (stage === 'plan' && define_grounding_sha256 === 'legacy') return {};
    if (!/^[0-9a-f]{64}$/.test(define_grounding_sha256)) throw Error();
    if (stage === 'plan') return { define_grounding_sha256 };
    const grounding = defineGrounding.parse(
      JSON.parse(Buffer.from(env.DEFINE_GROUNDING, 'base64').toString('utf8')),
    );
    if (
      grounding.commit !== execution ||
      hash('sha256', JSON.stringify(grounding)) !== define_grounding_sha256
    )
      throw Error();
    return { grounding, define_grounding_sha256 };
  } catch {
    throw Error('SPEC_GROUNDING_INVALID');
  }
}

// One Claude Code session per model request, as on a workstation (`plan-spec-cli.ts`), on the subscription of the job.
function planningSessions(env, session, limitSeconds) {
  const { ARCHITECT_OS_RUNTIME_ROOT: root, ARCHITECT_OS_RUN_DIR: run } = env;
  const subscription = takeSubscription(env);
  const PATH = executionPath();
  const worktree = planningWorktree(dirname(import.meta.dirname), session);
  const proc = {
    ...sessionProcess({ root, run, PATH, worktree }),
    stderr: publicErrors((entry) => console.error(JSON.stringify(entry))),
  };
  const endsAt = Date.now() + sessionsSeconds * 1000;
  const sessions = codeToolSession(toolDependencies(proc, subscription));
  return claudeSessions(sessions, 'subscription', { endsAt })(limitSeconds);
}

/** The step of loop-stage.yml that starts the sessions: what an earlier attempt spent is read from its conclusion. */
const paidStep = (stage) => ({
  job: 'loop / generate and review ' + stage,
  step: 'Generate the reviewed package from the accepted merge',
});

/**
 * The word job-retry.yml reads, by the reason of a pause: the job run again goes on from what is kept. It runs the job
 * again for the first two by itself; the others wait for the person who puts the account or the runner right.
 */
const PAUSED = {
  SPEC_MODEL_UNAVAILABLE: 'UNREACHED',
  SPEC_TIME_SPENT: 'TIME_SPENT',
  SPEC_ACCOUNT_REFUSED: 'ACCOUNT',
  SPEC_HOST_UNAVAILABLE: 'HOST_UNAVAILABLE',
};

/** What a stopped session leaves: the folder to go on from when it paused, else what explains the refusal. */
function keepStopped(env, session, result) {
  const directory = () => planningDirectory(session);
  const paused = PAUSED[result.action.reason];
  if (paused === undefined)
    return { evidence: keepRefusal(directory, result, join(env.RUNNER_TEMP, 'refused-' + env.STAGE)) };
  keepPaused({ attempt: +env.GITHUB_RUN_ATTEMPT, session }, directory(), join(env.RUNNER_TEMP, 'pause'));
  console.log('::notice title=Claude session failure::' + paused);
  return { paused: session };
}

async function generate(env) {
  // A retry of a failed publisher reuses the artifact. A retry of this job goes on from what the last one paid for.
  const stage = env.STAGE;
  if (stage !== 'spec' && stage !== 'plan') throw Error('SPEC_DECISION_INVALID');
  const step = StepNameSchema.parse(env.STEP);
  const execution_sha = env.EXECUTION_SHA;
  if (!/^[0-9a-f]{40}$/.test(execution_sha) || !env.GITHUB_TOKEN || !env.RUNNER_TEMP)
    throw Error('SPEC_DECISION_INVALID');
  const accepted = { source_sha256: env.INTENT_SOURCE_SHA256, feature_sha256: env.INTENT_FEATURE_SHA256 };
  const forge = new GitHubForge({
    api: 'https://api.github.com',
    repository: 'cdeust/architect-os',
    token: env.GITHUB_TOKEN,
    saysNothing,
  });
  // An interrupted publication may already have pushed the proposed bytes without opening the PR.
  if (await forge.branchHead(stage + '/' + step + '/' + execution_sha)) throw Error('SPEC_PROPOSAL_EXISTS');
  const { grounding, define_grounding_sha256 } = groundingFor(stage, execution_sha, env);
  const kept = join(env.RUNNER_TEMP, 'paused-session');
  const { mode, session: stopped } = await takeUp(env, paidStep(stage), kept);
  if (mode === 'resume') restorePaused(kept, planningDirectory(stopped));
  const output = join(env.RUNNER_TEMP, 'reviewed-' + stage);
  mkdirSync(output, { mode: 0o700 });
  const { settings, policy } = settingsForLauncher();
  const form = loadPlanForm();
  const session = (stage === 'spec' ? 'define-' : 'plan-') + execution_sha;
  const model = planningSessions(env, session, settings.session_limit_seconds);
  const input = {
    node: process.execPath,
    specRoot: resolve('.spec-producer'),
    session,
    decision: { step, execution_sha, accepted, define_grounding_sha256, grounding },
    reader: forge,
    settings,
    model,
    form,
    policy,
    onRefusal: (session, result) => console.error(JSON.stringify(keepStopped(env, session, result))),
  };
  const files =
    stage === 'plan' ? (await generateHostedPlan(input, mode)).files : await generateHostedSpec(input, mode);
  mkdirSync(join(output, reviewFolder(step)), { recursive: true, mode: 0o700 });
  for (const [path, bytes] of Object.entries(files))
    writeFileSync(join(output, path), bytes, { flag: 'wx', mode: 0o600 });
}

async function generateHostedSpec(input, mode) {
  const { node, specRoot, session, decision, reader, settings, model, form, onRefusal } = input;
  const { step, accepted } = decision;
  const result = await explained(
    session,
    onRefusal,
    () => runHostedDefine(node, specRoot, session, decision, reader, settings, model, mode),
    'define_reviewed',
  );
  requireReviewedDefine(result);
  const expected = {
    step,
    accepted_intent_v1: accepted,
    define_grounding_sha256: decision.define_grounding_sha256,
    drafter: settings.drafter.route,
    reviewer: settings.reviewer.route,
  };
  const files = packSpecStage(expected, result, form);
  readSpecStage(expected, files, form);
  return files;
}

try {
  await generate(process.env);
} catch (error) {
  // Neither raw model content nor provider and forge errors belong to a public job log.
  console.error(publicGenerationError(error));
  process.exitCode = 1;
}
