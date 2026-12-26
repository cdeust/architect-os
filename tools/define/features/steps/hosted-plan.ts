import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Then } from '@cucumber/cucumber';
import { INTENT_MAX_BYTES, type SpecHostAction } from '@architect-os/contracts';
import * as planning from '../../src/planning.js';
import { withHostedStartupFixture, replacePinnedFixture, type PlanningWorld } from './planning-transport.js';
import { fixture, noBatch, passedProducer } from './spec-host-recovery.js';
import { driveHostedPlan, driveHostedDefine, driveSpec } from '../../src/application/drive-spec.js';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const json = (value: unknown) => JSON.stringify(value) + '\n';

function reservedGrounding(commit: string) {
  const grounding = {
    commit,
    tree: 'b'.repeat(40),
    producer: { version: '0.15.0', binary_sha256: sha('binary') },
    graph_stats: { nodes: 1, edges: 0, communities: 1, processes: 0 },
    matched_symbols: [{ qualified_name: 'read', file_path: 'reader.ts', match_mode: 'exact_name' as const }],
  };
  return { grounding, define_grounding_sha256: sha(JSON.stringify(grounding)) };
}

function mergedIntent() {
  const feature =
    '# Intent: Read a file\n\nAuthor: Team\nStatus: ready\n\n## Problem\n\nUnclear.\n\n## Proposed outcome\n\nLire été.\n\n## Affected users and systems\n\nReaders.\n\n## Constraints\n\nLow.';
  const intent = '<!-- note -->\n' + feature + '  \n';
  const accepted = { source_sha256: sha(intent), feature_sha256: sha(feature) };
  const decision = { step: 'audit', execution_sha: 'a'.repeat(40), accepted };
  const reader = {
    async file(...args: [string, string, number]) {
      assert.deepEqual(args, [decision.execution_sha, 'steps/_review/audit/intent.md', INTENT_MAX_BYTES]);
      return Buffer.from(intent);
    },
  };
  return { feature, intent, accepted, decision, reader };
}

Then<PlanningWorld>('the hosted entry binds the Define packet before reading the intent', async function () {
  await withHostedStartupFixture(this, async (p, directory, _run, model) => {
    const { decision, reader } = mergedIntent();
    const reserved = reservedGrounding(decision.execution_sha);
    const { grounding, define_grounding_sha256 } = reserved;
    p.config.prd_context = 'feature';
    const args = [process.execPath, p.root, 'startup-check'] as const;
    const unread = {
      async file() {
        return assert.fail('invalid reservation reached the intent reader');
      },
    };
    for (const invalid of [
      reservedGrounding('c'.repeat(40)),
      { grounding, define_grounding_sha256: sha('another packet') },
      { grounding },
      { define_grounding_sha256 },
    ]) {
      await assert.rejects(
        planning.runHostedDefine(...args, { ...decision, ...invalid }, unread, p.config, model),
        { message: 'SPEC_GROUNDING_INVALID' },
      );
    }
    assert.equal(existsSync(directory), false);
    const result = await planning.runHostedDefine(
      ...args,
      { ...decision, ...reserved },
      reader,
      p.config,
      model,
    );
    assert.equal(result.status, 'needs_attention');
    const start = JSON.parse(readFileSync(join(directory, 'spec-started'), 'utf8'));
    assert.equal(start.planning_stage, 'define');
    assert.deepEqual(start.define_grounding_v1, grounding);
    assert.equal(
      JSON.parse(readFileSync(join(directory, '.host.json'), 'utf8')).define_grounding_sha256,
      define_grounding_sha256,
    );
  });
});

Then<PlanningWorld>(
  'hosted Plan starts with a new run and no interactive or Define stage',
  async function () {
    await withHostedStartupFixture(this, async (p, directory, _run, model) => {
      const { feature, intent, accepted, decision, reader } = mergedIntent();
      const { define, receipt, binding } = passedProducer(p.config, '', undefined, 'anthropic');
      p.config.drafter.route.model = receipt.define_review.drafter.model;
      p.config.reviewer.route.model = receipt.define_review.reviewer.model;
      p.config.prd_context = 'feature';
      const { grounding, define_grounding_sha256 } = reservedGrounding(decision.execution_sha);
      const review = json({
        define_grounding_sha256,
        run_id: binding.run_id,
        step: 'audit',
        accepted_intent_v1: accepted,
        define_review: receipt.define_review,
      });
      const run = (mode?: 'start' | 'resume_projection', packet?: typeof grounding) =>
        planning.runHostedPlan(
          process.execPath,
          p.root,
          'startup-check',
          { ...decision, define_grounding_sha256, ...(packet && { grounding: packet }) },
          reader,
          p.config,
          model,
          {
            define,
            review,
          },
          mode,
        );
      await assert.rejects(run('start', grounding), { message: 'SPEC_GROUNDING_INVALID' });
      assert.equal(existsSync(directory), false);
      const server = readFileSync(p.bundle, 'utf8');
      for (const edited of [
        server.replace('reviewed_define_v1:', 'other:'),
        server.replace("reviewed_define_v1: { type: 'object' }", "reviewed_define_v1: { type: 'string' }"),
      ]) {
        replacePinnedFixture(p, edited);
        await assert.rejects(run(), { message: 'SPEC_PLAN_STAGE_UNAVAILABLE' });
        assert.equal(existsSync(join(directory, 'spec-started')), false);
        assert.equal(existsSync(join(directory, '.host.json')), false);
      }
      replacePinnedFixture(p, server.replace("'define_review_v1'", "'unavailable'"));
      assert.deepEqual(await run(), {
        status: 'needs_attention',
        run_id: 'run_fixture_native',
        activity: noBatch,
        action: {
          kind: 'done',
          summary: '',
          outcome: { status: 'needs_attention', reasons: ['fixture complete'] },
        },
      });
      assert.deepEqual(JSON.parse(readFileSync(join(directory, 'spec-started'), 'utf8')), {
        accepted_intent_v1: accepted,
        feature_description: feature,
        plan_step: 'audit',
        prd_context: 'feature',
        cortex_enabled: false,
        reviewed_define_v1: { define_handoff_v1: define, define_review_v1: review },
      });
      assert.equal(readFileSync(join(directory, '.merged-intent.md'), 'utf8'), intent);
      assert.equal(existsSync(join(directory, 'reviewed-plan.json')), false);
      assert.ok(existsSync(join(directory, '.lease-3.done')));
      await assert.rejects(run(), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
      await assert.rejects(run('resume_projection'), { message: 'SPEC_PLAN_PROJECTION_NOT_PENDING' });
    });
  },
);

function exchange(change: string, hostedProvider?: 'anthropic') {
  const { host, files, config } = fixture();
  if (hostedProvider) {
    config.drafter = {
      ...config.drafter,
      account: hostedProvider,
      route: { ...config.drafter.route, provider: hostedProvider },
    };
    config.reviewer = {
      ...config.reviewer,
      account: hostedProvider,
      route: { ...config.reviewer.route, provider: hostedProvider },
    };
  }
  const { define, receipt, binding } = passedProducer(config, '', undefined, hostedProvider);
  const sourceRun = binding.run_id;
  const run_id = change === 'source run reused' ? sourceRun : 'run_plan_transport';
  const accepted = { source_sha256: sha('approved'), feature_sha256: sha(config.feature_description) };
  if (change !== 'no intent')
    config.intent_source = { path: '/private/intent.md', source_sha256: accepted.source_sha256 };
  if (change !== 'no context') config.prd_context = 'feature';
  host.verifyIntent = async () => accepted;
  host.readGrounding = async () => assert.fail('the earlier job owns grounding');
  const source = {
    define:
      change === 'changed Define'
        ? define.replace('Bind.', 'Changed.')
        : change === 'missing Define LF'
          ? define.trimEnd()
          : define,
    review: '',
  };
  const review = {
    run_id: change === 'wrong source run' ? run_id : sourceRun,
    step: change === 'wrong step' ? 'other' : config.plan_step,
    accepted_intent_v1: change === 'wrong intent' ? { ...accepted, source_sha256: sha('foreign') } : accepted,
    define_review: structuredClone(receipt.define_review),
    ...(change === 'wrong policy' && {
      policy_skills: {
        target_sha256: sha('other'),
        commit: 'a'.repeat(40),
        skills: [{ name: 'rule', sha256: sha('rule') }],
      },
    }),
    ...(change === 'unexpected grounding' && { define_grounding_sha256: sha('grounding') }),
  };
  if (change === 'wrong drafter') review.define_review.drafter.model = 'foreign';
  if (change === 'wrong reviewer') review.define_review.reviewer.model = 'foreign';
  if (change === 'unresolved finding') review.define_review.axes.missing_edge_case.status = 'finding';
  if (change === 'missing Define LF') review.define_review.define_sha256 = sha(source.define);
  source.review = json(review);
  if (change === 'missing review LF') source.review = source.review.trimEnd();
  if (change === 'duplicate review key') source.review = source.review.replace('{', '{"step":"other",');
  if (change === 'substituted review') receipt.define_review.input_sha256 = sha('other review');
  const plan = receipt.reviewed_plan;
  if (change === 'plan bound to transport') plan.run_id = run_id;
  if (change === 'foreign criterion') {
    plan.proposal.acceptance_ids = ['AC-2'];
    plan.proposal_sha256 = sha(json(plan.proposal));
    plan.plan_sha256 = plan.verdict.plan_sha256 = sha(
      json({ ...binding, proposal_sha256: plan.proposal_sha256 }),
    );
  }
  // Deliberately keep the producer's order, even when it differs from the schema's.
  const projection = JSON.stringify({ define_review: receipt.define_review, reviewed_plan: plan });
  const turns: string[] = [];
  host.authorize = async (account) => !(change === 'no reviewer quota' && account.route.model === 'reviewer');
  host.invoke = async (inv, account) => {
    turns.push(inv.model);
    if (change === 'refused ' + inv.description) throw Error('refused');
    return { ...account, text: 'reply', session_id: 'session-' + inv.model };
  };
  function batch(role: 'draft' | 'review', id: string): SpecHostAction {
    const reviewer = role === 'review';
    const batch_id =
      change === 'Define batch'
        ? 'section_generate'
        : reviewer && change === 'Define judge'
          ? 'self_check_verify_' + sha(id)
          : 'spec_plan_' + role + '_' + sha(id);
    const route = (change === 'wrong ' + role + ' route' ? !reviewer : reviewer)
      ? config.reviewer.route
      : config.drafter.route;
    const invocation = {
      invocation_id: change === 'wrong invocation' ? 'other' : batch_id,
      prompt: 'prompt',
      subagent_type: 'agent',
      description: role,
      model: route.model,
      model_route: route,
      isolation: 'none' as const,
    };
    const invocations = [invocation];
    if (change === 'second invocation') invocations.push({ ...invocation, invocation_id: 'extra' });
    return { kind: 'spawn_subagents', purpose: reviewer ? 'judge' : 'draft', batch_id, invocations };
  }
  const actions: SpecHostAction[] = [batch('draft', 'first'), batch('review', 'second')];
  if (change === 'failed') actions[0] = { kind: 'failed', step: 'plan', reason: 'producer stopped' };
  if (change === 'two drafts') actions[1] = batch('draft', 'second');
  if (change === 'two reviews') actions[0] = batch('review', 'first');
  if (change === 'no drafts') actions.splice(0, 1);
  if (change === 'no turns') actions.length = 0;
  if (change === 'no review') actions.pop();
  if (change === 'question')
    actions[0] = {
      kind: 'ask_user',
      question_id: 'q',
      header: 'Select',
      description: 'Choice',
      options: null,
      multi_select: false,
    };
  if (change === 'write')
    actions[0] = { kind: 'write_file', path: 'prd-output/run_plan/data.md', content: 'data' };
  const done = { kind: 'done', summary: 'complete', outcome: { status: 'passed', reasons: [] } };
  let lost = change === 'lost';
  let started = false;
  host.call = async (tool, args) => {
    if (tool === 'start_pipeline') {
      assert.equal(started, false);
      started = true;
      assert.deepEqual(args, {
        accepted_intent_v1: accepted,
        feature_description: config.feature_description,
        plan_step: config.plan_step,
        prd_context: 'feature',
        request_size: undefined,
        cortex_enabled: false,
        reviewed_define_v1: { define_handoff_v1: source.define, define_review_v1: source.review },
      });
      return json({
        run_id,
        state_summary: {
          planning_stage: change === 'Define ack' ? 'define' : 'plan',
          accepted_intent_v1: accepted,
        },
      });
    }
    assert.equal(args['run_id'], run_id);
    if (tool === 'submit_action_result') {
      actions.shift();
      return json({ run_id });
    }
    if (args['format'] === 'action') {
      const action = actions[0] ?? done;
      const count = 'invocations' in action ? action.invocations.length : 0;
      return json({ run_id, action, __page: { offset: 0, count, total: count, next_offset: null } });
    }
    if (args['format'] === 'define_handoff_v1')
      return change === 'substituted handoff' ? define : define.slice(0, -1);
    assert.deepEqual(args, { run_id, format: 'reviewed_plan_v1', plan_step: 'audit' });
    if (lost) {
      lost = false;
      throw Error('lost projection');
    }
    return change === 'duplicate plan key' ? projection.replace('{', '{"reviewed_plan":null,') : projection;
  };
  return {
    host,
    config,
    source,
    files,
    turns,
    run_id,
    sourceRun,
    projection,
    actions,
    done,
    started: () => started,
  };
}

Then<PlanningWorld>(
  'hosted Plan reconnects after losing only its final projection without another model turn',
  async function () {
    await withHostedStartupFixture(this, async (p, directory) => {
      const { decision, reader } = mergedIntent();
      const { config, host, source, sourceRun, actions, done, projection, turns } = exchange('', 'anthropic');
      const model = { billing: config.drafter.billing, authorize: host.authorize, invoke: host.invoke };
      config.bundle_sha256 = p.config.bundle_sha256;
      delete config.intent_source;
      source.review = json({ ...JSON.parse(source.review), accepted_intent_v1: decision.accepted });
      writeFileSync(
        join(p.root, 'mcp-server/projection.json'),
        json({ actions, done, projection: JSON.parse(projection), define: JSON.parse(source.define) }),
      );
      const start = (
        mode?: 'resume_projection',
        overrides: { node?: string; root?: string; config?: typeof config; source?: typeof source } = {},
      ) =>
        planning.runHostedPlan(
          overrides.node ?? process.execPath,
          overrides.root ?? p.root,
          'startup-check',
          decision,
          reader,
          overrides.config ?? config,
          model,
          overrides.source ?? source,
          mode,
        );
      const mismatch = { message: 'SPEC_RUN_JOURNAL_MISMATCH' };
      await assert.rejects(start('resume_projection'), mismatch);
      await assert.rejects(start(), /Connection closed/);
      assert.deepEqual(turns, ['author', 'reviewer']);
      await assert.rejects(start(), mismatch);
      decision.execution_sha = 'b'.repeat(40);
      await assert.rejects(start('resume_projection'), mismatch);
      decision.execution_sha = 'a'.repeat(40);
      for (const change of [
        { source: { ...source, review: source.review + ' ' } },
        { source: { ...source, define: source.define + ' ' } },
        { config: { ...config, request_size: 'tiny' as const } },
        { node: 'other-node' },
        { root: '/other' },
      ])
        await assert.rejects(start('resume_projection', change), mismatch);
      await assert.rejects(Reflect.apply(start, null, ['restart']), { message: 'SPEC_PLAN_MODE_INVALID' });
      assert.deepEqual(await start('resume_projection'), {
        status: 'plan_reviewed',
        run_id: sourceRun,
        transport_run_id: 'run_fixture_native',
        step: 'audit',
        reviewed_plan: projection + '\n',
      });
      assert.deepEqual(turns, ['author', 'reviewer']);
      assert.equal(readFileSync(join(directory, 'spec-started'), 'utf8').trim().split('\n').length, 1);
      assert.equal(readFileSync(join(directory, 'submitted.ndjson'), 'utf8').trim().split('\n').length, 2);
    });
  },
);

Then('hosted Plan preserves the reviewed files and the original run through a lost projection', async () => {
  const { host, config, source, turns, files, run_id, sourceRun, projection } = exchange('lost');
  await assert.rejects(driveHostedPlan(host, config, source), { message: 'lost projection' });
  assert.equal(host.load()?.run_id, run_id);
  const saved = host.load()!;
  for (const history of [[], [{ ...saved.history.at(-1)!, phase: 'acknowledged' as const }]]) {
    host.save({ ...saved, history });
    await assert.rejects(driveHostedPlan(host, config, source, true), {
      message: 'SPEC_PLAN_PROJECTION_NOT_PENDING',
    });
  }
  host.save(saved);
  await assert.rejects(driveHostedPlan(host, { ...config, request_size: 'tiny' }, source, true), {
    message: 'SPEC_RUN_JOURNAL_MISMATCH',
  });
  for (const other of [
    { ...source, define: source.define + ' ' },
    { ...source, review: source.review + ' ' },
  ]) {
    await assert.rejects(driveHostedPlan(host, config, other, true), {
      message: 'SPEC_RUN_JOURNAL_MISMATCH',
    });
  }
  await assert.rejects(driveHostedDefine(host, config, true), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
  await assert.rejects(driveSpec(host, config, true), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
  assert.deepEqual(await driveHostedPlan(host, config, source, true), {
    status: 'plan_reviewed',
    run_id: sourceRun,
    transport_run_id: run_id,
    step: 'audit',
    reviewed_plan: projection + '\n',
  });
  assert.deepEqual(turns, ['author', 'reviewer']);
  assert.equal(files.size, 0);
});

Then('hosted Plan stops at the failure of its producer', async () => {
  const { host, config, source, files, turns, run_id } = exchange('failed');
  assert.deepEqual(await driveHostedPlan(host, config, source), {
    status: 'failed',
    run_id,
    activity: noBatch,
    action: { kind: 'failed', step: 'plan', reason: 'producer stopped' },
  });
  assert.deepEqual(turns, []);
  assert.equal(files.size, 0);
  await assert.rejects(driveHostedPlan(host, config, source, true), {
    message: 'SPEC_PLAN_PROJECTION_NOT_PENDING',
  });
});

Then('hosted Plan rejects {string} with {string}', async (change: string, code: string) => {
  const { host, config, source, files, started, turns } = exchange(change);
  await assert.rejects(driveHostedPlan(host, config, source), { message: code });
  assert.equal(files.size, 0);
  if (code === 'SPEC_PLAN_SOURCE_INVALID' || code === 'SPEC_PLAN_INPUT_REQUIRED') {
    assert.equal(started(), false);
    assert.equal(host.load(), undefined);
  }
  if (['question', 'write', 'Define batch', 'source run reused', 'Define ack'].includes(change))
    assert.deepEqual(turns, []);
});

Then('hosted Plan requires independently verified Define grounding', async function () {
  const { host, config, source, started } = exchange('unexpected grounding');
  const digest = sha('grounding');
  const run = (expected: string) => driveHostedPlan(host, config, source, false, undefined, expected);
  await assert.rejects(run(sha('other')), /SPEC_PLAN_SOURCE_INVALID/);
  assert.equal(started(), false);
  assert.equal((await run(digest)).status, 'plan_reviewed');
  const missing = exchange('');
  await assert.rejects(
    driveHostedPlan(missing.host, missing.config, missing.source, false, undefined, digest),
    /SPEC_PLAN_SOURCE_INVALID/,
  );
  assert.equal(missing.started(), false);
});
