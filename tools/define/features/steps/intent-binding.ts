import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Then } from '@cucumber/cucumber';
import { specHostJournal, type AcceptedIntent } from '@architect-os/contracts';
import { driveSpec } from '../../src/application/drive-spec.js';
import { fixture, passedProducer } from './spec-host-recovery.js';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const other = digest('other');
function binding(change = '') {
  const { config, host, files } = fixture();
  const source_sha256 = digest(config.feature_description + '\n');
  config.intent_source = { path: '/private/intent.md', source_sha256 };
  const expected = { source_sha256, feature_sha256: digest(config.feature_description) };
  const accepted: AcceptedIntent = { ...expected };
  if (change === 'other source') accepted.source_sha256 = other;
  if (change === 'other input') accepted.feature_sha256 = other;
  if (change !== 'no verifier') host.verifyIntent = async () => accepted;
  const { call } = passedProducer(config, 'reviewed');
  let starts = 0;
  host.call = async (tool, args) => {
    if (tool !== 'start_pipeline') return call(tool, args);
    starts++;
    const { accepted_intent_v1, ...legacy } = args;
    assert.deepEqual(accepted_intent_v1, expected);
    assert.deepEqual(host.load()?.accepted_intent_v1, expected);
    const reply = JSON.parse(await call(tool, legacy));
    if (change === 'null acknowledgment') return 'null';
    if (change === 'no acknowledgment') return JSON.stringify(reply);
    const ack = change === 'stale acknowledgment' ? { ...expected, source_sha256: other } : expected;
    return JSON.stringify({ ...reply, state_summary: { accepted_intent_v1: ack } });
  };
  return { host, config, files, expected, starts: () => starts };
}

Then(
  'an accepted intent has one private chain to the terminal Plan, not a public acceptance field',
  async () => {
    const { host, config, files, expected, starts } = binding();
    const outcome = await driveSpec(host, config, false);
    assert.equal(outcome.status, 'reviewed');
    const stored = specHostJournal.parse(host.load());
    assert.equal(stored.run_id, outcome.run_id);
    assert.deepEqual(stored.accepted_intent_v1, expected);
    assert.deepEqual(stored.terminal, {
      define_sha256: digest(files.get('define.json')!),
      reviewed_plan_sha256: digest(files.get('reviewed-plan.json')!),
    });
    for (const bytes of files.values()) {
      assert.ok(!bytes.includes(expected.source_sha256));
      assert.ok(!bytes.includes(config.intent_source!.path));
    }
    assert.deepEqual(await driveSpec(host, config, true), outcome);
    assert.equal(starts(), 1);
  },
);

Then(
  'the host rejects {string} in the accepted intent chain with {string}',
  async (change: string, reason: string) => {
    const { host, config, starts } = binding(change);
    const resume = change.includes('journal');
    if (resume) {
      await driveSpec(host, config, false);
      const saved = host.load()!;
      if (change === 'stale journal') saved.accepted_intent_v1!.source_sha256 = other;
      else delete saved.accepted_intent_v1;
      host.save(saved);
    }
    await assert.rejects(driveSpec(host, config, resume), { message: reason });
    assert.equal(starts(), resume || change.includes('acknowledgment') ? 1 : 0);
  },
);

import { readAcceptedIntent, hostedRequest } from '../../src/infrastructure/hosted-request.js';
import { loadIntentForm } from '@architect-os/sandbox';
import { canonicalIntent, parseIntent, type SpecRoute } from '@architect-os/contracts';

Then('the host binds the accepted provider for case {string}', async function (kind: string) {
  const provider = kind === 'legacy' ? undefined : 'openai';
  const source =
    '# Intent: Read a file\n\nAuthor: Team\nStatus: ready\n' +
    (provider ? 'Provider: openai\n' : '') +
    '\n## Problem\n\nUnclear.\n\n## Proposed outcome\n\nLire été.\n\n## Affected users and systems\n\nReaders.\n\n## Constraints\n\nLow.\n';
  const form = loadIntentForm();
  const canonical = canonicalIntent(form, parseIntent(form, source)).trim();
  const decision = {
    step: 'test',
    execution_sha: 'a'.repeat(40),
    accepted: { source_sha256: digest(source), feature_sha256: digest(canonical) },
    provider: (kind === 'substituted dispatch'
      ? 'anthropic'
      : (provider ?? 'anthropic')) as SpecRoute['provider'],
  };
  const reader = { file: async () => Buffer.from(source) };
  if (kind === 'substituted dispatch') {
    await assert.rejects(readAcceptedIntent(decision, reader), { message: 'SPEC_INTENT_PROVIDER_MISMATCH' });
    return;
  }
  const read = await readAcceptedIntent(decision, reader);
  assert.equal(read.provider, provider ?? 'anthropic');
  if (kind === 'wrong preset') {
    const { config } = fixture();
    await assert.rejects(hostedRequest(decision, reader, config, '/private'), {
      message: 'SPEC_INTENT_PROVIDER_MISMATCH',
    });
  }
});
