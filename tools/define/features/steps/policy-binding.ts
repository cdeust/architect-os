import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Then } from '@cucumber/cucumber';
import { policyProof, specPlanningConfig, specHostJournal, type PolicyProof } from '@architect-os/contracts';
import { driveSpec } from '../../src/application/drive-spec.js';
import { fixture, passedProducer } from './spec-host-recovery.js';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const name = 'dates-iso';
const text = 'Render dates as YYYY-MM-DD.\r\n';
const commit = 'a'.repeat(40);
const target_sha256 = digest('target');
const expected: PolicyProof = { target_sha256, commit, skills: [{ name, sha256: digest(text) }] };
const snapshot = { target_sha256, commit, skills: [{ name, text }] };
const newer = { ...expected, commit: 'b'.repeat(40) };

function policy(change: string) {
  const { config, host, files } = fixture();
  config.policy_source = { path: '/private/target.json', worktree: '/private/worktree', proof: expected };
  if (change !== 'no reader')
    host.readPolicy = (path, worktree) => {
      assert.equal(path, config.policy_source!.path);
      assert.equal(worktree, config.policy_source!.worktree);
      if (change === 'missing') return undefined;
      if (change === 'unreadable') throw Error('missing');
      return { snapshot, proof: change === 'other revision' ? newer : expected };
    };
  const { call } = passedProducer(config, 'reviewed');
  let starts = 0;
  host.call = async (tool, args) => {
    if (tool === 'start_pipeline') {
      starts++;
      const { policy_skills, ...legacy } = args;
      assert.deepEqual(policy_skills, snapshot);
      assert.deepEqual(host.load()?.policy_skills, expected);
      const reply = JSON.parse(await call(tool, legacy));
      if (change === 'missing acknowledgment') return JSON.stringify(reply);
      if (change === 'null acknowledgment') return 'null';
      const ack = change === 'stale acknowledgment' ? newer : expected;
      return JSON.stringify({ ...reply, state_summary: { policy_skills: ack } });
    }
    const result = await call(tool, args);
    if (args['format'] !== 'reviewed_plan_v1' || change === 'legacy plan') return result;
    const receipt = JSON.parse(result);
    const plan = receipt.reviewed_plan;
    const { version, run_id, define_sha256, proposal_sha256 } = plan;
    plan.policy_skills = change === 'other plan' ? newer : expected;
    const binding = { version, run_id, define_sha256, proposal_sha256, policy_skills: plan.policy_skills };
    if (change !== 'unbound plan') {
      plan.plan_sha256 = digest(JSON.stringify(binding) + '\n');
      plan.verdict.plan_sha256 = plan.plan_sha256;
    }
    return JSON.stringify(receipt);
  };
  return { config, host, files, starts: () => starts };
}

Then(
  'the first invalid start field is {string} and the host reports {string}',
  async (field: string, error: string) => {
    const { config, host, files, starts } = policy('nominal');
    const source_sha256 = digest(config.feature_description + '\n');
    config.intent_source = { path: '/private/intent.md', source_sha256 };
    const intent = { source_sha256, feature_sha256: digest(config.feature_description) };
    host.verifyIntent = async () => intent;
    const start = host.call;
    host.call = async (tool, { accepted_intent_v1, ...args }) => {
      assert.equal(tool, 'start_pipeline');
      assert.deepEqual(accepted_intent_v1, intent);
      const reply = JSON.parse(await start(tool, args));
      if (field !== 'intent') reply.state_summary.accepted_intent_v1 = intent;
      if (field !== 'run') reply.state_summary.policy_skills = newer;
      reply.run_id = 'bad';
      return JSON.stringify(reply);
    };
    await assert.rejects(
      driveSpec(host, config, false),
      field === 'run' ? { name: error } : { message: error },
    );
    assert.equal(host.load()?.run_id, undefined);
    assert.equal(files.size, 0);
    await assert.rejects(driveSpec(host, config, true), { message: 'SPEC_START_OUTCOME_UNKNOWN' });
    assert.equal(starts(), 1);
  },
);

Then('a Plan invalid from {string} onward is refused with {string}', async (field: string, error: string) => {
  const { config, host, files } = policy('unbound plan');
  const call = host.call;
  host.call = async (tool, args) => {
    const raw = await call(tool, args);
    if (args['format'] !== 'reviewed_plan_v1') return raw;
    const receipt = JSON.parse(raw);
    const plan = receipt.reviewed_plan;
    if (field !== 'binding') plan.drafter.model = 'different';
    if (field === 'schema' || field === 'policy') plan.policy_skills = newer;
    if (field === 'schema') plan.extra = true;
    return JSON.stringify(receipt);
  };
  await assert.rejects(
    driveSpec(host, config, false),
    field === 'schema' ? { name: error } : { message: error },
  );
  assert.equal(files.size, 0);
  assert.equal(host.load()?.terminal, undefined);
});

Then(
  'an empty declaration keeps the old wire but cannot silently gain a policy on start or resume',
  async () => {
    const { config, host } = fixture();
    const proof = { target_sha256, skills: 'none' as const };
    const source = { path: '/private/target.json', worktree: '/private/worktree', proof };
    config.policy_source = source;
    assert.deepEqual(specPlanningConfig.parse(config).policy_source, source);
    const producer = passedProducer(config, 'reviewed');
    let starts = 0;
    host.call = async (tool, args) => {
      if (tool === 'start_pipeline') {
        starts++;
        assert.ok(!Object.hasOwn(args, 'policy_skills'));
      }
      return producer.call(tool, args);
    };
    host.readPolicy = () => ({ proof: expected, snapshot });
    await assert.rejects(driveSpec(host, config, false), { message: 'SPEC_POLICY_CHANGED' });
    assert.equal(starts, 0);
    assert.equal(host.load(), undefined);
    host.readPolicy = () => ({ proof });
    const first = await driveSpec(host, config, false);
    assert.equal(first.status, 'reviewed');
    assert.equal(host.load()?.policy_skills, undefined);
    assert.deepEqual(await driveSpec(host, config, true), first);
    host.readPolicy = () => ({ proof: expected, snapshot });
    await assert.rejects(driveSpec(host, config, true), { message: 'SPEC_POLICY_CHANGED' });
    host.readPolicy = () => ({ proof: { ...proof, target_sha256: digest('new target') } });
    await assert.rejects(driveSpec(host, config, true), { message: 'SPEC_POLICY_CHANGED' });
    assert.equal(starts, 1);
    const active = policy('nominal');
    active.host.readPolicy = () => ({ proof: expected });
    await assert.rejects(driveSpec(active.host, active.config, false), { message: 'SPEC_POLICY_CHANGED' });
    assert.equal(active.starts(), 0);
  },
);

Then('the policy bound to Define reaches a reviewed Plan and a terminal replay', async () => {
  const { config, host, files, starts } = policy('nominal');
  assert.deepEqual(specPlanningConfig.parse(config).policy_source, config.policy_source);
  for (const key of ['path', 'worktree']) {
    const policy_source = { ...config.policy_source, [key]: 'relative' };
    assert.equal(specPlanningConfig.safeParse({ ...config, policy_source }).success, false);
  }
  const outcome = await driveSpec(host, config, false);
  assert.equal(outcome.status, 'reviewed');
  const saved = specHostJournal.parse(host.load());
  assert.deepEqual(saved.policy_skills, expected);
  assert.deepEqual(JSON.parse(files.get('reviewed-plan.json')!).reviewed_plan.policy_skills, expected);
  for (const bytes of files.values()) {
    assert.ok(!bytes.includes(text.trim()));
    assert.ok(!bytes.includes(config.policy_source!.path));
  }
  assert.deepEqual(await driveSpec(host, config, true), outcome);
  host.readPolicy = () => ({ snapshot, proof: newer });
  await assert.rejects(driveSpec(host, config, true), { message: 'SPEC_POLICY_CHANGED' });
  assert.equal(starts(), 1);
});

Then('the policy host rejects {string} as {string}', async (change: string, reason: string) => {
  const { config, host, files, starts } = policy(change);
  const resume = change.includes('journal');
  if (resume) {
    await driveSpec(host, config, false);
    const saved = host.load()!;
    if (change === 'stale journal') saved.policy_skills = newer;
    else delete saved.policy_skills;
    host.save(saved);
  }
  await assert.rejects(driveSpec(host, config, resume), { message: reason });
  assert.equal(starts(), resume || change.includes('acknowledgment') || change.includes('plan') ? 1 : 0);
  assert.equal(files.size, resume ? 2 : 0);
});

Then('the policy receipt preserves only distinct names and ordered byte digests', () => {
  const many = Array.from({ length: 1000 }, (_, i) => ({
    name: String(i).padEnd(64, '-'),
    sha256: digest(String(i)),
  }));
  assert.deepEqual(policyProof.parse({ ...expected, skills: many }), { ...expected, skills: many });
  const first = expected.skills[0]!;
  for (const name of ['', '-a', '!', 'A', 'a!', 'a'.repeat(65)]) {
    const failure = policyProof.safeParse({ ...expected, skills: [{ ...first, name }] });
    assert.ok(!failure.success);
    assert.equal(
      failure.error.issues[0]?.message,
      'a skill name is 1 to 64 of a-z, 0-9 and -, not starting with -',
    );
  }
  for (const patch of [
    { commit: 'd'.repeat(39) },
    { commit: 'd'.repeat(41) },
    { commit: 'D'.repeat(40) },
    { target_sha256: 'a'.repeat(63) },
    { target_sha256: 'b'.repeat(65) },
    { target_sha256: 'G'.repeat(64) },
    { skills: [] },
    { skills: [first, { ...first, sha256: digest('other') }] },
    { skills: [...many, many[0]] },
    { skills: [{ ...first, text }] },
    { skills: [{ ...first, sha256: 'bad' }] },
    { text },
  ])
    assert.equal(policyProof.safeParse({ ...expected, ...patch }).success, false);
});
