// The trusted launcher reconstructs this policy for planning and for the independent Build reader.
import './require-run.mjs';
import producer from '../tools/define/producer.json' with { type: 'json' };
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { parseStepPolicy, readPlanningTarget } from '@architect-os/sandbox';
import { preflightStepPolicy } from '../tools/plan/dist/src/infrastructure/admission.js';
import { loadModelPreset } from '../tools/plan/dist/src/infrastructure/model-preset.js';

// One pool for the whole stage: every role reserves its turns against the same account. Its size is the 24 turns of the
// delivery client (§366) for each of three drafts, since a refused Define is drafted again twice at most
// (`HOSTED_REVISIONS` of Spec, §411). Nothing holds a draft to its own 24.
const account = 'spec-ci';
const quota = 24 * 3;
/** @param {import('@architect-os/contracts').SpecRoute} route */
const role = (route) => ({ route, account, billing: 'federated', quota });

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
    account,
    settings,
    policy: Buffer.from(JSON.stringify({ step, scout_questions: {} }, null, 2) + '\n'),
  };
}
