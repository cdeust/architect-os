import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Then } from '@cucumber/cucumber';
import { driveHostedDefine, driveSpec } from '../../src/application/drive-spec.js';
import { fixture, passedProducer } from './spec-host-recovery.js';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const other = sha('other');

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
  const handoff = change === 'other handoff run' ? define.replace(run_id, 'run_new_id') : define;
  const proof = {
    target_sha256: other,
    commit: 'a'.repeat(40),
    skills: [{ name: 'demo', sha256: sha('rule') }],
  };
  const snapshot = { ...proof, skills: [{ name: 'demo', text: 'rule' }] };
  if (change === 'clear') {
    config.policy_source = { path: '/private/target.json', worktree: '/private/worktree', proof };
    host.readPolicy = () => ({ proof, snapshot });
  }
  const review = {
    run_id: change === 'other run' ? 'run_new_id' : run_id,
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
  await assert.rejects(driveSpec(host, config, true), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
  await assert.rejects(driveHostedDefine(host, config), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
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
    run_id,
    action: { kind: 'done', summary: '', outcome: { status: 'needs_attention', reasons: ['scope'] } },
  });
  assert.equal(calls(), 4);
  assert.deepEqual([...files], [['10-verification-report.md', 'Scope finding']]);
});

Then('a failed hosted Define stops before reading any document', async () => {
  const { host, config, run_id, files, calls } = exchange('failed');
  assert.deepEqual(await driveHostedDefine(host, config), {
    status: 'failed',
    run_id,
    action: { kind: 'failed', step: 'verify', reason: 'failed check' },
  });
  assert.equal(calls(), 2);
  assert.equal(files.size, 0);
});
Then('hosted Define refuses a different producer before recovering the original review', async () => {
  const { host, config, define, review, run_id, calls } = exchange('clear');
  const call = host.call;
  host.call = async (tool, args) => {
    if (args['format'] === 'define_review_v1') throw Error('reply lost');
    return call(tool, args);
  };
  await assert.rejects(driveHostedDefine(host, config), { message: 'reply lost' });
  assert.equal(calls(), 3);
  host.call = call;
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
