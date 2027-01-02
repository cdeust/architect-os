import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Then } from '@cucumber/cucumber';
import { defineGrounding, specHostJournal, specPlanningConfig } from '@architect-os/contracts';
import { driveHostedDefine, driveSpec } from '../../src/application/drive-spec.js';
import { fixture, noBatch, passedProducer } from './spec-host-recovery.js';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const other = sha('other');

Then('only complete repository-relative Define observations are accepted, however many', () => {
  const symbol = { qualified_name: 'billing.ts::total', file_path: 'src/😀.ts', match_mode: 'verbatim' };
  const source = {
    commit: 'a'.repeat(40),
    tree: 'b'.repeat(40),
    producer: { version: '0.15.0', binary_sha256: other },
    graph_stats: { nodes: 1, edges: 0, communities: 0, processes: 0 },
    matched_symbols: [symbol],
  };
  const accepts = (delta: object) => defineGrounding.safeParse({ ...source, ...delta }).success;
  assert.ok(accepts({ commit: other, tree: other, matched_symbols: [] }));
  for (const commit of ['Z' + 'a'.repeat(63), 'a'.repeat(63) + 'Z'])
    assert.ok(!accepts({ commit, tree: other }));
  assert.ok(accepts({ matched_symbols: [{ ...symbol, file_path: 'src/part:two' }] }));
  for (const commit of ['a'.repeat(39), 'A'.repeat(40), 'a'.repeat(41), other, 'a'.repeat(65)])
    assert.ok(!accepts({ commit }));
  for (const file_path of [
    '',
    '.',
    '..',
    'src/./x',
    'src/../x',
    'src//x',
    '/file',
    'C:file',
    'z:/file',
    'C:\\file',
    'src\\file',
    '.Git/file',
    'src/.GIT/x',
    'src/\nfile',
    'src/\u200bfile',
    'src/\ud800file',
  ]) {
    assert.ok(!accepts({ matched_symbols: [{ ...symbol, file_path }] }), file_path);
    assert.ok(!accepts({ matched_paths: [file_path] }), file_path);
  }
  // A directory may end with one slash; a declaration is never in a directory.
  assert.ok(accepts({ matched_paths: ['src/😀.ts', 'docs/journal/', 'src'] }));
  assert.ok(!accepts({ matched_symbols: [{ ...symbol, file_path: 'src/' }] }));
  for (const path of ['/', 'src//', '../']) assert.ok(!accepts({ matched_paths: [path] }), path);
  assert.ok(!accepts({ matched_paths: ['src', 'src'] }));
  // A packet written before the paths keeps its bytes, and the paths come last in a new one.
  assert.equal(JSON.stringify(defineGrounding.parse(source)), JSON.stringify(source));
  assert.equal(
    JSON.stringify(defineGrounding.parse({ matched_paths: ['src'], ...source })),
    JSON.stringify({ ...source, matched_paths: ['src'] }),
  );
  assert.ok(!accepts({ matched_symbols: [symbol, symbol] }));
  assert.ok(!accepts({ matched_symbols: [{ ...symbol, match_mode: 'lexical' }] }));
  for (const binary_sha256 of ['a'.repeat(63), 'F'.repeat(64), 'a'.repeat(65)])
    assert.ok(!accepts({ producer: { ...source.producer, binary_sha256 } }));
  const matches = Array.from({ length: 1000 }, (_, i) => ({
    ...symbol,
    qualified_name: 'n'.repeat(400) + i,
    file_path: 'a'.repeat(400),
  }));
  assert.ok(accepts({ matched_symbols: matches, matched_paths: matches.map((_, i) => 'a'.repeat(400) + i) }));
});

function exchange(change: string) {
  const { config, host, files } = fixture();
  const { define, receipt } = passedProducer(config, change);
  const { run_id } = receipt.reviewed_plan;
  const accepted = { source_sha256: sha('# Intent'), feature_sha256: sha(config.feature_description) };
  if (change !== 'no source')
    config.intent_source = { path: '/private/intent.md', source_sha256: accepted.source_sha256 };
  if (change === 'same model') config.reviewer.route = config.drafter.route;
  if (change !== 'no context') config.prd_context = 'feature';
  if (change !== 'no verifier') host.verifyIntent = async () => accepted;
  const handoff = ['other handoff run', 'other reviewed pair'].includes(change)
    ? define.replace(run_id, 'run_new_id')
    : define;
  const proof = {
    target_sha256: other,
    commit: 'a'.repeat(40),
    skills: [{ name: 'demo', sha256: sha('rule') }],
  };
  const snapshot = { ...proof, skills: [{ name: 'demo', text: 'rule' }] };
  const observations = {
    commit: proof.commit,
    tree: 'b'.repeat(40),
    producer: { version: '0.15.0', binary_sha256: other },
    graph_stats: { nodes: 2, edges: 1, communities: 1, processes: 0 },
    matched_symbols: [
      { qualified_name: 'billing.ts::total', file_path: 'billing.ts', match_mode: 'exact_name' as const },
    ],
  };
  const grounded = ['clear', 'no grounding ack', 'other grounding'].includes(change);
  if (grounded)
    host.readGrounding = async (feature) => {
      assert.equal(feature, config.feature_description);
      return observations;
    };
  const binding = { define_grounding_sha256: sha(JSON.stringify(observations)) };
  if (change === 'clear') {
    config.policy_source = { path: '/private/target.json', worktree: '/private/worktree', proof };
    host.readPolicy = () => ({ proof, snapshot });
  }
  const review = {
    run_id: ['other run', 'other reviewed pair'].includes(change) ? 'run_new_id' : run_id,
    step: change === 'other step' ? 'another' : config.plan_step,
    accepted_intent_v1: {
      source_sha256: change === 'other source' ? other : accepted.source_sha256,
      feature_sha256: change === 'other input' ? other : accepted.feature_sha256,
    },
    define_review: {
      ...receipt.define_review,
      input_sha256: sha('private review inputs'),
      define_sha256: sha(change === 'other bytes' ? handoff.trimEnd() : handoff),
    },
    ...(change === 'extra private field' && { session_id: 'private' }),
    ...(['clear', 'other policy'].includes(change) && { policy_skills: proof }),
    ...(grounded && binding),
    ...(change === 'other grounding' && { define_grounding_sha256: other }),
  };
  if (change === 'finding') review.define_review.axes.scope_creep.status = 'finding';
  const report = {
    kind: 'write_file',
    path: 'prd-output/' + run_id.slice(0, 8) + '/10-verification-report.md',
    content: 'Scope finding',
  };
  let reported = false;
  let calls = 0;
  host.call = async (tool, args) => {
    calls++;
    if (tool === 'start_pipeline') {
      assert.deepEqual(args, {
        ...(change === 'clear' && { policy_skills: snapshot }),
        planning_stage: 'define',
        ...(grounded && { define_grounding_v1: observations }),
        accepted_intent_v1: accepted,
        feature_description: config.feature_description,
        plan_step: 'audit',
        prd_context: 'feature',
        request_size: undefined,
        cortex_enabled: false,
      });
      return JSON.stringify({
        run_id,
        state_summary: {
          ...(change === 'unsolicited graph' && binding),
          ...(grounded && change !== 'no grounding ack' && binding),
          ...(change === 'clear' && { policy_skills: proof }),
          accepted_intent_v1: accepted,
          planning_stage: change === 'no stage' ? undefined : change === 'other stage' ? 'plan' : 'define',
        },
      });
    }
    if (tool === 'submit_action_result') {
      assert.deepEqual(args, {
        run_id,
        result: {
          kind: 'file_written',
          path: report.path,
          bytes: Buffer.byteLength(report.content),
          content_sha256: sha(report.content),
        },
      });
      reported = true;
      return JSON.stringify({ run_id });
    }
    assert.equal(tool, 'get_pipeline_state');
    assert.equal(args['run_id'], run_id);
    if (args['format'] === 'action') {
      const action =
        change === 'open' && !reported
          ? report
          : change === 'failed'
            ? { kind: 'failed', step: 'verify', reason: 'failed check' }
            : change === 'question'
              ? { kind: 'ask_user', question_id: 'q', header: 'Select', description: 'Choice', options: null }
              : {
                  kind: 'done',
                  summary: '',
                  outcome:
                    change === 'open'
                      ? { status: 'needs_attention', reasons: ['scope'] }
                      : { status: 'passed', reasons: [] },
                };
      return JSON.stringify({ run_id, action, __page: { offset: 0, count: 0, total: 0, next_offset: null } });
    }
    if (args['format'] === 'define_handoff_v1') return handoff.slice(0, -1);
    assert.deepEqual(args, { run_id, format: 'define_review_v1', plan_step: 'audit' });
    return JSON.stringify(review);
  };
  return { host, config, files, run_id, define, review: JSON.stringify(review) + '\n', calls: () => calls };
}

Then('an interactive startup refusal precedes any intent prompt or graph read', async () => {
  const { host, config } = exchange('clear');
  host.checkStartup = async () => {
    throw Error('SPEC_ACCEPTED_INTENT_UNAVAILABLE');
  };
  host.verifyIntent = async () => assert.fail('unexpected intent prompt');
  host.readGrounding = async () => assert.fail('unexpected graph read');
  await assert.rejects(driveSpec(host, config, false), { message: 'SPEC_ACCEPTED_INTENT_UNAVAILABLE' });
  await assert.rejects(driveSpec(host, config, true), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
});

Then('the hosted Define returns the exact two files and cannot resume as a Plan', async () => {
  const { host, config, files, run_id, define, review, calls } = exchange('clear');
  assert.deepEqual(await driveHostedDefine(host, config), {
    status: 'define_reviewed',
    run_id,
    step: 'audit',
    define,
    review,
  });
  assert.equal(files.size, 0);
  // A journal written before hosted Plan must keep its exact Define resume key.
  assert.equal(
    host.load()?.config_sha256,
    sha(JSON.stringify({ stage: 'define', config: specPlanningConfig.parse(config) })),
  );
  await assert.rejects(driveSpec(host, config, true), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
  await assert.rejects(driveHostedDefine(host, config), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
  assert.equal(calls(), 4);
});
Then('committed Define files cannot replace the last journal action or serve as a Plan', async () => {
  const { host, config, define, review, calls } = exchange('clear');
  const result = await driveHostedDefine(host, config);
  const saved = host.load()!;
  const final = saved.history.at(-1)!;
  assert.equal(final.action.kind, 'done');
  const refuse = { message: 'SPEC_RUN_JOURNAL_MISMATCH' };
  const replay = () => driveHostedDefine(host, config, true);
  for (const artifact of ['readCommittedDefine', 'readCommittedPlan'] as const) {
    const fresh = exchange('clear');
    fresh.host[artifact] = () => assert.fail('new run read a retained artifact');
    await assert.rejects(driveHostedDefine(fresh.host, fresh.config), refuse);
  }
  let reads = 0;
  host.readCommittedDefine = () => {
    reads++;
    return { define, review };
  };
  for (const history of [
    [],
    [{ ...final, phase: 'acknowledged' as const }],
    [{ ...final, action: { kind: 'failed' as const, step: 'define', reason: 'stopped' } }],
    [
      {
        ...final,
        action: { ...final.action, outcome: { status: 'needs_attention' as const, reasons: ['scope'] } },
      },
    ],
  ]) {
    host.save({ ...saved, history });
    await assert.rejects(replay(), refuse);
  }
  assert.equal(reads, 0);
  host.save(saved);
  assert.deepEqual(await replay(), result);
  assert.equal(reads, 1);
  delete host.readCommittedDefine;
  host.readCommittedPlan = () => assert.fail('Define read a committed Plan');
  await assert.rejects(replay(), refuse);
  host.save({ ...saved, history: [] });
  await assert.rejects(replay(), refuse);
  assert.equal(calls(), 4);
});

Then('the hosted Define refuses {string} with {string}', async (change: string, reason: string) => {
  const { host, config, files, calls } = exchange(change);
  await assert.rejects(
    driveHostedDefine(host, config),
    reason === 'ZodError' ? { name: reason } : { message: reason },
  );
  assert.equal(files.size, 0);
  if (['no source', 'no context', 'no verifier', 'same model'].includes(change)) assert.equal(calls(), 0);
  if (change.endsWith('stage')) assert.equal(calls(), 1);
});
Then('the hosted Define reports the finding without asking for a decision', async () => {
  const { host, config, run_id, files, calls } = exchange('open');
  assert.deepEqual(await driveHostedDefine(host, config), {
    status: 'needs_attention',
    activity: noBatch,
    run_id,
    action: { kind: 'done', summary: '', outcome: { status: 'needs_attention', reasons: ['scope'] } },
  });
  assert.equal(calls(), 4);
  assert.deepEqual([...files], [['10-verification-report.md', 'Scope finding']]);
});

Then(
  'the hosted Define preserves a blocked claim but refuses a private field before projection',
  async () => {
    const claim = { claim_type: 'fr_traceability', claim_id: 'FR-003', ordinal: 3, verdict: 'FAIL' };
    const outcome = {
      status: 'needs_attention',
      reasons: ['1 claim(s) carry a blocked verdict (FAIL): FR-003.'],
    };
    for (const blocked of [claim, { ...claim, rationale: 'private' }]) {
      const { host, config, run_id, files, calls } = exchange('open');
      const call = host.call;
      const define_refusal_v1 = { blocked_claims: [blocked] };
      const action = { kind: 'done', summary: '', outcome, define_refusal_v1 };
      host.call = async (tool, args) => {
        const reply = await call(tool, args);
        if (args['format'] !== 'action') return reply;
        const page = JSON.parse(reply);
        return page.action.kind === 'done' ? JSON.stringify({ ...page, action }) : reply;
      };
      if ('rationale' in blocked) await assert.rejects(driveHostedDefine(host, config), { name: 'ZodError' });
      else {
        const result = await driveHostedDefine(host, config);
        assert.equal(result.status, 'needs_attention');
        assert.equal(result.run_id, run_id);
        assert.deepEqual(result.action, action);
        assert.deepEqual(specHostJournal.parse(host.load()).history.at(-1)?.action, action);
      }
      assert.equal(calls(), 4);
      assert.deepEqual([...files.keys()], ['10-verification-report.md']);
    }
  },
);

Then('a failed hosted Define stops before reading any document', async () => {
  const { host, config, run_id, files, calls } = exchange('failed');
  assert.deepEqual(await driveHostedDefine(host, config), {
    status: 'failed',
    activity: noBatch,
    run_id,
    action: { kind: 'failed', step: 'verify', reason: 'failed check' },
  });
  assert.equal(calls(), 2);
  assert.equal(files.size, 0);
});
Then(
  'a hosted Define whose batches are {string} counts 2 turns refused by the host, {int} of them in its last batch',
  async (batches: string, last: number) => {
    const { host, config, run_id } = exchange('failed');
    const trials = batches.split(', then ');
    const call = host.call;
    let batch = 0;
    host.call = async (tool, args) => {
      if (tool === 'submit_action_result') {
        batch++;
        return JSON.stringify({ run_id });
      }
      const reply = await call(tool, args);
      if (args['format'] !== 'action' || batch === trials.length) return reply;
      const invocations = ['first', 'second'].map((name) => ({
        invocation_id: name + '_' + batch,
        subagent_type: 'reviewer',
        description: 'Judge',
        prompt: 'claims',
        model_route: config.reviewer.route,
        model: config.reviewer.route.model,
        isolation: 'none',
      }));
      const action = { kind: 'spawn_subagents', purpose: 'judge', batch_id: 'batch_' + batch, invocations };
      const __page = { offset: 0, count: invocations.length, total: invocations.length, next_offset: null };
      return JSON.stringify({ run_id, action, __page });
    };
    host.authorize = async () => trials[batch] === 'without a receipt';
    host.invoke = async () => {
      throw Error('no receipt');
    };
    const result = await driveHostedDefine(host, config);
    assert.equal(result.status, 'failed');
    assert.deepEqual('activity' in result && result.activity, {
      last_batch: 'judge',
      reserved: 2,
      received: 0,
      account_refused: 2,
      last_batch_refused: last,
      receipt_refused: 2,
    });
  },
);
Then('hosted Define refuses a different producer before recovering the original review', async () => {
  const { host, config, define, review, run_id, calls } = exchange('clear');
  const call = host.call;
  host.call = async (tool, args) => {
    if (args['format'] === 'define_review_v1') throw Error('reply lost');
    return call(tool, args);
  };
  await assert.rejects(driveHostedDefine(host, config), { message: 'reply lost' });
  assert.equal(calls(), 3);
  const saved = specHostJournal.parse(host.load());
  assert.equal(saved.define_grounding_sha256, JSON.parse(review).define_grounding_sha256);
  host.save(saved);
  host.call = call;
  const read = host.readGrounding!;
  host.readGrounding = async (feature) => ({ ...(await read(feature)), tree: 'e'.repeat(40) });
  await assert.rejects(driveHostedDefine(host, config, true), { message: 'SPEC_GROUNDING_JOURNAL_MISMATCH' });
  host.readGrounding = read;
  await assert.rejects(driveHostedDefine(host, { ...config, bundle_sha256: other }, true), {
    message: 'SPEC_RUN_JOURNAL_MISMATCH',
  });
  assert.equal(calls(), 3);
  assert.deepEqual(await driveHostedDefine(host, config, true), {
    status: 'define_reviewed',
    run_id,
    step: 'audit',
    define,
    review,
  });
  assert.equal(calls(), 6);
  const state = host.load()!;
  state.terminal = { define_sha256: sha(define), reviewed_plan_sha256: sha(review) };
  host.save(state);
  await assert.rejects(driveHostedDefine(host, config, true), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
  assert.equal(calls(), 6);
});
