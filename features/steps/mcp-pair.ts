import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ROOT, Then } from './helpers.js';
import { openaiSandbox, trustedSetup, type Job } from './loop-jobs.js';

const accepted = { source_sha256: 'a'.repeat(64), feature_sha256: 'b'.repeat(64) };
const digest = 'c'.repeat(64);
const summary = { planning_stage: 'define', accepted_intent_v1: accepted, define_grounding_sha256: digest };
const receipt = { run_id: 'run_pair_1', state_summary: summary };

async function verifier() {
  const script = await import(new URL('../../scripts/check-mcp-pair.mjs', import.meta.url).href);
  return script.verifyAcknowledgement as (reply: unknown, intent: typeof accepted, digest: string) => void;
}

Then('the MCP pair check accepts a matching Define receipt', async () => {
  const verify = await verifier();
  verify(structuredClone(receipt), accepted, digest);
});

Then('the MCP pair check rejects a Define receipt with {string}', async (change: string) => {
  const changed = (fields: Record<string, unknown>) => ({
    ...receipt,
    state_summary: { ...summary, ...fields },
  });
  const cases: Record<string, unknown> = {
    'no receipt': null,
    'invalid run': { ...receipt, run_id: 'unverified' },
    'missing summary': { run_id: receipt.run_id },
    'another stage': changed({ planning_stage: 'plan' }),
    'unsolicited policy': changed({ policy_skills: {} }),
    'missing intent': changed({ accepted_intent_v1: undefined }),
    'different intent source': changed({ accepted_intent_v1: { ...accepted, source_sha256: digest } }),
    'different feature': changed({ accepted_intent_v1: { ...accepted, feature_sha256: digest } }),
    'missing observations': changed({ define_grounding_sha256: undefined }),
    'changed observations': changed({ define_grounding_sha256: accepted.source_sha256 }),
  };
  assert.ok(Object.hasOwn(cases, change));
  const verify = await verifier();
  assert.throws(() => verify(cases[change], accepted, digest), { message: 'MCP_PAIR_ACK_MISMATCH' });
});

Then('the MCP pair requires both the Intent and the Step reader at their exact source paths', async () => {
  const { verifyReaders } = await import(new URL('../../scripts/check-mcp-pair.mjs', import.meta.url).href);
  const symbols = [
    'packages/contracts/src/intent.ts::parseIntent',
    'packages/sandbox/src/step-admission.ts::readStepAdmission',
  ];
  const entries = symbols.map((qualified_name) => ({
    qualified_name,
    file_path: qualified_name.split('::')[0],
  }));
  assert.deepEqual(verifyReaders({ matched_symbols: [...entries].reverse() }), symbols);
  for (const index of [0, 1]) {
    const other = entries[1 - index]!;
    const mismatch = { message: 'MCP_PAIR_SYMBOL_MISSING' };
    assert.throws(() => verifyReaders({ matched_symbols: [other] }), mismatch);
    assert.throws(
      () => verifyReaders({ matched_symbols: [other, { ...entries[index], file_path: other.file_path }] }),
      mismatch,
    );
  }
});

Then('the GitHub MCP pair check only reads the repository and hands no token to either producer', () => {
  const source = readFileSync(join(ROOT, '.github/workflows/mcp-pair.yml'), 'utf8');
  const doc = parse(source) as {
    on: { pull_request: { paths: string[] } };
    permissions: unknown;
    concurrency: unknown;
    jobs: { pair: Job & { 'runs-on': string }; 'pair-linux': Job };
  };
  assert.deepEqual(Object.keys(doc).sort(), ['concurrency', 'jobs', 'name', 'on', 'permissions']);
  assert.deepEqual(Object.keys(doc.on), ['pull_request']);
  assert.deepEqual(Object.keys(doc.on.pull_request), ['paths']);
  for (const pin of [
    'tools/runtime/codebase-pins',
    'tools/runtime/check-openai-sandbox.sh',
    'tools/runtime/install-host-packages.sh',
    '.github/workflows/loop-stage.yml',
    'tools/define/producer.json',
    'packages/sandbox/src/step-admission.ts',
    'tools/plan/models-openai.json',
  ])
    assert.ok(doc.on.pull_request.paths.includes(pin));
  assert.deepEqual(doc.permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(doc.jobs), ['pair', 'pair-linux']);
  const { pair } = doc.jobs;
  assert.equal(pair['runs-on'], 'macos-26');
  assert.equal(pair.environment, undefined);
  assert.equal(pair.permissions, undefined);
  assert.doesNotMatch(source, /\b(?:sudo|secrets|id-token|pull_request_target|continue-on-error)\b/i);
  const steps = pair.steps!;
  assert.equal(steps.length, 5);
  assert.match(steps[0]!.uses!, /^actions\/checkout@[a-f0-9]{40}$/);
  assert.deepEqual(steps[0]!.with, { 'persist-credentials': false });
  assert.ok(steps.slice(1).every((step) => !step.uses && step.run));
  const number = '${{ github.event.pull_request.number }}';
  assert.deepEqual(doc.concurrency, { group: 'mcp-pair-pr-' + number, 'cancel-in-progress': true });
  const token = '${{ github.token }}';
  assert.deepEqual(source.match(/\$\{\{[^}]*\}\}/g), [number, token, token]);
  assert.deepEqual(
    steps.filter((step) => step.env),
    [steps[2]],
  );
  assert.deepEqual(steps[2]!.env, { GH_TOKEN: token });
  assert.equal(steps[2]!.run, './aos -- sh tools/runtime/provision-codebase.sh "$RUNNER_TEMP/codebase"');
  assert.match(steps[3]!.run!, /npm ci --ignore-scripts/);
  assert.match(steps[3]!.run!, /scripts\/provision-spec\.mjs/);
  assert.match(steps[4]!.run!, /^\/usr\/bin\/env -i /);
  assert.match(steps[4]!.run!, /\.\/aos -- node --import tsx scripts\/check-mcp-pair\.mjs/);
  // Both jobs give their read token only to the release verifier. Neither producer inherits it.
  const release = {
    name: 'Verify the Codebase archive, release attestation and binary',
    env: { GH_TOKEN: token },
    run: './aos -- sh tools/runtime/provision-codebase.sh "$RUNNER_TEMP/codebase"',
  };
  const verify = {
    name: 'Check that Spec acknowledges the exact Codebase observations',
    run: [
      '/usr/bin/env -i PATH="$PATH" HOME="$HOME" USER="$USER" GITHUB_SHA="$GITHUB_SHA" \\',
      '  ARCHITECT_OS_RUNTIME_ROOT="$ARCHITECT_OS_RUNTIME_ROOT" \\',
      '  ./aos -- node --import tsx scripts/check-mcp-pair.mjs \\',
      '  "$RUNNER_TEMP/codebase/ai-architect-mcp-codebase" "$GITHUB_WORKSPACE/.spec-producer" "$RUNNER_TEMP"',
      '',
    ].join('\n'),
  };
  assert.deepEqual(steps[2], release);
  assert.deepEqual(steps[4], verify);
  assert.deepEqual(doc.jobs['pair-linux'], {
    name: 'Codebase to Spec on Ubuntu (no inference)',
    'runs-on': 'ubuntu-24.04',
    'timeout-minutes': 15,
    steps: [
      { uses: trustedSetup[0].uses, with: { 'persist-credentials': false } },
      ...trustedSetup.slice(1),
      { run: './aos -- npm exec --no -- tsc -b tools/loop tools/deliver tools/define tools/plan' },
      {
        name: 'Isolate the reader as on the OpenAI route',
        run: ['./aos -- sh tools/runtime/install-host-packages.sh codebase', openaiSandbox, ''].join('\n'),
      },
      release,
      { run: './aos -- node --import tsx scripts/provision-spec.mjs' },
      verify,
    ],
  });
});
