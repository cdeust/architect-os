// The trusted launcher reconstructs this policy for planning and for the independent Build reader.
import './require-run.mjs';
import producer from '../tools/define/producer.json' with { type: 'json' };
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { parseStepPolicy, readPlanningTarget } from '@architect-os/sandbox';
import { preflightStepPolicy } from '../tools/plan/dist/src/infrastructure/admission.js';
import { loadModelPreset } from '../tools/plan/dist/src/infrastructure/model-preset.js';

// All roles reserve against one account (§366): the subscription of the hosted jobs (§420).
const account = 'spec-ci';
// source: "Actions limits", docs.github.com: GitHub ends a job of its own runners after 6 hours.
const jobSeconds = 6 * 60 * 60;
// The producer bounds its own work: it repairs a refused Define twice (journal 425). A smaller number here stopped it in
// the middle of a repair, and what was paid was lost. The contract asks for a count: this one no job has the time to reach.
const quota = jobSeconds;
// One session may last as long as a Step allows one (packages/sandbox/src/step-file.ts): 900 seconds stopped a Build whose
// real sessions have lasted 3,302 and 4,465 (journal, §122 and §16).
const sessionSeconds = 7200;
/** @param {import('@architect-os/contracts').SpecRoute} route */
const role = (route) => ({ route, account, billing: 'subscription', quota });

export function settingsForLauncher() {
  const path = resolve('tools/deliver/targets/architect-os.json');
  const worktree = tmpdir();
  const { policy, gated, checks } = readPlanningTarget(path, worktree);
  if (checks.undeclared.length || (!gated && !checks.declared.length) || policy.proof.skills !== 'none')
    throw Error('SPEC_TARGET_UNSUPPORTED');
  const { planning, execution } = loadModelPreset();
  const step = parseStepPolicy({
    build: { ...execution.build, limitSeconds: sessionSeconds },
    reviews: [{ name: 'acceptance', ...execution.review, limitSeconds: sessionSeconds }],
    checks: checks.declared,
  });
  preflightStepPolicy(step);
  const settings = {
    bundle_sha256: producer.files['mcp-server/index.js'].sha256,
    prd_context: 'feature',
    session_limit_seconds: sessionSeconds,
    verdict_cap: quota,
    policy_source: { path, worktree, proof: policy.proof },
    drafter: role(planning.drafter),
    reviewer: role(planning.reviewer),
    panel_reviewer: role(planning.panel_reviewer),
  };
  // Match feature-request.ts and preserve the exact bytes for the independent Build reader.
  return {
    settings,
    policy: Buffer.from(JSON.stringify({ step, scout_questions: {} }, null, 2) + '\n'),
  };
}
