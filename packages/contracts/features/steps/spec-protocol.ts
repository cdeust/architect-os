import assert from 'node:assert/strict';
import { Then } from '@cucumber/cucumber';
import {
  specActionPage,
  specHostAction,
  specHostAnswer,
  specHostJournal,
  specHostResult,
  specPlanningConfig,
} from '../../src/spec-pipeline.js';

const run_id = 'run_def1_2026';
const digest = '0123456789abcdef'.repeat(4);
const route = { provider: 'openai', model: 'draft-v2.1:latest' };
const answer = { run_id, action_sha256: digest, selected: ['one'], freeform: 'detail' };
const action = { kind: 'write_file', path: 'part.md', content: 'é' };

function invocation(invocation_id: string, effort: string) {
  return {
    invocation_id,
    subagent_type: 'planner',
    description: 'Review inputs',
    prompt: 'Inspect scope.',
    model: route.model,
    model_route: route,
    isolation: 'none',
    effort,
  };
}

Then(
  'a Spec action page preserves two {string} invocations for {string}',
  function (effort: string, purpose: string) {
    const invocations = ['first', 'second'].map((id) => invocation(id, effort));
    const page = {
      run_id,
      action: { kind: 'spawn_subagents', purpose, batch_id: 'drafts', invocations },
      __page: { offset: 0, count: 2, total: 3, next_offset: 2 },
    };
    assert.deepEqual(specActionPage.parse(page), page);
    assert.equal(
      specActionPage.safeParse({ ...page, action: { ...page.action, invocations: [] } }).success,
      false,
    );
  },
);

Then('a Spec clarification defaults to single selection', function () {
  const question = {
    kind: 'ask_user',
    question_id: 'scope',
    header: 'Scope',
    description: 'Why?',
    options: null,
  };
  assert.deepEqual(specHostAction.parse(question), { ...question, multi_select: false });
});

Then('the Spec host action round-trips the wire document', function (document: string) {
  const input: unknown = JSON.parse(document);
  assert.deepEqual(specHostAction.parse(input), input);
});

Then('a Spec refusal preserves public claim references and rejects private or ambiguous diagnostics', () => {
  const page = {
    run_id,
    __page: { offset: 0, count: 1, total: 1, next_offset: null },
  };
  const outcome = { status: 'needs_attention', reasons: ['private'] };
  const done = { kind: 'done', summary: 'private', outcome };
  const claim = {
    claim_type: 'acceptance_criteria_completeness',
    claim_id: 'AC-1',
    ordinal: 1,
    verdict: 'FAIL',
  };
  const blocked_claims = [
    claim,
    { claim_type: 'fr_traceability', claim_id: 'FR-123456789', ordinal: 2, verdict: 'INCONCLUSIVE' },
    { claim_type: 'performance', claim_id: 'NFR-02', ordinal: 3, verdict: 'NEEDS-RUNTIME' },
    { claim_type: 'test_coverage', claim_id: null, ordinal: 4, verdict: 'SPEC-COMPLETE' },
    { claim_type: 'architecture', claim_id: null, ordinal: 5, verdict: 'PASS' },
    { claim_type: 'correctness', claim_id: null, ordinal: 6, verdict: 'FAIL' },
    { claim_type: 'security', claim_id: null, ordinal: 7, verdict: 'FAIL' },
    { claim_type: 'data_model', claim_id: null, ordinal: 8, verdict: 'FAIL' },
    { claim_type: 'story_point_arithmetic', claim_id: null, ordinal: 9, verdict: 'FAIL' },
    { claim_type: 'risk', claim_id: null, ordinal: 10, verdict: 'FAIL' },
    { claim_type: 'cross_file_consistency', claim_id: null, ordinal: 11, verdict: 'FAIL' },
  ];
  const action = { ...done, define_refusal_v1: { blocked_claims } };
  assert.deepEqual(specActionPage.parse({ ...page, action }), { ...page, action });
  assert.equal(
    specHostAction.safeParse({ ...action, outcome: { status: 'passed', reasons: [] } }).success,
    false,
  );
  for (const change of [
    { claim_type: 'private' },
    { verdict: 'private' },
    { rationale: 'private' },
    { ordinal: 0 },
    { ordinal: 1.5 },
    ...['!AC-1', 'AC-1!', 'AC-1\n', 'AC-', 'AC-1234567890', 'AC-a', 'TEST-private'].map((claim_id) => ({
      claim_id,
    })),
  ]) {
    const define_refusal_v1 = { blocked_claims: [claim, { ...claim, ...change }] };
    assert.equal(specHostAction.safeParse({ ...done, define_refusal_v1 }).success, false);
  }
  for (const define_refusal_v1 of [{ blocked_claims: [] }, { blocked_claims, text: 'private' }])
    assert.equal(specHostAction.safeParse({ ...done, define_refusal_v1 }).success, false);
});

Then('the Spec host result round-trips the wire document', function (document: string) {
  const input: unknown = JSON.parse(document);
  assert.deepEqual(specHostResult.parse(input), input);
});

Then('a Spec action page rejects {string} set to {word}', function (field: string, value: string) {
  const pagination = { offset: 0, count: 1, total: 1, next_offset: null };
  const page = { run_id, action, __page: { ...pagination, [field]: JSON.parse(value) } };
  assert.equal(specActionPage.safeParse(page).success, false);
});

Then('the Spec host answer round-trips its run, digest, selections and freeform', function () {
  assert.deepEqual(specHostAnswer.parse(answer), answer);
});

Then('the Spec host answer rejects {string}', function (change: string) {
  const invalid: Record<string, object> = {
    'prefixed run': { run_id: '!' + run_id },
    'suffixed run': { run_id: run_id + '!' },
    'prefixed digest': { action_sha256: '!' + digest },
    'suffixed digest': { action_sha256: digest + '!' },
    'unrecognized field': { unauthorized: true },
  };
  assert.ok(Object.hasOwn(invalid, change));
  assert.equal(specHostAnswer.safeParse({ ...answer, ...invalid[change] }).success, false);
});

function journal(phase: string, model = route.model, session = 'session-1') {
  const first = invocation('first', 'medium');
  const batch = { kind: 'spawn_subagents', purpose: 'draft', batch_id: 'drafts', invocations: [first] };
  const receipt = {
    invocation_id: first.invocation_id,
    raw_text: ' Plan. ',
    model_receipt: { ...route, model, session_id: session },
  };
  const result = { kind: 'subagent_batch_result', batch_id: batch.batch_id, responses: [receipt] };
  return {
    version: 1,
    config_sha256: digest,
    run_id,
    ...(phase === 'acknowledged'
      ? { terminal: { define_sha256: 'a'.repeat(64), reviewed_plan_sha256: 'b'.repeat(64) } }
      : {}),
    history: [
      {
        action: batch,
        phase,
        reservations: phase === 'pending' ? [] : ['["openai","drafter"]'],
        receipts: phase === 'pending' ? [] : [receipt],
        ...(phase === 'submitting' || phase === 'acknowledged' ? { result } : {}),
      },
    ],
  };
}

Then('the saved Spec journal preserves phase {string} and its full record', function (phase: string) {
  const saved = journal(phase);
  assert.deepEqual(specHostJournal.parse(saved), saved);
});

Then(
  /^a saved Spec journal where "(\d+)" turns wait is (kept as it is|refused)$/,
  function (count: string, outcome: string) {
    const saved = journal('dispatching');
    const waiting = Array.from({ length: Number(count) }, (_, index) => `turn-${index}`);
    Object.assign(saved.history[0]!, { waiting });
    const read = specHostJournal.safeParse(saved);
    assert.equal(read.success, outcome !== 'refused');
    if (read.success) assert.deepEqual(read.data, saved);
  },
);

Then('a Spec journal receipt rejects model {string}', function (model: string) {
  assert.equal(specHostJournal.safeParse(journal('dispatching', model)).success, false);
});

const sessions: Record<string, string> = {
  'an empty session': '',
  'a space in the session': 'session 1',
  'a session of 129 characters': 'a'.repeat(129),
  'a delete character': 'session\x7f',
  'a non-ASCII session': 'sessión',
  'a line feed after the session': 'session\n',
  'an exclamation mark': '!',
  'a tilde': '~',
  'a session of 128 characters': 'a'.repeat(128),
  'a UUID': '0b7c2f3e-6f3d-4a39-9d55-0d9c4f6d1e2a',
};

Then('a Spec receipt with {string} is {string}', function (name: string, outcome: string) {
  assert.ok(Object.hasOwn(sessions, name));
  const saved = journal('submitting', route.model, sessions[name]);
  const result = saved.history[0]!.result!;
  const accepted = outcome === 'accepted';
  assert.equal(specHostJournal.safeParse(saved).success, accepted);
  assert.equal(specHostResult.safeParse(result).success, accepted);
});

Then('a Spec receipt with an unrecognized field is rejected', function () {
  const saved = journal('submitting');
  const result = saved.history[0]!.result!;
  Object.assign(result.responses[0]!.model_receipt, { account: 'drafter' });
  assert.equal(specHostResult.safeParse(result).success, false);
  assert.equal(specHostJournal.safeParse(saved).success, false);
});

const config = {
  bundle_sha256: digest,
  feature_description: '  Plan delivery.  ',
  plan_step: 'draft-2',
  session_limit_seconds: 600,
  verdict_cap: 30,
  drafter: { route, account: 'drafter', billing: 'subscription', quota: 2 },
  reviewer: {
    route: { provider: 'google', model: 'gemini-2' },
    account: 'reviewer',
    billing: 'subscription',
    quota: 1,
  },
};

Then(
  'a Spec request whose accounts are billed {string} is {string}',
  function (billing: string, outcome: string) {
    const request = {
      ...config,
      drafter: { ...config.drafter, billing },
      reviewer: { ...config.reviewer, billing },
    };
    assert.equal(specPlanningConfig.safeParse(request).success, outcome === 'accepted');
  },
);

Then('a Spec request whose drafter names no billing is rejected', function () {
  const { billing: _billing, ...drafter } = config.drafter;
  assert.equal(specPlanningConfig.safeParse({ ...config, drafter }).success, false);
});

Then(
  'a Spec request preserves {string} and {string} and trims its description',
  function (prd_context: string, request_size: string) {
    const request = { ...config, prd_context, request_size };
    assert.deepEqual(specPlanningConfig.parse(request), {
      ...request,
      feature_description: 'Plan delivery.',
    });
  },
);

Then(
  'a Spec request takes a session limit of {int} seconds as {string}',
  function (limit: number, outcome: string) {
    const parsed = specPlanningConfig.safeParse({ ...config, session_limit_seconds: limit });
    assert.equal(parsed.success, outcome === 'accepted');
  },
);

Then('a Spec request without a session limit is rejected', function () {
  const { session_limit_seconds: _limit, ...request } = config;
  assert.equal(specPlanningConfig.safeParse(request).success, false);
  assert.equal(specPlanningConfig.safeParse({ ...config, session_limit_seconds: 1.5 }).success, false);
});

Then('a Spec request takes a verdict cap of {float} as {string}', function (cap: number, outcome: string) {
  assert.equal(specPlanningConfig.safeParse({ ...config, verdict_cap: cap }).success, outcome === 'accepted');
});

Then('a Spec request without a verdict cap or a quota is accepted, and names neither', function () {
  const { verdict_cap: _cap, ...request } = config;
  const { quota: _quota, ...unlimited } = config.drafter;
  const parsed = specPlanningConfig.parse({ ...request, drafter: unlimited });
  assert.equal('verdict_cap' in parsed, false);
  assert.equal('quota' in parsed.drafter, false);
});

Then('a Spec request takes a quota of {float} as {string}', function (quota: number, outcome: string) {
  const request = { ...config, drafter: { ...config.drafter, quota } };
  assert.equal(specPlanningConfig.safeParse(request).success, outcome === 'accepted');
});

Then('a Spec request refuses a verdict cap or a quota that is not a number', function () {
  assert.equal(specPlanningConfig.safeParse({ ...config, verdict_cap: '30' }).success, false);
  const drafter = { ...config.drafter, quota: '30' };
  assert.equal(specPlanningConfig.safeParse({ ...config, drafter }).success, false);
});

Then('a Spec request rejects field {string} with value {string}', function (field: string, value: string) {
  assert.equal(specPlanningConfig.safeParse({ ...config, [field]: value }).success, false);
});

Then(
  'the Spec wire result and persisted receipts both reject the {string} native outcome',
  function (change: string) {
    const shapes: Record<string, object> = {
      'missing outcome': {},
      'missing route': { raw_text: 'ok' },
      'missing session': { raw_text: 'ok', model_receipt: route },
      'missing text': { model_receipt: route },
      'blank text': { raw_text: '  ', model_receipt: route },
      'blank error': { error: ' ' },
      'success and error': { raw_text: 'ok', model_receipt: route, error: 'refused' },
      'error with route': { model_receipt: route, error: 'refused' },
      'error with text': { raw_text: 'ok', error: 'refused' },
      'empty identity': { invocation_id: '', error: 'refused' },
    };
    assert.ok(Object.hasOwn(shapes, change));
    const receipt = { invocation_id: 'first', ...shapes[change] };
    const result = { kind: 'subagent_batch_result', batch_id: 'drafts', responses: [receipt] };
    assert.equal(specHostResult.safeParse(result).success, false);
    const saved = journal('dispatching');
    const entry = saved.history[0]!;
    assert.equal(
      specHostJournal.safeParse({ ...saved, history: [{ ...entry, receipts: [receipt] }] }).success,
      false,
    );
    assert.equal(specHostJournal.safeParse({ ...saved, history: [{ ...entry, result }] }).success, false);
  },
);
