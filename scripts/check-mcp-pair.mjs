// A disposable MCP contract check. Stop at Spec's receipt for the public sample, before its first action.
import './require-sandbox-room.mjs';
import { isDeepStrictEqual } from 'node:util';
import { hash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import producer from '../tools/define/producer.json' with { type: 'json' };

// Plain Node must reject an unadmitted launch before resolving any installed package or TypeScript loader.
const {
  OPENAI_GRANT_ACCOUNT,
  acceptedIntent,
  canonicalIntent,
  defineGrounding,
  intentProvider,
  parseIntent,
  specPlanningConfig,
  specRunId,
} = await import('@architect-os/contracts');

const sample = `# Intent: Verify the Intent and Step receipt readers
Author: MCP contract fixture
Status: ready
Provider: openai

## Problem
The two tools must agree on the source of packages/contracts/src/intent.ts::parseIntent
and packages/sandbox/src/step-admission.ts::readStepAdmission.

## Proposed outcome
Verify parseIntent in packages/contracts/src/intent.ts and readStepAdmission in packages/sandbox/src/step-admission.ts.

## Affected users and systems
Developers testing the integration.

## Constraints
Stop at the Define acknowledgement.
`;

/** Validate the same bindings as drive-spec before handling any returned work. */
export function verifyAcknowledgement(reply, accepted, digest) {
  const summary = reply?.state_summary;
  if (
    !specRunId.safeParse(reply?.run_id).success ||
    summary?.planning_stage !== 'define' ||
    summary.policy_skills !== undefined ||
    !isDeepStrictEqual(summary.accepted_intent_v1, accepted) ||
    summary.define_grounding_sha256 !== digest
  )
    throw Error('MCP_PAIR_ACK_MISMATCH');
}

export function verifyReaders(packet) {
  const readers = [
    ['packages/contracts/src/intent.ts', 'parseIntent'],
    ['packages/sandbox/src/step-admission.ts', 'readStepAdmission'],
  ];
  return readers.map(([file, name]) => {
    const symbol = file + '::' + name;
    if (!packet.matched_symbols.some((s) => s.qualified_name === symbol && s.file_path === file))
      throw Error('MCP_PAIR_SYMBOL_MISSING');
    return symbol;
  });
}

async function checkPair() {
  const { loadIntentForm } = await import('@architect-os/sandbox');
  const { machineIndependentGitEnvironment } = await import('@architect-os/sandbox/git-closed');
  const { hostGit } = await import('../packages/sandbox/dist/src/tree-fingerprint.js');
  const { actionDigest } = await import('../tools/define/dist/src/application/drive-spec.js');
  const { withPlanningSpec } = await import('../tools/define/dist/src/infrastructure/prd-gen.js');
  const { productionCodeGraph } = await import('../tools/plan/dist/src/main.js');
  const { loadHostedModelPreset } = await import('../tools/plan/dist/src/infrastructure/model-preset.js');
  const { observeCommit } = await import('./hosted-grounding.mjs');
  const root = process.cwd();
  const [binary, plugin, parent] = process.argv.slice(2);
  const commit = process.env.GITHUB_SHA;
  // Same host Git invocation and timeout as observeCommit in hosted-grounding.mjs.
  const git = (ref) =>
    hostGit('grounding', root, ['rev-parse', ref], machineIndependentGitEnvironment(), 60_000)
      .toString()
      .trim();
  if (git('HEAD') !== commit) throw Error('MCP_PAIR_COMMIT_MISMATCH');
  const form = loadIntentForm();
  const intent = parseIntent(form, sample);
  const provider = intentProvider(intent);
  if (provider !== 'openai') throw Error('MCP_PAIR_PROVIDER_MISMATCH');
  const feature = canonicalIntent(form, intent).trim();
  const accepted = acceptedIntent.parse({
    source_sha256: hash('sha256', sample),
    feature_sha256: hash('sha256', feature),
  });
  const graph = await productionCodeGraph(realpathSync(binary), resolve('tools/runtime/codebase-pins'), root);
  const packet = defineGrounding.parse(
    await observeCommit(root, realpathSync(parent), commit, graph, () => feature),
  );
  if (packet.commit !== commit || packet.tree !== git('HEAD^{tree}')) throw Error('MCP_PAIR_SOURCE_MISMATCH');
  const [symbol, step_reader] = verifyReaders(packet);
  const digest = actionDigest(packet);

  // Use the actual model routes with the inert limits from tools/define/features/steps/planning-transport.ts.
  // This process has no dispatcher, model credential, or approval and never submits an action result.
  const { planning } = loadHostedModelPreset(provider);
  const role = (route) => ({
    route,
    account: OPENAI_GRANT_ACCOUNT,
    billing: 'api-grant',
    quota: 1,
  });
  const config = specPlanningConfig.parse({
    bundle_sha256: producer.files['mcp-server/index.js'].sha256,
    feature_description: feature,
    plan_step: 'pair-check',
    prd_context: 'feature',
    session_limit_seconds: 600,
    verdict_cap: 30,
    drafter: role(planning.drafter),
    reviewer: role(planning.reviewer),
    panel_reviewer: role(planning.panel_reviewer),
  });
  const home = mkdtempSync(join(tmpdir(), 'pair-check-'));
  try {
    const temp = join(home, 'tmp');
    mkdirSync(temp, { mode: 0o700 });
    await withPlanningSpec(
      process.execPath,
      realpathSync(plugin),
      home,
      temp,
      config,
      async (call) => {
        const reply = JSON.parse(
          await call('start_pipeline', {
            planning_stage: 'define',
            accepted_intent_v1: accepted,
            define_grounding_v1: packet,
            feature_description: feature,
            plan_step: config.plan_step,
            prd_context: config.prd_context,
            cortex_enabled: false,
          }),
        );
        verifyAcknowledgement(reply, accepted, digest);
      },
      'define',
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  return {
    check: 'MCP pair before inference',
    commit,
    tree: packet.tree,
    sample_provider: provider,
    codebase: packet.producer,
    spec: producer.commit,
    spec_bundle_sha256: config.bundle_sha256,
    symbol,
    step_reader,
    planning,
    define_grounding_sha256: digest,
  };
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await checkPair()));
  } catch (error) {
    // Surface only control codes. Never echo producer replies, prompts or raw tool errors in a public log.
    const reason =
      error?.message === 'SPEC_TOOL_REFUSED: start_pipeline' ? 'MCP_PAIR_START_REFUSED' : error?.message;
    console.error(/^(?:MCP_PAIR|CODE_GRAPH|SPEC)_[A-Z_]+$/.test(reason) ? reason : 'MCP_PAIR_CHECK_FAILED');
    process.exitCode = 1;
  }
}
