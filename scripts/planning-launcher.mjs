// The trusted launcher reconstructs this policy for planning and for the independent Build reader.
import './require-run.mjs';
import producer from '../tools/define/producer.json' with { type: 'json' };
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { parseStepPolicy, readPlanningTarget } from '@architect-os/sandbox';
import { preflightStepPolicy } from '../tools/plan/dist/src/infrastructure/admission.js';
import { loadModelPreset } from '../tools/plan/dist/src/infrastructure/model-preset.js';

// All roles reserve against one account (§366): the subscription of the hosted jobs (§420). No quota beside its own:
// the producer ends a run when a pass repairs nothing more, however many sections and claims it has (§426).
const account = 'spec-ci';
/** @param {import('@architect-os/contracts').SpecRoute} route */
const role = (route) => ({ route, account, billing: 'subscription' });
// A session has the time of its job and no shorter clock: 900 seconds stopped a Build whose real sessions have lasted
// 3,302 and 4,465 (journal, §122 and §16). A request or a command that hangs is ended inside the session by Claude Code
// (API_TIMEOUT_MS and BASH_MAX_TIMEOUT_MS, code.claude.com/docs/en/env-vars).
// source: "Actions limits", docs.github.com: GitHub ends a job of its own runners after 6 hours.
const jobSeconds = 6 * 60 * 60;
/** What the job keeps for the steps around its sessions: a quarter of an hour, where run 50690829018 took 28 seconds. */
export const sessionsSeconds = jobSeconds - 15 * 60;

export function settingsForLauncher() {
  const path = resolve('tools/deliver/targets/architect-os.json');
  const worktree = tmpdir();
  const { policy, gated, checks } = readPlanningTarget(path, worktree);
  if (checks.undeclared.length || (!gated && !checks.declared.length) || policy.proof.skills !== 'none')
    throw Error('SPEC_TARGET_UNSUPPORTED');
  const { planning, execution } = loadModelPreset();
  const step = parseStepPolicy({
    build: { ...execution.build, limitSeconds: jobSeconds },
    reviews: [{ name: 'acceptance', ...execution.review, limitSeconds: jobSeconds }],
    checks: checks.declared,
  });
  preflightStepPolicy(step);
  const settings = {
    bundle_sha256: producer.files['mcp-server/index.js'].sha256,
    prd_context: 'feature',
    session_limit_seconds: jobSeconds,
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
