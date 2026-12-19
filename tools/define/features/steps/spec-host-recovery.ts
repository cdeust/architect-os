import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPlanningJournal } from '../../src/infrastructure/planning-journal.js';
import { Then } from '@cucumber/cucumber';
import {
  DEFINE_ACCEPTANCE_QUESTION as DEFINE_ACCEPTANCE_QUESTION_OF_SPEC,
  specActionPage,
  specHostJournal,
  specPlanningConfig,
  type PolicyProof,
  type PolicySnapshot,
  type SpecHostJournal,
  type SpecHostResult,
} from '@architect-os/contracts';
import { actionDigest, driveSpec, type SpecHost } from '../../src/application/drive-spec.js';

const run = 'run_host_bound';
const author = { provider: 'openai', model: 'author' };
const reviewer = { provider: 'google', model: 'reviewer' };
const account = (route: typeof author) => ({
  route,
  quota: 2,
  account: route.provider,
  billing: 'subscription',
});

const failed = { kind: 'failed', step: 'audit', reason: 'end' };
const question = {
  kind: 'ask_user',
  question_id: 'q',
  header: 'Choose',
  description: 'Select',
  options: null,
  multi_select: false,
};
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const json = (value: unknown) => JSON.stringify(value) + '\n';
function page(action: unknown, offset = 0, count = 1, total = 1, next_offset: number | null = null) {
  return { run_id: run, action, __page: { offset, count, total, next_offset } };
}
export function fixture() {
  const config = specPlanningConfig.parse({
    bundle_sha256: 'a'.repeat(64),
    feature_description: 'Bind evidence',
    plan_step: 'audit',
    session_limit_seconds: 600,
    verdict_cap: 30,
    drafter: account(author),
    reviewer: account(reviewer),
  });
  let state: SpecHostJournal | undefined;
  const files = new Map<string, string>();
  // The operator at the gate of the specification: what the host showed, and the word typed (journal §333).
  const gate = { shown: [] as string[], accept: true };
  const host: SpecHost = {
    async checkStartup() {},
    verifyIntent: async () => undefined,
    ask: async () => assert.fail('unexpected question to the operator'),
    specification: specificationOf,
    async acceptSpecification(document) {
      gate.shown.push(document);
      return gate.accept;
    },
    load: () => structuredClone(state),
    save(value) {
      state = structuredClone(value);
    },
    call: async () => assert.fail('unexpected producer call'),
    authorize: async () => assert.fail('unexpected authorization'),
    invoke: async () => assert.fail('unexpected model turn'),
    readArtifact(path) {
      assert.ok(files.has(path));
      return Buffer.from(files.get(path)!);
    },
    writeArtifact(path, content) {
      assert.ok(!files.has(path));
      files.set(path, content);
    },
  };
  return { host, files, config, gate };
}

/** A stand-in layout of `spec.md`: its Define and the two models of its review, nothing else. */
export function specificationOf(define: string, review: { drafter: typeof author; reviewer: typeof author }) {
  return `spec of ${hash(define)} drafted by ${review.drafter.model}, reviewed by ${review.reviewer.model}\n`;
}

type Gate = 'open' | 'accept' | 'stop';

/** The gate's question as a producer under test words it: Spec's contract, or one change of it. */
const GATE_QUESTIONS: Record<string, object> = {
  'reordered options': { options: [{ label: 'stop' }, { label: 'accept' }] },
  'multi select': { multi_select: true },
  'third option': { options: [{ label: 'accept' }, { label: 'stop' }, { label: 'later' }] },
  'free question': { options: null },
  'reworded question': { header: 'Accept the Define?' },
};

/**
 * The action a producer under test gives at its `n`th read: the gate until it is answered (none for `no gate`), the
 * gate again after `accept` for `repeated gate`, `failed` after `stop`, `done` after `accept`.
 */
function gateAction(change: string, gate: Gate, n: number): object {
  // Spec #494: `stop` ends the run `failed` with `define_declined`, and no Plan is drafted.
  if (gate === 'stop') return { kind: 'failed', step: 'implementation_gate', reason: 'define_declined' };
  const again = change === 'repeated gate' && n === 2;
  if ((gate === 'open' && change !== 'no gate') || again)
    return { ...DEFINE_ACCEPTANCE_QUESTION, ...GATE_QUESTIONS[change] };
  return { kind: 'done', summary: 'complete', outcome: { status: 'passed', reasons: [] } };
}

/** The question Spec stops on after its review of the Define: #494's bytes, which the contract keeps (journal §333). */
export const DEFINE_ACCEPTANCE_QUESTION = DEFINE_ACCEPTANCE_QUESTION_OF_SPEC;
// Script only the producer. The delivery fixture supplies its own stdio handoff and committed target;
// recovery scenarios use the small audit request. Both go through the same terminal exchange.
export function passedProducer(
  config: { feature_description: string },
  change: string,
  target?: {
    run_id: string;
    define: string;
    proposal: { step: string; objective: string; verification: string; acceptance_ids: string[] };
    proof: PolicyProof;
    snapshot: PolicySnapshot;
  },
) {
  const run_id = target?.run_id ?? run;
  const define =
    target?.define ??
    json({
      handoff: {
        version: 1,
        run_id,
        requirements: [{ id: 'FR-1', text: 'Bind.' }],
        acceptance: [{ id: 'AC-1', text: 'Verify.', requirement_ids: ['FR-1'] }],
      },
    });
  const proposal = target?.proposal ?? {
    step: 'audit',
    objective: 'Bind.',
    verification: 'Verify.',
    acceptance_ids: ['AC-1'],
  };
  const binding = {
    version: 1,
    run_id,
    define_sha256: hash(define),
    proposal_sha256: hash(json(proposal)),
    ...(target && { policy_skills: target.proof }),
  };
  const digest = hash(json(binding));
  const axis = { status: 'clear', citations: [] };
  const actor = (route: typeof author, slot: string) =>
    change === slot ? { ...route, model: 'different' } : route;
  const receipt = {
    reviewed_plan: {
      ...binding,
      plan_sha256: digest,
      proposal,
      drafter: actor(author, 'Plan author'),
      reviewer: actor(reviewer, 'Plan review'),
      verdict: { plan_sha256: digest, status: 'clear', findings: [] },
    },
    define_review: {
      version: 1,
      define_sha256: binding.define_sha256,
      input_sha256: hash(define),
      drafter: actor(author, 'Define author'),
      reviewer: actor(reviewer, 'Define review'),
      axes: { scope_creep: axis, missing_edge_case: axis },
    },
  };
  // A run whose acceptance was written in Spec's state on disk by hand: Spec serves its Plan without any pause.
  let gate: Gate = change === 'accepted on the disk of Spec' ? 'accept' : 'open';
  let reads = 0;
  // Whether the last action Spec gave is its pause: #494 serves the Define then, and after an `accept` only.
  let paused = false;
  // What the MCP adapter of the host (prd-gen.ts) throws for an error result, such as #494's `define_not_accepted`.
  const notAccepted = () => {
    throw Error('SPEC_TOOL_REFUSED: get_pipeline_state');
  };
  const call = async (tool: string, args: Record<string, unknown>) => {
    if (tool === 'start_pipeline') {
      assert.deepEqual(args, {
        feature_description: config.feature_description,
        plan_step: proposal.step,
        prd_context: undefined,
        request_size: undefined,
        cortex_enabled: false,
        ...(target && { policy_skills: target.snapshot }),
      });
      return json({ run_id, ...(target && { state_summary: { policy_skills: target.proof } }) });
    }
    if (tool === 'submit_action_result') {
      // The host's answer at the gate: `accept`, as Spec's contract names it, or `stop`, which ends the run.
      const word = change === 'stopped at the gate' ? 'stop' : 'accept';
      assert.deepEqual(args, {
        run_id,
        result: { kind: 'user_answer', question_id: 'define_acceptance', selected: [word], freeform: '' },
      });
      gate = word;
      return json({ run_id });
    }
    assert.equal(tool, 'get_pipeline_state');
    if (args['format'] === 'action') {
      assert.deepEqual(args, { run_id, format: 'action', invocation_offset: 0 });
      const action = gateAction(change, gate, ++reads) as { kind: string };
      paused = action.kind === 'ask_user';
      return json({ ...page(action), run_id });
    }
    if (args['format'] === 'define_handoff_v1') {
      assert.deepEqual(args, { run_id, format: 'define_handoff_v1' });
      assert.ok(define.endsWith('\n'));
      if (!paused && gate !== 'accept') notAccepted();
      // A producer that gives `done` another Define than the one it showed at the gate.
      if (gate === 'accept' && change === 'Define changed after the gate') return define.slice(0, -2) + ' }';
      return define.slice(0, -1);
    }
    assert.deepEqual(args, { run_id, format: 'reviewed_plan_v1', plan_step: proposal.step });
    // Spec #494 serves no Plan format while the pause waits for `accept`: the error result of the MCP tool.
    if (gate !== 'accept') notAccepted();
    return JSON.stringify(receipt);
  };
  return { call, define, receipt, binding };
}

Then('the Spec host verifies the {string} terminal projection', async function (change: string) {
  const { host, files, config, gate } = fixture();
  const { call, define, receipt } = passedProducer(config, change);
  host.call = call;
  if (['Define author', 'Define review', 'Plan author', 'Plan review'].includes(change)) {
    await assert.rejects(driveSpec(host, config, false), /SPEC_PROJECTION_ROUTE_MISMATCH/);
    assert.equal(files.size, 0);
    return;
  }
  const outcome = { status: 'reviewed', run_id: run, step: 'audit' };
  assert.deepEqual(await driveSpec(host, config, false), outcome);
  // The operator saw `spec.md` of this Define, laid out with the routes of the request, before the Plan was drafted.
  assert.deepEqual(gate.shown, [specificationOf(define, { drafter: author, reviewer })]);
  assert.deepEqual(host.load()?.define_acceptance, {
    answer: 'accept',
    define_sha256: hash(define),
    spec_sha256: hash(gate.shown[0]!),
  });
  assert.equal(files.get('define.json'), define);
  const written = files.get('reviewed-plan.json')!;
  assert.deepEqual(JSON.parse(written), receipt);
  assert.equal(written, json(receipt));
  assert.deepEqual(host.load()?.terminal, {
    define_sha256: hash(define),
    reviewed_plan_sha256: hash(written),
  });
  host.call = async () => assert.fail('terminal replay contacted producer');
  if (change === 'reviewed') assert.deepEqual(await driveSpec(host, config, true), outcome);
  else {
    files.set(change === 'changed Define' ? 'define.json' : 'reviewed-plan.json', 'changed');
    await assert.rejects(driveSpec(host, config, true), /SPEC_TERMINAL_ARTIFACT_CHANGED/);
  }
});

Then('the Spec host handles the {string} transaction', async function (change: string) {
  const { host, config } = fixture();
  const expected = { kind: 'user_answer', question_id: 'q', selected: ['choice'], freeform: 'notes' };
  const state: SpecHostJournal = {
    version: 1,
    run_id: run,
    config_sha256: actionDigest(config),
    history: [],
  };
  if (change === 'interrupted start') delete state.run_id;
  if (change === 'changed config') state.config_sha256 = 'b'.repeat(64);
  if (change === 'changed action' || change === 'uncertain submission' || change === 'acknowledged submit') {
    state.history.push({
      action: {
        kind: 'ask_user',
        question_id: 'q',
        header: 'Choose',
        description: 'Select',
        options: null,
        multi_select: false,
      },
      phase: change === 'changed action' ? 'pending' : 'submitting',
      reservations: [],
      receipts: [],
    });
  }
  if (change !== 'resume without state') host.save(state);
  let submitted = 0;
  host.call = async (tool, args) => {
    if (tool === 'submit_action_result') {
      assert.deepEqual(args, { run_id: run, result: expected });
      ++submitted;
      return json({ run_id: change === 'foreign submit run' ? 'run_other_id' : run });
    }
    assert.equal(tool, 'get_pipeline_state');
    assert.equal(args['format'], 'action');
    return json(
      page(submitted || change === 'changed action' || change === 'acknowledged submit' ? failed : question),
    );
  };
  // The operator's answer, typed at the terminal; none without one, and the question stays pending for a resume.
  const asked: unknown[] = [];
  host.ask = async (action) => {
    asked.push(action);
    if (change === 'question without a terminal') throw Error('SPEC_ANSWER_TERMINAL_REQUIRED');
    return { selected: ['choice'], freeform: 'notes' };
  };
  const drive = driveSpec(host, config, change !== 'new with state');
  const errors: Record<string, string> = {
    'resume without state': 'SPEC_RUN_JOURNAL_MISMATCH',
    'new with state': 'SPEC_RUN_JOURNAL_MISMATCH',
    'changed config': 'SPEC_RUN_JOURNAL_MISMATCH',
    'interrupted start': 'SPEC_START_OUTCOME_UNKNOWN',
    'changed action': 'SPEC_PENDING_ACTION_CHANGED',
    'uncertain submission': 'SPEC_SUBMISSION_OUTCOME_UNKNOWN',
    'question without a terminal': 'SPEC_ANSWER_TERMINAL_REQUIRED',
    'foreign submit run': 'SPEC_ACTION_RUN_MISMATCH',
  };
  if (errors[change]) await assert.rejects(drive, new RegExp(errors[change]));
  else {
    assert.deepEqual(await drive, { status: 'failed', run_id: run, action: failed });
    assert.equal(host.load()?.history[0]?.phase, 'acknowledged');
  }
  assert.equal(submitted, ['bound answer', 'foreign submit run'].includes(change) ? 1 : 0);
  const askedOnce = ['bound answer', 'foreign submit run', 'question without a terminal'].includes(change);
  assert.deepEqual(asked, askedOnce ? [question] : []);
  if (change === 'question without a terminal') {
    const [entry] = host.load()!.history;
    assert.equal(entry?.phase, 'pending');
    assert.equal(entry?.result, undefined);
  }
});

function batch(id: string) {
  return {
    kind: 'spawn_subagents',
    purpose: 'draft',
    batch_id: 'batch',
    invocations: [
      {
        invocation_id: id,
        subagent_type: 'writer',
        description: 'Draft',
        prompt: 'Write',
        model: author.model,
        model_route: author,
        isolation: 'none',
      },
    ],
  };
}
Then('the Spec host refuses the {string} page', async function (change: string) {
  const { host, config } = fixture();
  let reads = 0;
  host.call = async (tool, args) => {
    if (tool === 'start_pipeline') return json({ run_id: run });
    assert.equal(tool, 'get_pipeline_state');
    assert.ok(++reads <= 2);
    const later = reads === 2;
    const offset = later ? 1 : 0;
    assert.equal(args['invocation_offset'], offset);
    const action = batch(later && change !== 'duplicate turn' ? 'second' : 'first');
    if (later && change === 'next batch') action.batch_id = 'swapped';
    if (later && change === 'next purpose') action.purpose = 'review';
    const value = page(
      (later && change === 'next kind') || change === 'paginated question' ? question : action,
      offset,
      1,
      2,
      later ? null : 1,
    );
    if (change === 'other run' || (later && change === 'next run')) value.run_id = 'run_other_id';
    if (change === 'initial offset' || (later && change === 'next offset')) value.__page.offset = 9;
    if (change === 'surplus duplicate') {
      action.invocations.push(action.invocations[0]!);
      value.__page = { offset: 0, count: 2, total: 1, next_offset: null };
    }
    if (change === 'next digest')
      return json({ ...value, __page: { ...value.__page, action_sha256: hash(later ? 'new' : 'old') } });
    if (change === 'count') value.__page.count = 0;
    if (change === 'total changed' && later) value.__page.total = 3;
    if (change === 'excess turns') value.__page.total = 0;
    if (change === 'offset gap') value.__page.next_offset = 0;
    if (change === 'past total') value.__page.total = 1;
    if (change === 'missing last page') value.__page.next_offset = null;
    return json(value);
  };
  const runMismatch = ['other run', 'initial offset'].includes(change);
  const changed = change.startsWith('next ');
  await assert.rejects(
    driveSpec(host, config, false),
    new RegExp(
      runMismatch
        ? 'SPEC_ACTION_RUN_MISMATCH'
        : changed
          ? 'SPEC_ACTION_PAGE_CHANGED'
          : 'SPEC_ACTION_PAGE_INVALID',
    ),
  );
  if (
    [
      'excess turns',
      'past total',
      'offset gap',
      'missing last page',
      'other run',
      'initial offset',
      'paginated question',
      'count',
    ].includes(change)
  )
    assert.equal(reads, 1);
});
Then('the Spec host checks {string} before accepting a native result', async function (change: string) {
  const { host, config } = fixture();
  const policy = structuredClone(config);
  if (change === 'conflicting quota')
    policy.panel_reviewer = {
      ...policy.reviewer,
      route: { ...policy.reviewer.route, model: 'panel' },
      quota: 1,
    };
  const action = batch('turn');
  if (change === 'changed model') action.invocations[0]!.model = 'wrong';
  const normal = {
    invocation_id: 'turn',
    raw_text: 'a result',
    model_receipt: { ...author, session_id: 'author-session' },
  };
  const resumed = ['recover complete turn', 'missing receipt'].includes(change);
  if (resumed)
    host.save({
      version: 1,
      config_sha256: actionDigest(policy),
      run_id: run,
      history: [
        {
          action: {
            kind: 'spawn_subagents',
            purpose: 'draft',
            batch_id: 'batch',
            invocations: [
              { ...action.invocations[0]!, isolation: 'none', model_route: policy.drafter.route },
            ],
          },
          phase: 'dispatching',
          receipts: [
            {
              ...normal,
              model_receipt: { ...policy.drafter.route, session_id: 'author-session' },
              invocation_id: change === 'missing receipt' ? 'other' : 'turn',
            },
          ],
          reservations: [],
        },
      ],
    });
  let calls = 0;
  let result: unknown;
  host.call = async (tool, args) => {
    if (tool === 'start_pipeline') return json({ run_id: run });
    if (tool === 'submit_action_result') {
      assert.equal(result, undefined);
      result = args['result'];
      return json({ run_id: run });
    }
    return json(page(result ? failed : action));
  };
  host.authorize = async () => {
    if (change === 'authorize error') throw Error('account unavailable');
    return true;
  };
  host.invoke = async () => {
    ++calls;
    if (change === 'native exception') throw Error('unavailable');
    return {
      text: change === 'empty text' ? '  ' : 'a result',
      account: author.provider,
      billing: (change === 'native billing' ? 'metered' : 'subscription') as 'subscription',
      route: {
        provider: change === 'native provider' ? 'google' : 'openai',
        model: change === 'native model' ? 'other' : author.model,
      },
      session_id: 'author-session',
    };
  };
  const drive = driveSpec(host, policy, resumed);
  if (change === 'conflicting quota' || change === 'missing receipt') {
    await assert.rejects(
      drive,
      new RegExp(
        change === 'conflicting quota' ? 'SPEC_ACCOUNT_QUOTA_CONFLICT' : 'SPEC_INVOCATION_OUTCOME_UNKNOWN',
      ),
    );
    assert.equal(result, undefined);
    assert.equal(calls, 0);
    return;
  }
  assert.equal((await drive).status, 'failed');
  const denied = ['authorize error', 'changed model'].includes(change);
  assert.deepEqual(result, {
    kind: 'subagent_batch_result',
    batch_id: 'batch',
    responses: [
      resumed
        ? normal
        : {
            invocation_id: 'turn',
            error: denied ? 'SPEC_ACCOUNT_OR_QUOTA_REFUSED' : 'SPEC_NATIVE_RECEIPT_REFUSED',
          },
    ],
  });
  assert.equal(calls, denied || resumed ? 0 : 1);
});

Then('the Spec host checkpoints each side effect and safely resubmits recorded writes', async function () {
  const { host, config } = fixture();
  const item = { kind: 'write_file' as const, path: 'prd-output/run_host/file', content: 'hello' };
  const result = {
    kind: 'file_written' as const,
    path: item.path,
    bytes: 5,
    content_sha256: hash(item.content),
  };
  const saved: SpecHostJournal[] = [];
  const store = host.save;
  host.save = (state) => {
    saved.push(structuredClone(state));
    store(state);
  };
  let count = 0;
  host.call = async (tool) => {
    if (tool === 'start_pipeline') {
      assert.deepEqual(saved, [{ version: 1, config_sha256: actionDigest(config), history: [] }]);
      return json({ run_id: run });
    }
    if (tool === 'submit_action_result') {
      count++;
      assert.equal(host.load()?.history.at(-1)?.phase, 'submitting');
      return json({ run_id: run });
    }
    if (count === 0) assert.equal(host.load()?.run_id, run);
    return json(page(count ? failed : item, 0, 0, 0));
  };
  await driveSpec(host, config, false);
  const phases = saved.map((s) => {
    const e = s.history.at(-1);
    return [e?.phase, Boolean(e?.result)];
  });
  assert.deepEqual(phases, [
    [undefined, false],
    [undefined, false],
    ['pending', false],
    ['pending', true],
    ['submitting', true],
    ['acknowledged', true],
    ['pending', false],
  ]);
  assert.equal(count, 1);
  assert.deepEqual(saved[3]!.history.at(-1)?.result, result);
  host.save(saved[3]!);
  count = 0;
  host.writeArtifact = () => assert.fail('replayed a completed write');
  assert.equal((await driveSpec(host, config, true)).status, 'failed');
  assert.equal(count, 1);
});

Then('the Spec host audits the {string} mixed batch', async function (change: string) {
  const { host, config } = fixture();
  const policy = structuredClone(config);
  const panel = { ...policy.reviewer, route: { ...policy.reviewer.route, model: 'panel' } };
  policy.panel_reviewer = panel;
  const source = batch('first');
  const second = {
    ...source.invocations[0]!,
    invocation_id: 'second',
    model: panel.route.model,
    model_route: panel.route,
  };
  source.invocations.push(second);
  const action = {
    kind: 'spawn_subagents' as const,
    purpose: 'draft' as const,
    batch_id: source.batch_id,
    invocations: source.invocations.map((i) => ({
      ...i,
      isolation: 'none' as const,
      model_route: i === second ? panel.route : policy.drafter.route,
    })),
  };
  const replay = change.includes('receipt');
  const state: SpecHostJournal = {
    version: 1,
    config_sha256: actionDigest(policy),
    run_id: run,
    history: [],
  };
  const first = {
    invocation_id: 'first',
    raw_text: 'first',
    model_receipt: { ...policy.drafter.route, session_id: 'session-author' },
  };
  const other = {
    invocation_id: 'second',
    raw_text: 'second',
    model_receipt: { ...panel.route, session_id: 'session-panel' },
  };
  if (replay)
    state.history.push({
      phase: 'dispatching',
      action,
      receipts: change === 'surplus receipts' ? [first, other, other] : [first, first],
      reservations: [],
    });
  if (change === 'exhausted reviewer')
    state.history.push({
      phase: 'acknowledged',
      action: { kind: 'failed', step: 'prior', reason: 'prior' },
      receipts: [],
      reservations: [
        JSON.stringify([panel.route.provider, panel.account]),
        JSON.stringify([panel.route.provider, panel.account]),
      ],
    });
  if (change === 'ambiguous earlier batch') {
    state.history.push(
      { phase: 'dispatching', action, receipts: [first], reservations: [] },
      {
        phase: 'acknowledged',
        action: { kind: 'failed', step: 'prior', reason: 'prior' },
        receipts: [],
        reservations: [],
      },
    );
  }
  host.save(state);
  let submissions = 0;
  let turns = 0;
  host.call = async (tool, args) => {
    if (tool === 'submit_action_result') {
      assert.equal(++submissions, 1);
      const responses =
        change === 'successful panel'
          ? [first, other]
          : ['first', 'second'].map((invocation_id) => ({
              invocation_id,
              error: 'SPEC_ACCOUNT_OR_QUOTA_REFUSED',
            }));
      assert.deepEqual(args['result'], {
        kind: 'subagent_batch_result',
        batch_id: action.batch_id,
        responses,
      });
      return json({ run_id: run });
    }
    assert.equal(tool, 'get_pipeline_state');
    return json(page(submissions ? failed : action, 0, 2, 2));
  };
  host.authorize = async (a) => change !== 'unauthenticated author' || a.account !== author.provider;
  host.invoke = async (i, a) => {
    ++turns;
    const session_id = a.route.model === panel.route.model ? 'session-panel' : 'session-author';
    return { route: a.route, account: a.account, billing: a.billing, text: i.invocation_id, session_id };
  };
  const drive = driveSpec(host, policy, true);
  if (change === 'ambiguous earlier batch') {
    await assert.rejects(drive, /SPEC_INVOCATION_OUTCOME_UNKNOWN/);
    assert.equal(turns, 0);
    assert.equal(submissions, 0);
    return;
  }
  if (replay) await assert.rejects(drive, /SPEC_INVOCATION_OUTCOME_UNKNOWN/);
  else assert.equal((await drive).status, 'failed');
  assert.equal(turns, change === 'successful panel' ? 2 : 0);
  assert.equal(submissions, replay ? 0 : 1);
});
Then('the Spec host rejects a malformed producer run identifier', async function () {
  for (const raw of [json({ run_id: 'bad' }), 'null']) {
    const { host, config } = fixture();
    host.call = async (tool) => {
      assert.equal(tool, 'start_pipeline');
      return raw;
    };
    await assert.rejects(driveSpec(host, config, false), { name: 'ZodError' });
    assert.equal(host.load()?.run_id, undefined);
  }
});

Then('the Spec host acknowledges the same producer file twice', async function () {
  const { host, config, files } = fixture();
  let submissions = 0;
  let writes = 0;
  host.call = async (tool, args) => {
    if (tool === 'start_pipeline') return json({ run_id: run });
    if (tool === 'submit_action_result') {
      assert.deepEqual(args['result'], {
        kind: 'file_written',
        path: 'prd-output/run_host/note',
        bytes: 4,
        content_sha256: hash('note'),
      });
      assert.ok(++submissions <= 2);
      return json({ run_id: run });
    }
    return json(
      page(
        submissions === 2
          ? failed
          : { kind: 'write_file', path: 'prd-output/run_host/note', content: 'note' },
        0,
        0,
        0,
      ),
    );
  };
  host.writeArtifact = (path, text) => {
    assert.equal(path, 'note');
    assert.equal(text, 'note');
    files.set(path, text);
    writes++;
  };
  assert.equal((await driveSpec(host, config, false)).status, 'failed');
  assert.equal(writes, 2);
});

Then(
  'the Spec host resumes {string} batch evidence as {string}',
  async function (change: string, outcome: string) {
    const { host, config } = fixture();
    const action = batch('one');
    const firstInvocation = action.invocations[0]!;
    action.invocations.push({
      ...firstInvocation,
      invocation_id: 'two',
      model: reviewer.model,
      model_route: reviewer,
    });
    const accepted = {
      invocation_id: 'one',
      raw_text: '  useful result  ',
      model_receipt: { ...author, session_id: 'author-session' },
    };
    const refused = { invocation_id: 'two', error: 'SPEC_NATIVE_RECEIPT_REFUSED' };
    const recorded = [refused, accepted];
    const denied = action.invocations.map(({ invocation_id }) => ({
      invocation_id,
      error: 'SPEC_ACCOUNT_OR_QUOTA_REFUSED',
    }));
    const saved = change.startsWith('saved');
    const expected = change === 'saved quota refusal' ? denied : [accepted, refused];
    const result = { kind: 'subagent_batch_result', batch_id: 'batch', responses: structuredClone(expected) };
    const entry: Record<string, unknown> = {
      action,
      phase: 'dispatching',
      receipts: recorded,
      reservations: ['["openai","openai"]', '["google","google"]'],
    };
    if (saved) entry['result'] = result;
    if (change === 'wrong provider' || change === 'saved wrong provider')
      accepted.model_receipt.provider = 'anthropic';
    if (change === 'wrong route model') firstInvocation.model_route = { ...author, model: 'alternate' };
    if (change === 'wrong requested model') firstInvocation.model = 'alternate';
    if (change === 'saved changed response route')
      Object.assign(result.responses[0]!, { model_receipt: { ...reviewer, session_id: 'author-session' } });
    if (change === 'saved changed native text')
      Object.assign(result.responses[0]!, { raw_text: 'rewritten' });
    if (change === 'saved reordered responses') result.responses.reverse();
    if (change === 'saved missing response') result.responses.pop();
    if (change === 'duplicate stored invocation') action.invocations[1]!.invocation_id = 'one';
    if (change === 'saved wrong batch') result.batch_id = 'another';
    if (change === 'saved wrong result kind') entry['result'] = { kind: 'file_written', path: 'x', bytes: 1 };
    if (change === 'saved quota refusal' || change === 'saved response without calls') {
      entry['receipts'] = [];
      entry['reservations'] = [];
      entry['phase'] = 'pending';
    }
    if (change === 'saved refusal after reserving') {
      entry['receipts'] = [];
      result.responses = denied;
    }
    if (change === 'pending with receipts') {
      entry['phase'] = 'pending';
      entry['reservations'] = [];
    }
    if (change === 'pending with reservations') {
      entry['phase'] = 'pending';
      entry['receipts'] = [];
    }
    if (change === 'submitting without result') {
      entry['phase'] = 'submitting';
      entry['receipts'] = [];
      entry['reservations'] = [];
    }
    if (change === 'pending saved native') {
      entry['phase'] = 'pending';
      entry['result'] = result;
    }
    if (change === 'dispatching saved quota') {
      entry['result'] = { ...result, responses: denied };
      entry['receipts'] = [];
      entry['reservations'] = [];
    }
    if (change === 'pristine pending') {
      entry['phase'] = 'pending';
      entry['receipts'] = [];
      entry['reservations'] = [];
      host.authorize = async () => true;
      host.invoke = async (inv, account) => {
        if (inv.invocation_id === 'two') throw Error('offline');
        return {
          account: account.account,
          billing: account.billing,
          route: account.route,
          text: accepted.raw_text,
          session_id: 'author-session',
        };
      };
    }
    if (change.startsWith('nonbatch')) {
      entry['action'] = question;
      if (change === 'nonbatch with batch result') {
        entry['receipts'] = [];
        entry['result'] = result;
      }
    }
    host.save(
      specHostJournal.parse({
        version: 1,
        run_id: run,
        config_sha256: actionDigest(config),
        history: [entry],
      }),
    );
    let producerCalls = 0;
    let submissions = 0;
    host.call = async (tool, args) => {
      producerCalls++;
      if (tool === 'submit_action_result') {
        assert.equal(++submissions, 1);
        assert.deepEqual(args['result'], {
          kind: 'subagent_batch_result',
          batch_id: 'batch',
          responses: expected,
        });
        return json({ run_id: run });
      }
      assert.equal(tool, 'get_pipeline_state');
      return json(page(submissions ? failed : action, 0, 2, 2));
    };
    const drive = driveSpec(host, config, true);
    if (outcome === 'accepted') {
      assert.equal((await drive).status, 'failed');
      assert.equal(submissions, 1);
    } else {
      const reasons: Record<string, string> = {
        'native refusal': 'SPEC_NATIVE_RECEIPT_REFUSED',
        unknown: 'SPEC_INVOCATION_OUTCOME_UNKNOWN',
        mismatch: 'SPEC_SAVED_RESULT_MISMATCH',
      };
      await assert.rejects(drive, new RegExp(reasons[outcome]!));
      assert.equal(producerCalls, 0);
    }
  },
);

Then('a stored invocation identifier alone cannot be submitted on recovery', async function () {
  const { host, config } = fixture();
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-receipt-')));
  try {
    const journal = openPlanningJournal(join(root, 'run'));
    try {
      const entry = {
        action: batch('one'),
        phase: 'dispatching',
        receipts: [{ invocation_id: 'one' }],
        reservations: ['["openai","openai"]'],
      };
      writeFileSync(
        join(journal.home, '.host.json'),
        json({ version: 1, config_sha256: actionDigest(config), run_id: run, history: [entry] }),
        { mode: 0o600 },
      );
      await assert.rejects(driveSpec({ ...host, ...journal }, config, true), { name: 'ZodError' });
    } finally {
      journal.release();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// A Claude-only run: one provider, two models; the host holds Spec's session rule on every receipt.
const sonnet = { provider: 'anthropic', model: 'claude-sonnet-5-5' };
const opus = { provider: 'anthropic', model: 'claude-opus-5-5' };
const owner = (route: typeof sonnet) => ({ route, account: 'owner', billing: 'subscription', quota: 3 });
const sessionTurn = (invocation_id: string, route: typeof sonnet) => ({
  invocation_id,
  subagent_type: 'architect',
  description: invocation_id,
  prompt: 'Answer.',
  model: route.model,
  model_route: route,
  isolation: 'none',
});
const sessionActions = [
  {
    kind: 'spawn_subagents',
    purpose: 'draft',
    batch_id: 'draft',
    invocations: [sessionTurn('d1', sonnet), sessionTurn('d2', sonnet)],
  },
  { kind: 'spawn_subagents', purpose: 'judge', batch_id: 'judge', invocations: [sessionTurn('j1', opus)] },
  { kind: 'failed', step: 'plan', reason: 'end of the fixture' },
];
const sessions: Record<string, Record<string, string>> = {
  'separate sessions': { d1: 'draft-1', d2: 'draft-2', j1: 'review-1' },
  'one draft session for two drafts': { d1: 'draft-1', d2: 'draft-1', j1: 'review-1' },
  "the review in the drafter's session": { d1: 'draft-1', d2: 'draft-2', j1: 'draft-2' },
  'the review after refused drafts': { j1: 'review-1' },
  'an empty review session': { d1: 'draft-1', d2: 'draft-2', j1: '' },
};

Then(
  'a Claude-only run with {string} submits the drafts as {string} and the review as {string}',
  async function (name: string, drafts: string, review: string) {
    assert.ok(Object.hasOwn(sessions, name));
    const session = sessions[name]!;
    const { host, config: recovery } = fixture();
    const config = specPlanningConfig.parse({ ...recovery, drafter: owner(sonnet), reviewer: owner(opus) });
    const submitted: SpecHostResult[] = [];
    host.call = async (tool, args) => {
      if (tool === 'start_pipeline') return json({ run_id: run });
      if (tool === 'submit_action_result') {
        submitted.push(args['result'] as SpecHostResult);
        return json({ run_id: run });
      }
      const action = sessionActions[submitted.length]!;
      const turns = action.invocations?.length ?? 1;
      return json(page(action, 0, turns, turns));
    };
    host.authorize = async () => true;
    host.invoke = async (invocation, account) => {
      const session_id = session[invocation.invocation_id];
      if (session_id === undefined) throw Error('offline');
      return {
        text: invocation.invocation_id,
        route: account.route,
        account: 'owner',
        billing: 'subscription',
        session_id,
      };
    };
    assert.equal((await driveSpec(host, config, false)).status, 'failed');
    const outcome = (invocation_id: string, route: typeof sonnet, accepted: string) =>
      accepted === 'accepted'
        ? {
            invocation_id,
            raw_text: invocation_id,
            model_receipt: { ...route, session_id: session[invocation_id] },
          }
        : { invocation_id, error: 'SPEC_NATIVE_RECEIPT_REFUSED' };
    assert.deepEqual(submitted, [
      {
        kind: 'subagent_batch_result',
        batch_id: 'draft',
        responses: [outcome('d1', sonnet, drafts), outcome('d2', sonnet, drafts)],
      },
      { kind: 'subagent_batch_result', batch_id: 'judge', responses: [outcome('j1', opus, review)] },
    ]);
  },
);

Then('the Spec host checks the {string} write before receipt', async function (variant: string) {
  const { host, files, config } = fixture();
  const path = 'prd-output/run_host/note';
  const content = variant === 'empty' ? '' : 'é😀漢';
  const first = content.slice(0, 3);
  const last = content.slice(3);
  const digest = hash(content);
  const same = hash('whole action');
  const paged = ![
    'empty',
    'single',
    'corrupt stored bytes',
    'unsigned action only',
    'unsigned cursor only',
  ].includes(variant);
  const request = { run_id: run, format: 'action' };
  const full = { kind: 'write_file' as const, path, content, content_sha256: digest };
  const expected = { kind: 'file_written', path, bytes: Buffer.byteLength(content), content_sha256: digest };
  let reads = 0;
  let submissions = 0;
  host.call = async (tool, args) => {
    if (tool === 'start_pipeline') return json({ run_id: run });
    if (tool === 'submit_action_result') {
      assert.deepEqual(args['result'], expected);
      assert.equal(files.get('note'), content);
      assert.equal(host.load()?.history[0]?.phase, 'submitting');
      assert.deepEqual(host.load()?.history[0]?.action, full);
      submissions++;
      return json({ run_id: run });
    }
    if (submissions) return json(page(failed));
    if (variant.startsWith('legacy with ')) {
      const action = { kind: 'write_file', path, content };
      const count = variant === 'legacy with count' ? 1 : 0;
      const total = variant === 'legacy with total' ? 1 : 0;
      return json(page(action, 0, count, total, variant === 'legacy with next' ? 1 : null));
    }
    const later = reads++ === 1;
    assert.deepEqual(args, {
      ...request,
      ...(later ? { content_offset: first.length } : { invocation_offset: 0 }),
    });
    let text = paged ? (later ? last : first) : content;
    if (variant === 'changed content' && later) text = 'X';
    if (variant === 'no progress') text = '';
    if (variant === 'progress past total') text = content + 'X';
    if (variant === 'overrun' && later) text += 'X';
    const value = page(
      variant === 'changed kind' && later
        ? question
        : {
            ...full,
            content: text,
            path: variant === 'changed path' && later ? 'prd-output/run_host/other' : path,
            content_sha256:
              variant === 'missing content digest' || variant === 'unsigned action only'
                ? undefined
                : variant === 'changed content digest' && later
                  ? hash('other')
                  : digest,
          },
      later ? first.length : 0,
      text.length,
      content.length,
      !paged || later || variant === 'missing continuation' ? null : first.length,
    );
    if (variant === 'zero continuation' || variant === 'no progress') value.__page.next_offset = 0;
    if (variant.startsWith('unsigned ')) {
      value.__page.count = 0;
      value.__page.total = 0;
    }

    if (variant === 'extra continuation' && later) value.__page.next_offset = content.length;
    if (variant === 'progress past total') value.__page.next_offset = content.length + 1;
    if (variant === 'offset overlap') value.__page.next_offset = first.length - 1;
    if (variant === 'changed run' && later) value.run_id = 'run_other_id';
    if (variant === 'changed offset' && later) value.__page.offset++;
    if (variant === 'changed total' && later) value.__page.total++;
    if (variant === 'bad count') {
      value.__page.count--;
      value.__page.next_offset = value.__page.count;
    }
    return json({
      ...value,
      __page: {
        ...value.__page,
        action_sha256:
          variant === 'missing action digest' || variant === 'unsigned cursor only'
            ? undefined
            : variant === 'changed action digest' && later
              ? hash('other')
              : same,
      },
    });
  };
  if (variant === 'corrupt stored bytes')
    host.writeArtifact = (file) => {
      files.set(file, 'changed');
    };
  if (['multipage', 'empty', 'single'].includes(variant)) {
    assert.equal((await driveSpec(host, config, false)).status, 'failed');
    assert.equal(submissions, 1);
    assert.equal(reads, paged ? 2 : 1);
    return;
  }
  const failures: Record<string, string> = {
    'changed content': 'SPEC_WRITE_DIGEST_MISMATCH',
    'corrupt stored bytes': 'SPEC_WRITE_ARTIFACT_MISMATCH',
  };
  const reason =
    failures[variant] ??
    (variant.startsWith('changed') ? 'SPEC_ACTION_PAGE_CHANGED' : 'SPEC_ACTION_PAGE_INVALID');
  await assert.rejects(driveSpec(host, config, false), { message: reason });
  assert.equal(submissions, 0);
  assert.equal(files.size, variant === 'corrupt stored bytes' ? 1 : 0);
});

Then('the Spec host checks a {string} saved write before resubmission', async function (variant: string) {
  const { host, files, config } = fixture();
  const path = 'prd-output/run_host/note';
  const content = 'é😀';
  const legacy = variant.startsWith('old producer');
  const submitting = variant.endsWith('submitting');
  const action = {
    kind: 'write_file' as const,
    path,
    content,
    ...(legacy ? {} : { content_sha256: hash(content) }),
  };
  const receipt = {
    kind: 'file_written' as const,
    path,
    bytes: Buffer.byteLength(content),
    content_sha256: hash(content),
  };
  const result =
    legacy || variant === 'missing digest'
      ? { kind: receipt.kind, path, bytes: receipt.bytes }
      : { ...receipt };
  if (variant === 'changed path') result.path += 'x';
  if (variant === 'changed bytes') result.bytes++;
  if (variant === 'changed digest' || variant === 'old producer wrong digest')
    Object.assign(result, { content_sha256: hash('different') });
  host.save(
    specHostJournal.parse({
      version: 1,
      run_id: run,
      config_sha256: actionDigest(config),
      history: [
        {
          action,
          phase: submitting ? 'submitting' : 'pending',
          reservations: [],
          receipts: [],
          result:
            variant === 'missing result submitting'
              ? undefined
              : variant.startsWith('wrong kind')
                ? { kind: 'user_answer', question_id: 'q', selected: [], freeform: '' }
                : result,
        },
      ],
    }),
  );
  files.set('note', variant.startsWith('changed disk') ? 'different' : content);
  host.writeArtifact = () => assert.fail('rewrote the saved artifact');
  let submitted = false;
  host.call = async (tool, args) => {
    if (tool === 'submit_action_result') {
      assert.deepEqual(args['result'], receipt);
      submitted = true;
      return json({ run_id: run });
    }
    if (submitted) return json(page(failed));
    if (legacy) return json(page(action, 0, 0, 0));
    const size = content.length;
    const value = page(action, 0, size, size);
    return json({ ...value, __page: { ...value.__page, action_sha256: hash('action') } });
  };
  if (['old producer', 'exact', 'exact submitting'].includes(variant)) {
    assert.equal((await driveSpec(host, config, true)).status, 'failed');
    assert.equal(submitted, true);
  } else {
    await assert.rejects(driveSpec(host, config, true), {
      message: variant.startsWith('changed disk')
        ? 'SPEC_WRITE_ARTIFACT_MISMATCH'
        : ['old producer submitting', 'wrong kind submitting', 'missing result submitting'].includes(variant)
          ? 'SPEC_SUBMISSION_OUTCOME_UNKNOWN'
          : 'SPEC_SAVED_RESULT_MISMATCH',
    });
    assert.equal(submitted, false);
  }
});

Then('the Spec wire decoder refuses a digest with a {string}', function (position: string) {
  const sha = hash('whole action');
  const malformed = position === 'prefix' ? 'x' + sha : sha + 'x';
  const value = page({ kind: 'write_file', path: 'prd-output/run_host/note', content: '' }, 0, 0, 0);
  assert.equal(
    specActionPage.safeParse({ ...value, __page: { ...value.__page, action_sha256: sha } }).success,
    true,
  );
  assert.equal(
    specActionPage.safeParse({ ...value, __page: { ...value.__page, action_sha256: malformed } }).success,
    false,
  );
});

Then(
  'the gate of the specification ends {string} with {string}',
  async function (change: string, ending: string) {
    const { host, files, config, gate } = fixture();
    host.call = passedProducer(config, change).call;
    gate.accept = change !== 'stopped at the gate';
    if (change === 'specification changed after the gate') {
      const shown = host.acceptSpecification;
      host.acceptSpecification = async (document) => {
        host.specification = (define, review) => specificationOf(define, review) + 'changed\n';
        return shown(document);
      };
    }
    const drive = driveSpec(host, config, false);
    if (ending === 'failed') {
      assert.equal((await drive).status, 'failed');
      assert.equal(host.load()?.define_acceptance, undefined);
    } else await assert.rejects(drive, new RegExp(`^Error: ${ending}$`));
    // No Define and no Plan leave a run whose specification the operator did not accept as shown.
    assert.equal(files.size, 0);
    const asked = [
      'no gate',
      'accepted on the disk of Spec',
      'reordered options',
      'multi select',
      'third option',
      'free question',
      'reworded question',
    ];
    assert.equal(gate.shown.length, asked.includes(change) ? 0 : 1);
  },
);
