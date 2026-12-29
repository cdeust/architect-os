import './require-sandbox-room.mjs';
import { hash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// Resolve installed packages and the TypeScript loader only after the runtime guard.
const { publicGenerationError, requireReviewedDefine } = await import('./define-refusal.mjs');
const { explained, keepRefusal } = await import('./refused-stage.mjs');
const { defineGrounding, reviewFolder, StepNameSchema } = await import('@architect-os/contracts');
const { loadPlanForm } = await import('@architect-os/sandbox');
const { codeToolSession, toolDependencies } = await import('@architect-os/sandbox/step-tool');
const { planningDirectory, runHostedDefine } = await import('../tools/define/dist/src/planning.js');
const { claudeSessions } = await import('../tools/define/dist/src/infrastructure/claude-sessions.js');
const { openaiGrantSessions } = await import('../tools/define/dist/src/infrastructure/openai-sessions.js');
const { providerSessions } = await import('../tools/define/dist/src/infrastructure/provider-sessions.js');
const { readAcceptedIntent } = await import('../tools/define/dist/src/infrastructure/hosted-request.js');
const { GitHubForge } = await import('../tools/loop/dist/src/infrastructure/github-forge.js');
const { packSpecStage, readSpecStage } = await import('../tools/plan/dist/src/application/spec-stage.js');
const { executionPath, planningWorktree, publicErrors, sessionProcess, takeSubscription } =
  await import('./hosted-launcher.mjs');
const { generateHostedPlan } = await import('./hosted-plan.mjs');
const { openaiHost } = await import('./openai-host.mjs');
const { settingsForLauncher } = await import('./planning-launcher.mjs');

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

// The accepted Intent selects exactly one host. The Spec subprocess receives neither credential.
function planningSessions(env, session, limitSeconds, provider) {
  const { ARCHITECT_OS_RUNTIME_ROOT: root, ARCHITECT_OS_RUN_DIR: run } = env;
  if (provider === 'openai') {
    if (env.CLAUDE_CODE_OAUTH_TOKEN) throw Error('SPEC_PROVIDER_CREDENTIAL_MISMATCH');
    return providerSessions('api-grant', {
      openai: openaiGrantSessions(openaiHost(env))(limitSeconds),
    });
  }
  if (provider !== 'anthropic') throw Error('HOSTED_PROVIDER_UNAVAILABLE');
  const subscription = takeSubscription(env);
  const PATH = executionPath();
  const worktree = planningWorktree(dirname(import.meta.dirname), session);
  const proc = {
    ...sessionProcess({ root, run, PATH, worktree }),
    stderr: publicErrors((entry) => console.error(JSON.stringify(entry))),
  };
  return claudeSessions(codeToolSession(toolDependencies(proc, subscription)), 'subscription')(limitSeconds);
}

async function generate(env) {
  // A retry of a failed publisher reuses the artifact. A retry of the paid job needs a new decision.
  const stage = env.STAGE;
  if (stage !== 'spec' && stage !== 'plan') throw Error('SPEC_DECISION_INVALID');
  if (!/^[1-9][0-9]*$/.test(env.STAGE_ATTEMPT) || env.STAGE_ATTEMPT !== env.GITHUB_RUN_ATTEMPT)
    throw Error('SPEC_ATTEMPT_MISMATCH');
  const step = StepNameSchema.parse(env.STEP);
  const execution_sha = env.EXECUTION_SHA;
  if (!/^[0-9a-f]{40}$/.test(execution_sha) || !env.GITHUB_TOKEN || !env.RUNNER_TEMP)
    throw Error('SPEC_DECISION_INVALID');
  const accepted = { source_sha256: env.INTENT_SOURCE_SHA256, feature_sha256: env.INTENT_FEATURE_SHA256 };
  const forge = new GitHubForge({
    api: 'https://api.github.com',
    repository: 'cdeust/architect-os',
    token: env.GITHUB_TOKEN,
  });
  // An interrupted publication may already have pushed the proposed bytes without opening the PR.
  if (await forge.branchHead(stage + '/' + step + '/' + execution_sha)) throw Error('SPEC_PROPOSAL_EXISTS');
  const { grounding, define_grounding_sha256 } = groundingFor(stage, execution_sha, env);
  const output = join(env.RUNNER_TEMP, 'reviewed-' + stage);
  mkdirSync(output, { mode: 0o700 });
  const expectedProvider = env.AOS_STAGE_PROVIDER ?? 'anthropic';
  const { provider } = await readAcceptedIntent(
    { step, execution_sha, accepted, provider: expectedProvider },
    forge,
  );
  const { settings, policy } = await settingsForLauncher(provider);
  const form = loadPlanForm();
  const session = (stage === 'spec' ? 'define-' : 'plan-') + execution_sha;
  const model = planningSessions(env, session, settings.session_limit_seconds, provider);
  if (
    provider === 'openai' &&
    !(await model.preflight([settings.drafter, settings.reviewer, settings.panel_reviewer]))
  )
    throw Error('SPEC_ROUTE_REFUSED');
  const input = {
    node: process.execPath,
    specRoot: resolve('.spec-producer'),
    session,
    decision: { step, execution_sha, accepted, define_grounding_sha256, grounding, provider },
    reader: forge,
    settings,
    model,
    form,
    policy,
    onRefusal(session, result) {
      const evidence = keepRefusal(
        () => planningDirectory(session),
        result,
        join(env.RUNNER_TEMP, 'refused-' + stage),
      );
      console.error(JSON.stringify({ evidence }));
    },
  };
  const files = stage === 'plan' ? (await generateHostedPlan(input)).files : await generateHostedSpec(input);
  mkdirSync(join(output, reviewFolder(step)), { recursive: true, mode: 0o700 });
  for (const [path, bytes] of Object.entries(files))
    writeFileSync(join(output, path), bytes, { flag: 'wx', mode: 0o600 });
}

async function generateHostedSpec(input) {
  const { node, specRoot, session, decision, reader, settings, model, form, onRefusal } = input;
  const { step, accepted } = decision;
  const result = await explained(
    session,
    onRefusal,
    () => runHostedDefine(node, specRoot, session, decision, reader, settings, model),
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
