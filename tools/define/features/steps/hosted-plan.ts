import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import {
  acceptLocalStage,
  localStageCommit,
  requireLocalAcceptance,
  readLocalIntent,
} from '@architect-os/sandbox';
import { Then } from '@cucumber/cucumber';
import { codexModels, type SpecHostAction } from '@architect-os/contracts';
import * as planning from '../../src/planning.js';
import { withHostedStartupFixture, replacePinnedFixture, type PlanningWorld } from './planning-transport.js';
import { fixture, noBatch, passedProducer } from './spec-host-recovery.js';
import { driveHostedPlan, driveHostedDefine, driveSpec } from '../../src/application/drive-spec.js';

const [ASTRA, SOL] = codexModels;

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
    async file(...args: [string, string]) {
      assert.deepEqual(args, [decision.execution_sha, 'steps/_review/audit/intent.md']);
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

function exchange(change: string, hostedProvider?: 'anthropic' | 'openai') {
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
    assert.equal(tool, 'get_pipeline_state');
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

Then<PlanningWorld>(
  'the grounded workstation handles {string} before publication',
  async function (change: string) {
    await withHostedStartupFixture(this, async (p, directory) => {
      const openai = change.startsWith('OpenAI ');
      const recovery = change.startsWith('OpenAI pull recovery');
      const exhausted = change.endsWith('exhaustion');
      const { intent, feature, accepted, decision } = mergedIntent();
      const { grounding, define_grounding_sha256 } = reservedGrounding(decision.execution_sha);
      const { config, host, turns, source, sourceRun, actions, done, projection } = exchange(
        '',
        openai ? 'openai' : 'anthropic',
      );
      const model = { billing: config.drafter.billing, authorize: host.authorize, invoke: host.invoke };
      const path = join(p.root, 'intent.md');
      const target = join(p.root, 'target.json');
      const worktree = join(p.root, 'worktree');
      const description = json({
        description: 'Fixture target.',
        repository: 'example-owner/example-repository',
        remote: 'origin',
        destination: 'main',
        workPrefix: 'aos/',
        pullRequestTitle: 'Step ${name}',
        trialPrefix: 'aos-trial/',
        requires: { step: { outcome: 'passed', checks: 'none' }, gate: 'none', ci: 'none' },
        appendOnly: [],
      });
      writeFileSync(target, description);
      writeFileSync(path, intent);
      mkdirSync(worktree);
      config.intent_source = { path, source_sha256: accepted.source_sha256 };
      config.feature_description = feature;
      config.policy_source = {
        path: target,
        worktree,
        proof: { target_sha256: sha(description), skills: 'none' },
      };
      if (change === 'no Define stage' || change === 'no Plan stage') {
        const capability = change === 'no Define stage' ? 'planning_stage:' : 'reviewed_define_v1:';
        replacePinnedFixture(p, readFileSync(p.bundle, 'utf8').replace(capability, 'other:'));
      }
      config.bundle_sha256 = p.config.bundle_sha256;
      config.drafter.quota = config.reviewer.quota = exhausted ? 2 : 3;
      const review = { ...JSON.parse(source.review), accepted_intent_v1: accepted, define_grounding_sha256 };
      const failed = { kind: 'failed', step: 'audit', reason: 'fixture' };
      const defineActions = change === 'Define refusal' ? [failed] : [actions[0]];
      writeFileSync(
        join(p.root, 'mcp-server/projection.json'),
        json({
          defineActions,
          actions: change === 'Plan refusal' ? [failed] : actions,
          done,
          define: JSON.parse(source.define),
          review,
          projection: JSON.parse(projection),
        }),
      );
      const build = { model: 'author', effort: 'medium', limitSeconds: 600 };
      const policy = {
        step: openai
          ? {
              build: { ...build, provider: 'openai', model: ASTRA },
              reviews: [{ ...build, provider: 'openai', model: SOL, name: 'acceptance' }],
            }
          : { build, reviews: [{ ...build, model: 'reviewer', name: 'acceptance' }] },
        scout_questions: {},
      };
      let checks = 0;
      const check = () => {
        checks++;
        if (change === 'OpenAI edited Spec after Plan' && checks === 5)
          writeFileSync(join(directory, 'spec.md'), 'changed during the Plan');
        if (change === 'tree moved' && checks === 3) throw Error('SPEC_GROUNDING_CHANGED');
        if (change === 'edit after Plan' && checks === 4) writeFileSync(path, intent + ' ');
        if (change === 'packet changed' && checks === 2) {
          // Change the persisted packet after it was sent to Define, at the end of the last turn.
          const answer = model.invoke;
          model.invoke = async (...args) => {
            writeFileSync(join(directory, 'grounding.json'), json({ ...grounding, tree: 'f'.repeat(40) }));
            return answer(...args);
          };
        }
      };
      let displayed = '';
      const pulls = change.startsWith('OpenAI pull');
      const retryIntent = change.startsWith('OpenAI pull Intent ');
      let interrupt = retryIntent;
      let originalIntent: string | undefined;
      const input = Object.assign(new PassThrough(), { isTTY: !pulls && change !== 'OpenAI noninteractive' });
      const reviewed: string[] = [];
      const commits: string[] = [];
      const pages = {
        specificationPage: () => 'Reviewed specification',
        planPage: () => 'Reviewed plan',
      };
      const start = (resumeReviewed = false) =>
        planning.runGroundedPlanning(
          process.execPath,
          p.root,
          'startup-check',
          config,
          model,
          {
            stdin: openai
              ? input
              : Object.assign(Readable.from([change === 'decline' ? 'stop\n' : 'accept\n']), {
                  isTTY: true,
                }),
            stderr: {
              isTTY: true,
              write(text: string) {
                displayed += text;
                const match = /\n(intent|spec) commit: ([a-f0-9]{40})\n/.exec(text);
                if (openai && !text.startsWith('\nReviewed Plan commit: ')) {
                  assert.ok(match, 'an approval prompt must name the stage and its exact commit');
                  assert.ok(
                    text.endsWith('Enter the full commit ID to accept this revision, or stop to decline: '),
                  );
                }
                if (!match) return;
                const stage = match[1] as 'intent' | 'spec';
                assert.equal(match[2], localStageCommit(directory, stage));
                assert.deepEqual(turns, stage === 'intent' ? [] : ['author']);
                assert.equal(existsSync(join(directory, 'plan/spec-started')), false);
                if (stage === 'spec') {
                  assert.ok(text.includes('Reviewed specification'));
                  if (change === 'OpenAI changed Spec') writeFileSync(join(directory, 'spec.md'), 'changed');
                }
                const answer =
                  change === 'OpenAI decline ' + stage
                    ? 'stop'
                    : stage === 'spec' && change === 'OpenAI stale decision'
                      ? localStageCommit(directory, 'intent')
                      : match[2];
                input.write(answer + '\n');
              },
            },
          },
          {
            policy,
            // Recover an interrupted Spec with the default, without requesting a retained Plan.
            ...(change === 'OpenAI pull recovery' ? {} : { resumeReviewed }),
            pages: change === 'OpenAI missing pages' ? undefined : pages,
            ...(pulls && {
              async reviewPull(stage, page, commit, _originalPage, requireExistingPull): Promise<void> {
                assert.equal(commit, localStageCommit(directory, stage));
                assert.equal(stage, reviewed.length % 2 ? 'spec' : 'intent');
                if (stage === 'intent') {
                  assert.equal(page, feature);
                  assert.equal(requireExistingPull, !!originalIntent);
                  if (originalIntent) assert.equal(commit, originalIntent);
                  originalIntent = commit;
                  if (interrupt && change === 'OpenAI pull Intent pending')
                    throw Error('SPEC_REVIEW_PULL_REFUSED');
                  if (retryIntent && !interrupt)
                    await assert.rejects(start(), { message: 'SPEC_JOURNAL_IN_USE' });
                } else assert.ok(page.includes('Reviewed specification'));
                assert.deepEqual(
                  turns,
                  resumeReviewed ? ['author', 'author', 'reviewer'] : reviewed.length === 0 ? [] : ['author'],
                );
                assert.equal(existsSync(join(directory, 'plan')), resumeReviewed);
                reviewed.push(stage);
                commits.push(commit);
                if ((change === 'OpenAI pull refusal' || recovery) && reviewed.length === 2)
                  throw Error('SPEC_REVIEW_PULL_REFUSED');
              },
            }),
            check,
            async observe(canonical) {
              assert.equal(canonical, feature);
              if (interrupt) throw Error('SPEC_GROUNDING_CHANGED');
              if (change === 'intent edit') writeFileSync(path, intent + ' ');
              return change === 'empty graph' ? { ...grounding, matched_symbols: [] } : grounding;
            },
          },
        );
      const read = (name: string) => readFileSync(join(directory, name), 'utf8');
      // An empty Plan directory alone is not a reviewed Define journal.
      if (change === 'OpenAI decline intent')
        mkdirSync(join(directory, 'plan'), { recursive: true, mode: 0o700 });
      let before: string | undefined;
      if (retryIntent) {
        const pending = change === 'OpenAI pull Intent pending';
        await assert.rejects(start(), {
          message: pending ? 'SPEC_REVIEW_PULL_REFUSED' : 'SPEC_GROUNDING_CHANGED',
        });
        const commit = localStageCommit(directory, 'intent');
        assert.equal(commit, originalIntent);
        if (pending)
          assert.throws(() => requireLocalAcceptance(directory, 'intent', commit), /LOCAL_STAGE_INVALID/);
        else requireLocalAcceptance(directory, 'intent', commit);
        assert.equal(existsSync(join(directory, '.host.json')), false);
        assert.equal(existsSync(join(directory, 'spec-started')), false);
        assert.deepEqual(turns, []);
        interrupt = false;
        reviewed.length = commits.length = checks = 0;
      }
      if (recovery) {
        await assert.rejects(start(), { message: 'SPEC_REVIEW_PULL_REFUSED' });
        before = read('.host.json');
        assert.deepEqual(turns, ['author']);
        assert.deepEqual(reviewed, ['intent', 'spec']);
        const partial = JSON.parse(before);
        partial.history.pop();
        writeFileSync(join(directory, '.host.json'), json(partial));
        await assert.rejects(start(), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
        writeFileSync(join(directory, '.host.json'), before);
        const page = read('spec.md');
        writeFileSync(join(directory, 'spec.md'), 'different');
        await assert.rejects(start(), { message: 'LOCAL_STAGE_INVALID' });
        writeFileSync(join(directory, 'spec.md'), page);
        const handoff = read('define.json');
        writeFileSync(join(directory, 'define.json'), handoff + ' ');
        await assert.rejects(start(), { message: 'LOCAL_STAGE_INVALID' });
        writeFileSync(join(directory, 'define.json'), handoff);
        assert.deepEqual(reviewed, ['intent', 'spec']);
        assert.deepEqual(turns, ['author']);
        checks = 0;
      }
      const errors: Record<string, string> = {
        'OpenAI pull refusal': 'SPEC_REVIEW_PULL_REFUSED',
        'OpenAI pull recovery exhaustion': 'SPEC_PLAN_TURNS_MISSING',
        'OpenAI decline intent': 'SPEC_INTENT_DECLINED',
        'OpenAI decline spec': 'SPEC_APPROVAL_DECLINED',
        'OpenAI stale decision': 'SPEC_APPROVAL_DECLINED',
        'OpenAI changed Spec': 'SPEC_APPROVAL_CHANGED',
        'OpenAI edited Spec after Plan': 'SPEC_APPROVAL_CHANGED',
        'OpenAI noninteractive': 'SPEC_INTENT_TERMINAL_REQUIRED',
        'OpenAI missing pages': 'SPEC_LOCAL_PAGES_REQUIRED',
        decline: 'SPEC_INTENT_DECLINED',
        'empty graph': 'SPEC_GROUNDING_EMPTY',
        'intent edit': 'SPEC_INTENT_CHANGED',
        'edit after Plan': 'SPEC_INTENT_CHANGED',
        'no Define stage': 'SPEC_DEFINE_STAGE_UNAVAILABLE',
        'no Plan stage': 'SPEC_PLAN_STAGE_UNAVAILABLE',
        'tree moved': 'SPEC_GROUNDING_CHANGED',
        'packet changed': 'SPEC_GROUNDING_JOURNAL_MISMATCH',
        exhaustion: 'SPEC_PLAN_TURNS_MISSING',
      };
      const reopen = change === 'OpenAI pull resume reviewed';
      if (reopen) {
        await assert.rejects(start(true), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
        assert.deepEqual(turns, []);
        assert.deepEqual(reviewed, []);
        checks = 0;
      }
      if (
        retryIntent ||
        reopen ||
        ['success', 'OpenAI success', 'OpenAI pull reviews', 'OpenAI pull recovery'].includes(change)
      ) {
        assert.deepEqual(await start(), {
          status: 'reviewed',
          run_id: sourceRun,
          transport_run_id: 'run_fixture_native',
          step: 'audit',
          define_grounding_sha256,
          policy: join(directory, 'grounded-policy.json'),
        });
        assert.equal(read('define.json'), source.define);
        assert.equal(read('define-review.json'), json(review));
        assert.equal(read('reviewed-plan.json'), projection + '\n');
        assert.equal(read('grounding.json'), JSON.stringify(grounding));
        const approvedPolicy = {
          ...policy,
          grounding: {
            packet: grounding,
            define_review_v1: json(review),
            reviewed_plan_sha256: sha(projection + '\n'),
            target_sha256: sha(description),
          },
        };
        assert.equal(read('grounded-policy.json'), JSON.stringify(approvedPolicy, null, 2) + '\n');
        const first = JSON.parse(read('spec-started'));
        const second = JSON.parse(read('plan/spec-started'));
        assert.deepEqual(first.define_grounding_v1, grounding);
        assert.equal(second.define_grounding_v1, undefined);
        assert.deepEqual(second.reviewed_define_v1, {
          define_handoff_v1: source.define,
          define_review_v1: json(review),
        });
        // A concurrent retry checks the workstation once before the held lease stops it.
        assert.equal(checks, retryIntent ? 6 : openai ? 5 : 4);
        if (openai) {
          assert.equal(readLocalIntent(directory), feature);
          assert.ok(!displayed.includes('<!-- note -->'));
          for (const stage of ['intent', 'spec'] as const)
            requireLocalAcceptance(directory, stage, localStageCommit(directory, stage));
          const commit = localStageCommit(directory, 'plan');
          if (pulls) {
            assert.deepEqual(reviewed.slice(-2), ['intent', 'spec']);
            assert.equal(displayed, '');
          } else {
            assert.ok(displayed.includes(commit));
            assert.ok(
              displayed.endsWith(
                '\nReviewed Plan commit: ' + commit + '\nRead the Plan and run plan-approve separately.\n',
              ),
            );
          }
          assert.throws(() => requireLocalAcceptance(directory, 'plan', commit), /LOCAL_STAGE_INVALID/);
        } else assert.equal(existsSync(join(directory, '.stages.git')), false);
        await assert.rejects(start(), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
        if (reopen) {
          const commit = localStageCommit(directory, 'plan');
          const original = read('plan/.host.json');
          const records = ['.host.json', 'plan/.host.json', 'submitted.ndjson', 'plan/submitted.ndjson'];
          const saved = records.map(read);
          const partial = JSON.parse(original);
          partial.history.pop();
          writeFileSync(join(directory, 'plan/.host.json'), json(partial));
          await assert.rejects(start(true), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
          writeFileSync(join(directory, 'plan/.host.json'), original);
          for (const name of ['plan.md', 'reviewed-plan.json', 'grounded-policy.json']) {
            const text = read(name);
            writeFileSync(join(directory, name), text + ' ');
            await assert.rejects(start(true), { message: 'LOCAL_STAGE_INVALID' });
            writeFileSync(join(directory, name), text);
          }
          assert.deepEqual(reviewed, ['intent', 'spec']);
          assert.equal((await start(true)).status, 'reviewed');
          assert.deepEqual(commits.slice(2), commits.slice(0, 2));
          assert.equal(localStageCommit(directory, 'plan'), commit);
          assert.throws(() => requireLocalAcceptance(directory, 'plan', commit), /LOCAL_STAGE_INVALID/);
          const review = (approve: () => Promise<number>) =>
            planning.withPendingPlanReview('startup-check', approve);
          const unreachable = async () => assert.fail('second approval reached');
          await review(async () => {
            await assert.rejects(review(unreachable), { message: 'SPEC_JOURNAL_IN_USE' });
            acceptLocalStage(directory, 'plan', commit);
            return 0;
          });
          await assert.rejects(review(unreachable), { message: 'LOCAL_STAGE_INVALID' });
          await assert.rejects(start(true), { message: 'LOCAL_STAGE_INVALID' });
          assert.deepEqual(reviewed, ['intent', 'spec', 'intent', 'spec']);
          assert.deepEqual(records.map(read), saved);
        }
        assert.deepEqual(turns, ['author', 'author', 'reviewer']);
      } else {
        if (errors[change]) await assert.rejects(start(), { message: errors[change] });
        else assert.equal((await start()).status, 'failed');
        if (change === 'OpenAI decline intent') {
          const prompts = displayed;
          await assert.rejects(start(), { message: 'LOCAL_STAGE_INVALID' });
          assert.equal(displayed, prompts);
        }
        if (change === 'OpenAI decline spec') {
          // A terminal decision cannot reopen Define through the pull-request recovery path.
          const previous = read('.host.json');
          const prompts = displayed;
          await assert.rejects(start(), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
          assert.equal(displayed, prompts);
          assert.equal(read('.host.json'), previous);
        }
        assert.equal(existsSync(join(directory, 'grounded-policy.json')), false);
        assert.equal(existsSync(join(directory, 'reviewed-plan.json')), false);
        if (exhausted) assert.deepEqual(turns, ['author', 'author']);
        else if (change === 'edit after Plan' || change === 'OpenAI edited Spec after Plan')
          assert.deepEqual(turns, ['author', 'author', 'reviewer']);
        else if (
          [
            'packet changed',
            'tree moved',
            'Plan refusal',
            'no Plan stage',
            'OpenAI decline spec',
            'OpenAI pull refusal',
            'OpenAI stale decision',
            'OpenAI changed Spec',
          ].includes(change)
        )
          assert.deepEqual(turns, ['author']);
        else assert.deepEqual(turns, []);
      }
      if (recovery) {
        assert.deepEqual(reviewed, ['intent', 'spec', 'intent', 'spec']);
        assert.deepEqual(commits.slice(2), commits.slice(0, 2));
        assert.equal(read('.host.json'), before);
        assert.equal(read('spec-started').trim().split('\n').length, 1);
        assert.equal(read('submitted.ndjson').trim().split('\n').length, 1);
      }
      if (!openai) assert.equal(displayed.split('Type accept').length, change === 'no Define stage' ? 1 : 2);
    });
  },
);

Then<PlanningWorld>(
  'a grounded workstation refuses provider substitutions before the operator decision',
  async function () {
    await withHostedStartupFixture(this, async (p, directory, _run, model) => {
      const config = p.config;
      const route = { provider: 'openai', model: ASTRA } as const;
      const review = { ...route, model: SOL };
      const role = { ...config.drafter, route };
      const other = {
        ...config.reviewer,
        route: { provider: 'anthropic' as const, model: 'claude-sonnet-5-5' },
      };
      const request = {
        ...config,
        drafter: role,
        reviewer: { ...role, route: review },
        panel_reviewer: role,
        intent_source: { path: join(p.root, 'intent.md'), source_sha256: sha('fixture') },
        policy_source: {
          path: join(p.root, 'target.json'),
          worktree: p.root,
          proof: { target_sha256: sha('target'), skills: 'none' as const },
        },
        prd_context: 'feature' as const,
      };
      const session = { effort: 'medium', limitSeconds: 600 };
      const build = { ...route, ...session };
      const reviewer = { ...review, ...session, name: 'acceptance' };
      const step = { build, reviews: [reviewer] };
      const policy = { step, scout_questions: {} };
      const claude = { ...session, model: 'claude-sonnet-5-5' };
      const freshInputs = {
        ...claude,
        enabled: true,
        count: 2,
        runner: { command: ['npx', 'cucumber-js'], limitSeconds: 60 },
        runnerFiles: ['cucumber.mjs'],
      };
      const ground = (input: unknown) => ({
        policy: input,
        check: () => assert.fail('invalid policy reached the observation'),
        observe: async () => assert.fail('invalid policy reached Codebase'),
      });
      const start = (input: unknown, cfg: Parameters<typeof planning.runGroundedPlanning>[3] = request) =>
        planning.runGroundedPlanning(
          process.execPath,
          p.root,
          'startup-check',
          cfg,
          model,
          {
            stderr: {
              write() {
                assert.fail('invalid policy prompted the operator');
              },
            },
          },
          ground(input),
        );
      const invalid = { message: 'SPEC_GROUNDING_POLICY_INVALID' };
      const terminal = { stderr: { write: () => assert.fail('unexpected prompt') } };
      const check = () => {
        throw Error('policy verified');
      };
      const verified = { ...ground(policy), check };
      await assert.rejects(
        planning.withPendingPlanReview('_invalid', async () => assert.fail('invalid session reached review')),
        { message: 'SPEC_SESSION_INVALID' },
      );
      await assert.rejects(
        planning.runGroundedPlanning(
          process.execPath,
          p.root,
          '../other',
          request,
          model,
          terminal,
          verified,
        ),
        { message: 'SPEC_SESSION_INVALID' },
      );
      await assert.rejects(
        planning.runGroundedPlanning(
          process.execPath,
          p.root,
          'startup-check',
          request,
          model,
          terminal,
          verified,
        ),
        { message: 'policy verified' },
      );
      const claudeRequest = { ...request, drafter: other, reviewer: other, panel_reviewer: other };
      const claudePolicy = {
        ...policy,
        step: { build: claude, reviews: [{ ...claude, name: 'acceptance' }], freshInputs },
      };
      await assert.rejects(
        planning.runGroundedPlanning(
          process.execPath,
          p.root,
          'startup-check',
          claudeRequest,
          model,
          terminal,
          {
            ...verified,
            policy: claudePolicy,
          },
        ),
        { message: 'policy verified' },
      );
      for (const bad of [
        null,
        { ...policy, step: {} },
        { ...policy, grounding: {} },
        { ...policy, step: { ...step, build: claude } },
        { ...policy, step: { ...step, reviews: [reviewer, { ...claude, name: 'other' }] } },
        { ...policy, step: { ...step, scouts: [{ ...claude, name: 'reader' }] } },
        { ...policy, step: { ...step, freshInputs } },
      ])
        await assert.rejects(start(bad), invalid);
      for (const change of [{ reviewer: other }, { panel_reviewer: other }])
        await assert.rejects(start(policy, { ...request, ...change }), invalid);
      const incomplete = { message: 'SPEC_DEFINE_INPUT_REQUIRED' };
      for (const key of ['intent_source', 'policy_source', 'prd_context'] as const) {
        const missing: Parameters<typeof planning.runGroundedPlanning>[3] = { ...request };
        delete missing[key];
        await assert.rejects(start(policy, missing), incomplete);
      }
      assert.equal(existsSync(directory), false);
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

Then(
  'a retained Plan rejects a fresh run, a Define reader and an unexpected action without another turn',
  async () => {
    const { host, config, source, turns, projection } = exchange('lost');
    const mismatch = { message: 'SPEC_RUN_JOURNAL_MISMATCH' };
    const unexpected = { message: 'SPEC_UNEXPECTED_PLAN_ACTION' };
    const committed = {
      ...host,
      readCommittedPlan: () => projection,
      call: async () => assert.fail('an archived Plan contacted the producer'),
    };
    const fresh = exchange('');
    await assert.rejects(
      driveHostedPlan({ ...fresh.host, readCommittedPlan: () => projection }, fresh.config, fresh.source),
      mismatch,
    );
    assert.deepEqual(fresh.turns, []);
    await assert.rejects(driveHostedPlan(host, config, source), { message: 'lost projection' });
    const saved = host.load()!;
    await assert.rejects(
      driveHostedPlan({ ...host, readCommittedDefine: () => source }, config, source, true),
      mismatch,
    );
    const replay = () => driveHostedPlan(committed, config, source, true);
    const extra = structuredClone(saved);
    extra.history.unshift({ ...extra.history.at(-1)!, phase: 'acknowledged' });
    host.save(extra);
    await assert.rejects(replay(), unexpected);
    const replaced = structuredClone(saved);
    const action = replaced.history.at(-2)!.action;
    assert.equal(action.kind, 'spawn_subagents');
    const result = replaced.history.at(-2)!.result!;
    assert.equal(result.kind, 'subagent_batch_result');
    action.batch_id = 'section_generate';
    result.batch_id = action.batch_id;
    host.save(replaced);
    await assert.rejects(replay(), unexpected);
    host.save(saved);
    assert.equal((await replay()).status, 'plan_reviewed');
    assert.deepEqual(turns, ['author', 'reviewer']);
  },
);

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
