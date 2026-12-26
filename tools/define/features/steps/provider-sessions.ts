import assert from 'node:assert/strict';
import { Then } from '@cucumber/cucumber';
import { responsesText } from '@architect-os/sandbox';
import type { SpecAccount, SpecInvocation } from '@architect-os/contracts';
import { recordedAnswers } from '../../src/infrastructure/in-memory-dispatcher.js';
import { openaiSessions } from '../../src/infrastructure/openai-sessions.js';
import { providerSessions } from '../../src/infrastructure/provider-sessions.js';
import { planningCost } from '../../src/domain/planning-cost.js';
import { loadPricing } from '../../src/infrastructure/pricing.js';
import { driveSpec } from '../../src/application/drive-spec.js';
import { fixture as specFixture } from './spec-host-recovery.js';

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
      model === 'gpt-6.2-sol' && seconds === 900 && kind !== 'missing credential',
    async answer(model: string, prompt: string, seconds: number, effort?: SpecInvocation['effort']) {
      sessionCalls++;
      assert.equal(prompt, 'Bounded requirement');
      assert.equal(seconds, 900);
      assert.equal(effort, 'high');
      if (kind === 'wrong native model') return { model: 'other', text: 'x', session_id: 'resp_ok' };
      if (kind === 'wrong native id') return { model, text: 'x', session_id: 'invented' };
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
    openai: openaiSessions(session)(900),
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
    await assert.rejects(f.dispatcher.invoke(invocation, account));
    assert.deepEqual(f.calls(), { session, upstream: kind === 'upstream refused' ? 1 : 0, claude: 0 });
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

Then(
  'the Spec driver records a provider batch with {string} through the actual adapters',
  async (kind: string) => {
    const model = fixture(kind);
    const { host, config: original } = specFixture();
    const config = {
      ...original,
      drafter: model.account,
      reviewer: model.claudeAccount,
      session_limit_seconds: 900,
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
