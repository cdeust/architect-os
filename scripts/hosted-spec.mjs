import './require-run.mjs';
import producer from '../tools/define/producer.json' with { type: 'json' };
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { reviewFolder, StepNameSchema } from '@architect-os/contracts';
import { loadPlanForm, parseStepPolicy, readPlanningTarget, specFederation } from '@architect-os/sandbox';
import { runHostedDefine } from '../tools/define/dist/src/planning.js';
import { anthropicMessages } from '../tools/define/dist/src/infrastructure/anthropic-messages.js';
import { GitHubForge } from '../tools/loop/dist/src/infrastructure/github-forge.js';
import { packSpecStage, readSpecStage } from '../tools/plan/dist/src/application/spec-stage.js';
import { preflightStepPolicy } from '../tools/plan/dist/src/infrastructure/admission.js';
import { loadModelPreset } from '../tools/plan/dist/src/infrastructure/model-preset.js';

// Same limits as the delivery client. All roles reserve against one account (§366).
const account = 'spec-ci';
const role = (route) => ({ route, account, billing: 'federated', quota: 24 });

function settingsForLauncher() {
  const path = resolve('tools/deliver/targets/architect-os.json');
  const worktree = tmpdir();
  const { policy, gated, checks } = readPlanningTarget(path, worktree);
  if (checks.undeclared.length || (!gated && !checks.declared.length) || policy.proof.skills !== 'none')
    throw Error('SPEC_TARGET_UNSUPPORTED');
  const { planning, execution } = loadModelPreset();
  preflightStepPolicy(
    parseStepPolicy({
      build: { ...execution.build, limitSeconds: 900 },
      reviews: [{ name: 'acceptance', ...execution.review, limitSeconds: 600 }],
      checks: checks.declared,
    }),
  );
  return {
    bundle_sha256: producer.files['mcp-server/index.js'].sha256,
    prd_context: 'feature',
    session_limit_seconds: 600,
    verdict_cap: 60,
    policy_source: { path, worktree, proof: policy.proof },
    drafter: role(planning.drafter),
    reviewer: role(planning.reviewer),
    panel_reviewer: role(planning.panel_reviewer),
  };
}

async function generate(env) {
  // A retry of a failed publisher reuses the artifact. A retry of the paid job needs a new decision.
  if (!/^[1-9][0-9]*$/.test(env.SPEC_ATTEMPT) || env.SPEC_ATTEMPT !== env.GITHUB_RUN_ATTEMPT)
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
  if (await forge.branchHead('spec/' + step + '/' + execution_sha)) throw Error('SPEC_PROPOSAL_EXISTS');
  const output = join(env.RUNNER_TEMP, 'reviewed-spec');
  mkdirSync(output, { mode: 0o700 });
  const settings = settingsForLauncher();
  const form = loadPlanForm();
  const model = anthropicMessages({
    account,
    accessToken: specFederation(env),
    maxTokens: 8192,
    limitSeconds: settings.session_limit_seconds,
  });
  const result = await runHostedDefine(
    process.execPath,
    resolve('.spec-producer'),
    'define-' + execution_sha,
    { step, execution_sha, accepted },
    forge,
    settings,
    model,
  );
  if (result.status !== 'define_reviewed') throw Error('SPEC_REVIEW_REQUIRED');
  const expected = {
    step,
    accepted_intent_v1: accepted,
    drafter: settings.drafter.route,
    reviewer: settings.reviewer.route,
  };
  const files = packSpecStage(expected, result, form);
  readSpecStage(expected, files, form);
  mkdirSync(join(output, reviewFolder(step)), { recursive: true, mode: 0o700 });
  for (const [path, bytes] of Object.entries(files))
    writeFileSync(join(output, path), bytes, { flag: 'wx', mode: 0o600 });
}

try {
  await generate(process.env);
} catch (error) {
  // Neither raw model content nor provider and forge errors belong to a public job log.
  console.error(/^SPEC_[A-Z_]+$/.test(error.message) ? error.message : 'SPEC_GENERATION_FAILED');
  process.exitCode = 1;
}
