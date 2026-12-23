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
// source: replay of 23 December 2026 on the pinned producer (journal 425): 17 turns for a Define its review accepts, 32
// after one repair, 47 after the two the producer allows. The other 13 pay the sections drafted again and the retries.
const quota = 60;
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
    build: { ...execution.build, limitSeconds: 900 },
    reviews: [{ name: 'acceptance', ...execution.review, limitSeconds: 600 }],
    checks: checks.declared,
  });
  preflightStepPolicy(step);
  const settings = {
    bundle_sha256: producer.files['mcp-server/index.js'].sha256,
    prd_context: 'feature',
    session_limit_seconds: 600,
    verdict_cap: 60,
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
