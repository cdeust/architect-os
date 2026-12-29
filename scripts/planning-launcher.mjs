// The trusted launcher reconstructs this policy for planning and for the independent Build reader.
import './require-run.mjs';
import producer from '../tools/define/producer.json' with { type: 'json' };
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { OPENAI_GRANT_ACCOUNT } from '@architect-os/contracts';
import { parseStepPolicy, readPlanningTarget } from '@architect-os/sandbox';
import {
  preflightResponsesPolicy,
  preflightStepPolicy,
  productionIssuers,
} from '../tools/plan/dist/src/infrastructure/admission.js';
import { loadHostedModelPreset } from '../tools/plan/dist/src/infrastructure/model-preset.js';

// Every role reserves against one account (§366). The Responses host also enforces its own cumulative job limits.
const accounts = {
  anthropic: { account: 'spec-ci', billing: 'subscription' },
  openai: { account: OPENAI_GRANT_ACCOUNT, billing: 'api-grant' },
};
// No count of turns: 24 stopped a repair in the middle, and what was paid was lost. The producer bounds the drafts (one,
// and two repairs) and the tries of each section and judge; `verdictCap` bounds the size of each review (journal 425).
const quota = Number.MAX_SAFE_INTEGER;
// The verdicts one review may ask for. A larger document is refused by name before any judge is called.
// source: journal 150, 30 verdicts in the largest real review; journal 425, 26 in the replayed one. Twice the largest.
const verdictCap = 60;
// One session may last as long as a Step allows one (packages/sandbox/src/step-file.ts): 900 seconds stopped a Build whose
// real sessions have lasted 3,302 and 4,465 (journal, §122 and §16).
const sessionSeconds = 7200;
/** @param {import('@architect-os/contracts').SpecRoute} route */
const role = (route) => ({ route, ...accounts[route.provider], quota });

export async function settingsForLauncher(provider = 'anthropic') {
  const path = resolve(import.meta.dirname, '../tools/deliver/targets/architect-os.json');
  const worktree = tmpdir();
  const { policy, gated, checks } = readPlanningTarget(path, worktree);
  if (checks.undeclared.length || (!gated && !checks.declared.length) || policy.proof.skills !== 'none')
    throw Error('SPEC_TARGET_UNSUPPORTED');
  const { planning, execution } = loadHostedModelPreset(provider);
  const step = parseStepPolicy({
    build: { ...execution.build, limitSeconds: sessionSeconds },
    reviews: [{ name: 'acceptance', ...execution.review, limitSeconds: sessionSeconds }],
    checks: checks.declared,
  });
  const issuers = provider === 'openai' ? await preflightResponsesPolicy(step) : productionIssuers;
  if (provider !== 'openai') preflightStepPolicy(step);
  const settings = {
    bundle_sha256: producer.files['mcp-server/index.js'].sha256,
    prd_context: 'feature',
    session_limit_seconds: sessionSeconds,
    verdict_cap: verdictCap,
    policy_source: { path, worktree, proof: policy.proof },
    drafter: role(planning.drafter),
    reviewer: role(planning.reviewer),
    panel_reviewer: role(planning.panel_reviewer),
  };
  // Match feature-request.ts and preserve the exact bytes for the independent Build reader.
  return {
    settings,
    issuers,
    policy: Buffer.from(JSON.stringify({ step, scout_questions: {} }, null, 2) + '\n'),
  };
}
