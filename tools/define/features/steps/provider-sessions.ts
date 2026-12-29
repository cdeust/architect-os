import assert from 'node:assert/strict';
import { Then } from '@cucumber/cucumber';
import { responsesText } from '@architect-os/sandbox';
import { LONGEST_TIMER_SECONDS, type SpecAccount, type SpecInvocation } from '@architect-os/contracts';
import { recordedAnswers } from '../../src/infrastructure/in-memory-dispatcher.js';
import { openaiGrantSessions, openaiSessions } from '../../src/infrastructure/openai-sessions.js';
import { providerSessions } from '../../src/infrastructure/provider-sessions.js';
import { planningCost } from '../../src/domain/planning-cost.js';
import { loadPricing } from '../../src/infrastructure/pricing.js';
import { driveSpec } from '../../src/application/drive-spec.js';
import { fixture as specFixture } from './spec-host-recovery.js';
import type { OpenAITextSession } from '../../src/infrastructure/openai-sessions.js';

const requested = (account: SpecAccount): SpecInvocation => ({
  invocation_id: 'turn',
  subagent_type: 'architect',
  description: 'Draft',
  prompt: 'Bounded requirement',
  model: account.route.model,
  model_route: { ...account.route },
  isolation: 'none',
  effort: 'high',
});

const grantRole = (model: string): SpecAccount => ({
  account: 'openai-api-grant',
  billing: 'api-grant',
  route: { model, provider: 'openai' },
  quota: 2,
});

Then('a planning grant binds each reserved reply to the counted prompt and model', async () => {
  const roles = [grantRole('author'), grantRole('judge')];
  const turns = roles.map((account, i) => ({
    account,
    invocation: { ...requested(account), invocation_id: String(i), prompt: 'prompt ' + i },
  }));
  const calls: string[] = [];
  let issue = '';
  const session: OpenAITextSession = {
    account: roles[0]!.account,
    ready: async () => issue !== 'unavailable',
    answer: async () => assert.fail('an individual request escaped the panel'),
    async reserveBatch(prompts, seconds) {
      assert.equal(seconds, LONGEST_TIMER_SECONDS);
      assert.deepEqual(prompts, [
        { model: 'author', prompt: 'prompt 0', effort: 'high' },
        { model: 'judge', prompt: 'prompt 1', effort: 'high' },
      ]);
      calls.push('reserve');
      if (issue === 'short') return [];
      if (issue === 'sparse') return new Array(prompts.length);
      if (issue === 'extra')
        return [...prompts, prompts[0]!].map(({ model }) => async () => ({
          model,
          text: 'observed',
          session_id: 'resp_0',
        }));
      if (issue === 'missing')
        return [async () => ({ model: 'author', text: 'observed', session_id: 'resp_0' }), undefined!];
      return prompts.map(({ model }, index) => async () => {
        calls.push(model);
        return {
          model: issue === 'mismatch' ? 'author' : model,
          text: 'observed',
          session_id: 'resp_' + index,
        };
      });
    },
  };
  const openai = openaiGrantSessions(session);
  const dispatcher = providerSessions('api-grant', { openai });
  const refused = { message: 'SPEC_ROUTE_REFUSED' };
  const first = turns[0]!;
  const wrong = { ...first, account: fixture('normal').claudeAccount };
  assert.equal(fixture('normal').dispatcher.reserveBatch, undefined);
  assert.equal(openaiSessions({ ...session, account: 'local' }).reserveBatch, undefined);
  await assert.rejects(providerSessions('api-grant', {}).reserveBatch!(turns), refused);
  const { reserveBatch: _, ...noReservation } = openai;
  await assert.rejects(
    providerSessions('api-grant', { openai: noReservation }).reserveBatch!(turns),
    refused,
  );
  await assert.rejects(dispatcher.reserveBatch!([first, wrong]), refused);
  // A composed host must check every member before even a permissive adapter can see the batch.
  const permissive = providerSessions('api-grant', { openai: { ...openai, reserveBatch: async () => [] } });
  await assert.rejects(permissive.reserveBatch!([first, wrong]), refused);
  const { reserveBatch: _unused, ...unsupported } = session;
  await assert.rejects(openaiGrantSessions(unsupported).reserveBatch!(turns), refused);
  issue = 'unavailable';
  await assert.rejects(dispatcher.reserveBatch!(turns), refused);
  assert.deepEqual(calls, []);
  for (issue of ['short', 'sparse', 'missing', 'extra']) {
    await assert.rejects(dispatcher.reserveBatch!(turns), refused);
    assert.deepEqual(calls.splice(0), ['reserve']);
  }
  issue = '';
  const pair = await dispatcher.reserveBatch!(turns);
  assert.deepEqual(calls, ['reserve']);
  assert.deepEqual(
    await Promise.all(pair.map((send) => send())),
    roles.map((role, i) => ({
      text: 'observed',
      route: role.route,
      account: role.account,
      billing: role.billing,
      session_id: 'resp_' + i,
    })),
  );
  assert.deepEqual(calls, ['reserve', 'author', 'judge']);
  issue = 'mismatch';
  await assert.rejects((await dispatcher.reserveBatch!(turns))[1]!(), {
    message: 'SPEC_NATIVE_RECEIPT_REFUSED',
  });
});

Then(
  'Spec handles a panel with {string} before saving or spending either grant turn',
  async (mode: string) => {
    const { host, config } = specFixture();
    const roles = [grantRole('author'), grantRole('judge')];
    const grant = mode !== 'subscription';
    if (!grant)
      for (const role of roles) {
        role.billing = 'subscription';
        role.account = 'local';
      }
    if (mode === 'mixed funding') roles[0] = { ...roles[0]!, account: 'local', billing: 'subscription' };
    if (mode === 'account exhausted') for (const role of roles) role.quota = 1;
    config.drafter = roles[0]!;
    config.reviewer = roles[1]!;
    const invocations = roles.map((role, i) => ({ ...requested(role), invocation_id: 'turn-' + i }));
    const run_id = 'run_grant_panel';
    const action = { kind: 'spawn_subagents', purpose: 'review', batch_id: 'pair', invocations };
    let submitted: unknown;
    const trace: string[] = [];
    host.call = async (tool, args) => {
      if (tool === 'start_pipeline') return JSON.stringify({ run_id });
      if (tool === 'submit_action_result') {
        assert.equal(submitted, undefined);
        submitted = args['result'];
        return JSON.stringify({ run_id });
      }
      assert.equal(tool, 'get_pipeline_state');
      const count = submitted ? 0 : invocations.length;
      return JSON.stringify({
        run_id,
        action: submitted ? { kind: 'failed', step: 'audit', reason: 'end' } : action,
        __page: { offset: 0, count, total: count, next_offset: null },
      });
    };
    host.authorize = async () => true;
    const send = async (i: number, kind: string) => {
      trace.push(kind + i);
      const role = roles[i]!;
      return { ...role, text: 'reply ' + i, session_id: 'resp_' + i };
    };
    host.invoke = (invocation) =>
      send(
        invocations.findIndex((request) => request.invocation_id === invocation.invocation_id),
        'individual-',
      );
    if (mode !== 'no budget port' && mode !== 'mixed funding')
      host.reserveBatch = async (turns) => {
        trace.push('reserve');
        assert.deepEqual(
          turns,
          invocations.map((invocation, i) => ({ invocation, account: roles[i] })),
        );
        if (mode === 'refusal') throw Error('HOSTED_OPENAI_BUDGET');
        const reserved = turns.map((_, i) => () => send(i, 'reserved-'));
        if (mode === 'incomplete') reserved.pop();
        if (mode === 'extra member') reserved.push(reserved[0]!);
        if (mode === 'missing member') delete reserved[1];
        return reserved;
      };
    const save = host.save;
    host.save = (state) => {
      const active = state.history[0];
      if (active?.phase === 'dispatching' && !active.receipts.length) {
        trace.push('journal');
        if (mode === 'journal unavailable') throw Error('journal unavailable');
      }
      save(state);
    };
    const run = driveSpec(host, config, false);
    if (mode === 'journal unavailable') {
      await assert.rejects(run, { message: mode });
      assert.deepEqual(trace, ['reserve', 'journal']);
      return;
    }
    await run;
    const accepted = !grant || mode === 'both reserved';
    const reserved = !['subscription', 'no budget port', 'mixed funding', 'account exhausted'].includes(mode);
    const kind = grant ? 'reserved-' : 'individual-';
    assert.deepEqual(trace, [
      ...(reserved ? ['reserve'] : []),
      ...(accepted ? ['journal', kind + 0, kind + 1] : []),
    ]);
    assert.deepEqual(submitted, {
      kind: 'subagent_batch_result',
      batch_id: action.batch_id,
      responses: invocations.map(({ invocation_id, model_route }, i) =>
        accepted
          ? {
              invocation_id,
              raw_text: 'reply ' + i,
              model_receipt: { ...model_route, session_id: 'resp_' + i },
            }
          : { invocation_id, error: 'SPEC_ACCOUNT_OR_QUOTA_REFUSED' },
      ),
    });
    const entry = host.load()!.history[0]!;
    assert.equal(entry.reservations.length, accepted ? 2 : 0);
    assert.equal(entry.receipts.length, accepted ? 2 : 0);
  },
);
function fixture(kind: string) {
  const claude = recordedAnswers(
    [{ text: 'Claude response', model: 'claude-sonnet-5-5', session_id: 'claude-42' }],
    'subscription',
  );
  const account: SpecAccount = {
    route: { provider: 'openai', model: 'gpt-6.2-sol' },
    account: 'openai-owner',
    billing: 'subscription',
    quota: 3,
  };
  const claudeAccount: SpecAccount = {
    route: { provider: 'anthropic', model: 'claude-sonnet-5-5' },
    account: 'claude-owner',
    billing: 'subscription',
    quota: 3,
  };
  let upstreamCalls = 0;
  let sessionCalls = 0;
  const session = {
    account: 'openai-owner',
    ready: async (model: string, seconds: number) =>
      model === 'gpt-6.2-sol' && seconds === LONGEST_TIMER_SECONDS && kind !== 'missing credential',
    async answer(model: string, prompt: string, seconds: number, effort?: SpecInvocation['effort']) {
      sessionCalls++;
      assert.equal(prompt, 'Bounded requirement');
      assert.equal(seconds, LONGEST_TIMER_SECONDS);
      assert.equal(effort, 'high');
      if (kind === 'wrong native model') return { model: 'other', text: 'x', session_id: 'resp_ok' };
      if (kind === 'wrong native id') return { model, text: 'x', session_id: 'invented' };
      if (kind === 'prefix on native id') return { model, text: 'x', session_id: '!resp_ok' };
      if (kind === 'suffix on native id') return { model, text: 'x', session_id: 'resp_ok!' };
      if (kind === 'empty native reply') return { model, text: ' ', session_id: 'resp_ok' };
      return responsesText(
        {
          model,
          instructions: 'Trusted planning instructions',
          budget: { seconds, bytes: 8192, tokens: 1000 },
          access: async () => 'fixture-host-only',
          record: () => {},
          upstream: async () => {
            upstreamCalls++;
            if (kind === 'upstream refused') return new Response('quota', { status: 429 });
            return new Response(
              'data: ' +
                JSON.stringify({
                  type: 'response.completed',
                  response: {
                    model,
                    status: 'completed',
                    id: 'resp_openai_42',
                    usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 },
                    output: [
                      {
                        type: 'message',
                        status: 'completed',
                        role: 'assistant',
                        content: [{ type: 'output_text', text: 'OpenAI response' }],
                      },
                    ],
                  },
                }) +
                '\n\n',
              { headers: { 'content-type': 'text/event-stream' } },
            );
          },
        },
        prompt,
        effort,
      );
    },
  };
  const dispatcher = providerSessions('subscription', {
    anthropic: claude,
    openai: openaiSessions(session),
  });
  return {
    dispatcher,
    account,
    claudeAccount,
    claude,
    calls: () => ({ session: sessionCalls, upstream: upstreamCalls, claude: claude.requests.length }),
  };
}

Then('the planning dispatcher uses each selected native provider exactly once', async () => {
  const f = fixture('normal');
  assert.equal(await f.dispatcher.authorize(f.account), true);
  assert.equal(await f.dispatcher.authorize(f.claudeAccount), true);
  assert.equal(await f.dispatcher.preflight!([f.account, f.claudeAccount]), true);
  assert.deepEqual(f.calls(), { session: 0, upstream: 0, claude: 0 });
  const openai = await f.dispatcher.invoke(requested(f.account), f.account);
  const claude = await f.dispatcher.invoke(requested(f.claudeAccount), f.claudeAccount);
  assert.deepEqual(openai, {
    text: 'OpenAI response',
    route: f.account.route,
    account: f.account.account,
    billing: 'subscription',
    session_id: 'resp_openai_42',
  });
  assert.deepEqual(claude, {
    text: 'Claude response',
    route: f.claudeAccount.route,
    account: f.claudeAccount.account,
    billing: 'subscription',
    session_id: 'claude-42',
  });
  assert.deepEqual(f.calls(), { session: 1, upstream: 1, claude: 1 });
});

Then(
  'the planning dispatcher rejects {string} before another provider can be called',
  async (kind: string) => {
    const f = fixture(kind);
    const account = f.account;
    if (kind === 'missing provider') account.route.provider = 'google';
    if (kind === 'wrong account') account.account = 'other';
    if (kind === 'wrong billing') account.billing = 'api-key';
    if (kind === 'unsupported model') account.route.model = 'invented-model';
    const invocation = requested(account);
    if (kind === 'changed provider') invocation.model_route.provider = 'anthropic';
    if (kind === 'changed requested model') invocation.model = 'gpt-6.2-astra';
    if (kind === 'changed route model') invocation.model_route.model = 'gpt-6.2-astra';
    const session = [
      'upstream refused',
      'wrong native model',
      'wrong native id',
      'prefix on native id',
      'suffix on native id',
      'empty native reply',
    ].includes(kind)
      ? 1
      : 0;
    const authorized = ![
      'missing provider',
      'wrong account',
      'wrong billing',
      'unsupported model',
      'missing credential',
    ].includes(kind);
    assert.equal(await f.dispatcher.authorize(account), authorized);
    assert.equal(await f.dispatcher.preflight!([f.claudeAccount, account]), authorized);
    const message =
      {
        'missing provider': 'SPEC_PROVIDER_UNSUPPORTED',
        'wrong billing': 'SPEC_BILLING_MISMATCH',
        'upstream refused': 'RESPONSES_STREAM',
      }[kind] ?? (session ? 'SPEC_NATIVE_RECEIPT_REFUSED' : 'SPEC_ROUTE_REFUSED');
    await assert.rejects(f.dispatcher.invoke(invocation, account), { message });
    assert.deepEqual(f.calls(), { session, upstream: kind === 'upstream refused' ? 1 : 0, claude: 0 });
  },
);

Then('the planning host rejects mismatched routes and billing before invoking an adapter', async () => {
  const { account } = fixture('normal');
  let probes = 0;
  const routes = providerSessions('subscription', {
    openai: {
      billing: 'subscription',
      authorize: async (target) => {
        probes++;
        if (target.account === 'offline') throw Error('unavailable');
        return target.account !== 'refused';
      },
      invoke: async () => assert.fail('refused route reached an adapter'),
    },
  });
  const wrongBilling: SpecAccount = { ...account, billing: 'api-key' };
  assert.equal(await routes.authorize(wrongBilling), false);
  assert.equal(await routes.preflight!([wrongBilling]), false);
  await assert.rejects(routes.invoke(requested(wrongBilling), wrongBilling), {
    message: 'SPEC_BILLING_MISMATCH',
  });
  const invocation = requested(account);
  const route = invocation.model_route;
  for (const change of [
    { model: 'other' },
    { model_route: { ...route, model: 'other' } },
    { model_route: { ...route, provider: 'anthropic' as const } },
  ])
    await assert.rejects(routes.invoke({ ...invocation, ...change }, account), {
      message: 'SPEC_ROUTE_REFUSED',
    });
  assert.equal(probes, 0);
  await assert.rejects(routes.invoke(invocation, { ...account, account: 'refused' }), {
    message: 'SPEC_ROUTE_REFUSED',
  });
  assert.equal(probes, 1);
  assert.equal(await routes.preflight!([account, { ...account, account: 'offline' }]), false);
  assert.equal(probes, 3);
});

Then('planning refuses a batch with a missing account position before any model turn', async () => {
  const { dispatcher, account, claudeAccount, calls } = fixture('normal');
  for (const batch of [
    [account, claudeAccount],
    [account, claudeAccount, account],
  ]) {
    assert.equal(await dispatcher.preflight!(batch), true);
    for (const position of batch.keys()) {
      const partial = batch.slice();
      Reflect.deleteProperty(partial, position);
      assert.equal(position in partial, false);
      assert.equal(await dispatcher.preflight!(partial), false);
    }
  }
  assert.deepEqual(calls(), { session: 0, upstream: 0, claude: 0 });
});

Then('planning waits for every account probe before refusing the batch', async () => {
  const { account } = fixture('normal');
  const events: string[] = [];
  const routes = providerSessions('subscription', {
    openai: {
      billing: 'subscription',
      authorize: async (target) => {
        events.push(target.account);
        if (target.account === 'offline') throw Error('unavailable');
        await new Promise<void>((done) => setImmediate(done));
        events.push('closed');
        return true;
      },
      invoke: async () => assert.fail('preflight started a model turn'),
    },
  });
  assert.equal(await routes.preflight!([{ ...account, account: 'offline' }, account]), false);
  assert.deepEqual(events, ['offline', account.account, 'closed']);
});

Then('the OpenAI adapter checks the account and invocation independently of the dispatcher', async () => {
  const { account } = fixture('normal');
  let probes = 0,
    calls = 0;
  let onReady = () => {};
  const adapter = openaiSessions({
    account: account.account,
    ready: async () => {
      probes++;
      onReady();
      return true;
    },
    answer: async () => {
      calls++;
      return { model: account.route.model, text: 'answer', session_id: 'resp_ok' };
    },
  });
  const route = account.route;
  const invocation = requested(account);
  const refused = { message: 'SPEC_ROUTE_REFUSED' };
  const ineligible: SpecAccount[] = [
    { ...account, route: { ...route, provider: 'google' } },
    { ...account, route: { ...route, model: 'bad name' } },
    { ...account, account: 'another' },
    { ...account, billing: 'api-key' },
  ];
  for (const candidate of ineligible) {
    assert.equal(await adapter.authorize(candidate), false);
    await assert.rejects(adapter.invoke(invocation, candidate), refused);
  }
  assert.equal(probes, 0);
  for (const change of [
    { model: 'other' },
    { model_route: { ...route, model: 'other' } },
    { model_route: { ...route, provider: 'anthropic' as const } },
  ])
    await assert.rejects(adapter.invoke({ ...invocation, ...change }, account), refused);
  // The host may have awaited an account check. Re-evaluate the live selection before handing over the prompt.
  for (const field of ['provider', 'billing', 'account', 'model']) {
    const candidate = structuredClone(account);
    onReady = () => {
      if (field === 'provider') candidate.route.provider = 'anthropic';
      else if (field === 'account') candidate.account = 'another';
      else if (field === 'model') candidate.route.model = 'other';
      else candidate.billing = 'api-key';
    };
    await assert.rejects(adapter.invoke(invocation, candidate), refused);
  }
  assert.equal(calls, 0);
});

Then(
  'a hosted API grant cannot stand in for local subscription credentials in either direction',
  async () => {
    const { account: local } = fixture('normal');
    const account: SpecAccount = { ...local, account: 'openai-api-grant', billing: 'api-grant' };
    const calls: unknown[] = [];
    const port = {
      account: 'openai-api-grant',
      async ready(model: string, seconds: number) {
        calls.push(['ready', model, seconds]);
        return true;
      },
      async answer(model: string, prompt: string, seconds: number, effort?: string) {
        calls.push(['answer', model, prompt, seconds, effort]);
        return { text: 'Plan response', model, session_id: 'resp_host_42' };
      },
    };
    const mismatch = { message: 'SPEC_BILLING_MISMATCH' };
    assert.throws(() => openaiSessions(port), mismatch);
    assert.throws(() => openaiGrantSessions({ ...port, account: 'openai-subscription' }), mismatch);
    const adapter = openaiGrantSessions(port);
    assert.equal(adapter.billing, 'api-grant');
    assert.throws(() => providerSessions('subscription', { openai: adapter }), mismatch);
    assert.throws(() => providerSessions('api-grant', { anthropic: adapter }), mismatch);
    assert.throws(() => providerSessions('api-grant', { openai: adapter, google: adapter }), mismatch);
    for (const wrong of [
      { ...account, billing: 'subscription' as const },
      { ...account, billing: 'api-key' as const },
      { ...account, account: 'openai-subscription' },
      { ...account, route: { ...account.route, provider: 'anthropic' as const } },
    ]) {
      assert.equal(await adapter.authorize(wrong), false);
      await assert.rejects(adapter.invoke(requested(wrong), wrong), { message: 'SPEC_ROUTE_REFUSED' });
    }
    assert.deepEqual(calls, []);
    const dispatcher = providerSessions('api-grant', { openai: adapter });
    assert.equal(await dispatcher.authorize(account), true);
    assert.deepEqual(await dispatcher.invoke(requested(account), account), {
      text: 'Plan response',
      route: account.route,
      session_id: 'resp_host_42',
      billing: 'api-grant',
      account: 'openai-api-grant',
    });
    assert.deepEqual(calls, [
      ['ready', account.route.model, LONGEST_TIMER_SECONDS],
      ['ready', account.route.model, LONGEST_TIMER_SECONDS],
      ['ready', account.route.model, LONGEST_TIMER_SECONDS],
      ['answer', account.route.model, 'Bounded requirement', LONGEST_TIMER_SECONDS, 'high'],
    ]);
    function withReceipt(session_id: string) {
      const observed = openaiGrantSessions({
        ...port,
        answer: async (model) => ({ text: 'Plan response', model, session_id }),
      });
      return observed.invoke(requested(account), account);
    }
    const long = 'resp_' + 'a'.repeat(4000);
    assert.equal((await withReceipt(long)).session_id, long);
    for (const invalid of ['resp_', 'bad', 'xresp_a', 'resp_a!', 'resp_a '])
      await assert.rejects(withReceipt(invalid), { message: 'SPEC_NATIVE_RECEIPT_REFUSED' });
  },
);

Then('a host with different billing is refused before the dispatcher starts', () => {
  const claude = recordedAnswers([], 'api-key');
  assert.throws(() => providerSessions('subscription', { anthropic: claude }), /SPEC_BILLING_MISMATCH/);
  assert.equal(claude.requests.length, 0);
});

Then('the OpenAI planning cost distinguishes unpriced observed tokens from absent usage', () => {
  const observed = {
    provider: 'openai',
    terminal: 'completed',
    model: 'gpt-6.2-sol',
    input_tokens: 5,
    output_tokens: 2,
  };
  const interrupted = { ...observed, terminal: 'interrupted', input_tokens: null, output_tokens: null };
  const cost = planningCost([JSON.stringify(observed), JSON.stringify(interrupted)], loadPricing());
  assert.equal(cost.answers, 2);
  assert.deepEqual(cost.unpriced, { 'gpt-6.2-sol': 1 });
  assert.equal(cost.unreadable, 1);
});

Then('the OpenAI planning cost accepts zero tokens but refuses invalid counts on either side', () => {
  const price = loadPricing();
  const turn = { provider: 'openai', model: 'gpt-6.2-sol', input_tokens: 1, output_tokens: 1 };
  for (const field of ['input_tokens', 'output_tokens']) {
    const cost = (value: unknown) => planningCost([JSON.stringify({ ...turn, [field]: value })], price);
    assert.equal(cost(0).unreadable, 0);
    assert.deepEqual(cost(0).unpriced, { 'gpt-6.2-sol': 1 });
    for (const value of [-1, 0.5, '1', null, undefined, Number.MAX_SAFE_INTEGER + 1])
      assert.deepEqual(cost(value), { low: 0, high: 0, answers: 1, unpriced: {}, unreadable: 1 });
  }
});

Then(
  'the Spec driver records a provider batch with {string} through the actual adapters',
  async (kind: string) => {
    const model = fixture(kind);
    const { host, config: original } = specFixture();
    const config = {
      ...original,
      drafter: model.account,
      reviewer: model.claudeAccount,
    };
    const run_id = 'run_host_bound';
    const invocations = [
      { ...requested(model.account), invocation_id: 'openai-turn' },
      { ...requested(model.claudeAccount), invocation_id: 'claude-turn' },
    ];
    const action = { kind: 'spawn_subagents', purpose: 'review', batch_id: 'provider-batch', invocations };
    const failed = { kind: 'failed', step: 'fixture', reason: 'end of fixture' };
    let submitted: unknown;
    host.authorize = model.dispatcher.authorize;
    host.invoke = model.dispatcher.invoke;
    host.call = async (tool, args) => {
      if (tool === 'start_pipeline') return JSON.stringify({ run_id });
      if (tool === 'submit_action_result') {
        assert.equal(submitted, undefined);
        submitted = args['result'];
        return JSON.stringify({ run_id });
      }
      assert.equal(tool, 'get_pipeline_state');
      return JSON.stringify({
        run_id,
        action: submitted ? failed : action,
        __page: { offset: 0, count: submitted ? 0 : 2, total: submitted ? 0 : 2, next_offset: null },
      });
    };
    await driveSpec(host, config, false);
    const accepted = kind === 'both ready';
    const receipts = accepted
      ? [
          {
            invocation_id: 'openai-turn',
            raw_text: 'OpenAI response',
            model_receipt: { ...model.account.route, session_id: 'resp_openai_42' },
          },
          {
            invocation_id: 'claude-turn',
            raw_text: 'Claude response',
            model_receipt: { ...model.claudeAccount.route, session_id: 'claude-42' },
          },
        ]
      : invocations.map(({ invocation_id }) => ({ invocation_id, error: 'SPEC_ACCOUNT_OR_QUOTA_REFUSED' }));
    assert.deepEqual(submitted, {
      kind: 'subagent_batch_result',
      batch_id: 'provider-batch',
      responses: receipts,
    });
    const entry = host.load()!.history.find((record) => record.action.kind === 'spawn_subagents')!;
    assert.equal(entry.reservations.length, accepted ? 2 : 0);
    assert.equal(entry.receipts.length, accepted ? 2 : 0);
    assert.deepEqual(model.calls(), {
      session: accepted ? 1 : 0,
      upstream: accepted ? 1 : 0,
      claude: accepted ? 1 : 0,
    });
  },
);
