import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { mock } from 'node:test';
import { Then } from '@cucumber/cucumber';
import type { SpecAccount, SpecInvocation } from '@architect-os/contracts';
import { driveHostedDefine } from '../../src/application/drive-spec.js';
import {
  anthropicMessages,
  type AnthropicMessagesOptions,
} from '../../src/infrastructure/anthropic-messages.js';
import { fixture } from './spec-host-recovery.js';

const route = { provider: 'anthropic', model: 'fixture-author' } as const;
const role: SpecAccount = { route, account: 'spec-ci', billing: 'federated', quota: 1 };
const turn: SpecInvocation = {
  invocation_id: 'draft',
  subagent_type: 'architect',
  description: 'Draft',
  prompt: 'Draft as JSON.',
  model_route: route,
  model: route.model,
  isolation: 'none',
};
const settings = { account: role.account, limitSeconds: 13, maxTokens: 7 };
const token = '!synthetic-credential~';
const options = { ...settings, accessToken: async () => token };
const context = { role: 'generation', purpose: 'draft', batch: 0, index: 0 } as const;

function audit(events: unknown[]): NonNullable<AnthropicMessagesOptions['beginTurn']> {
  return (turn) => {
    events.push(turn);
    return {
      sent: () => events.push('sent'),
      usage: (decoded) => events.push({ usage: (decoded as { usage?: unknown }).usage }),
      finish: (reason) => events.push({ finished: reason }),
    };
  };
}

Then('a hosted turn without audit coordinates cannot spend a token', async () => {
  const events: unknown[] = [];
  const model = anthropicMessages(
    { ...options, beginTurn: audit(events), accessToken: async () => assert.fail('unexpected credential') },
    async () => assert.fail('unexpected request'),
  );
  await assert.rejects(model.invoke(turn, role), { message: 'SPEC_TURN_CONTEXT_REQUIRED' });
  assert.deepEqual(events, []);
});

function observe(codes: string[]) {
  return { ...settings, onRefusal: (reason: string) => codes.push(reason) };
}
const reply = {
  type: 'message',
  role: 'assistant',
  id: 'msg_abc',
  model: route.model,
  stop_reason: 'end_turn',
  usage: { output_tokens: settings.maxTokens },
  content: [
    { type: 'thinking', thinking: 'private' },
    { type: 'text', text: ' A ' },
    { type: 'redacted_thinking', data: 'private' },
    { type: 'text', text: 'B\n' },
  ],
};

Then(
  'a hosted turn with {string} effort returns the assistant text and its receipt',
  async (effort: string) => {
    const calls: unknown[] = [];
    let deadline: AbortSignal | undefined;
    const model = anthropicMessages(
      {
        ...settings,
        async accessToken(signal) {
          deadline = signal;
          return token;
        },
      },
      async (url, init) => {
        calls.push({ url, ...init, body: JSON.parse(String(init?.body)) });
        return Response.json(reply);
      },
    );
    assert.equal(model.billing, 'federated');
    assert.equal(await model.authorize(role), true);
    assert.deepEqual(await model.invoke(effort === 'none' ? turn : { ...turn, effort: 'high' }, role), {
      text: ' A B\n',
      route,
      billing: role.billing,
      account: role.account,
      session_id: reply.id,
    });
    assert.ok(deadline instanceof AbortSignal);
    assert.deepEqual(calls, [
      {
        url: 'https://api.anthropic.com/v1/messages',
        method: 'POST',
        redirect: 'error',
        signal: deadline,
        headers: {
          authorization: 'Bearer ' + token,
          'anthropic-version': '2026-10-21',
          'content-type': 'application/json',
        },
        body: {
          model: route.model,
          system: readFileSync(
            new URL('../../../../packages/sandbox/prompts/spec.md', import.meta.url),
            'utf8',
          ),
          messages: [{ role: 'user', content: turn.prompt }],
          max_tokens: settings.maxTokens,
          ...(effort === 'none' ? {} : { output_config: { effort } }),
        },
      },
    ]);
  },
);

Then('an unauthorized hosted turn never reaches the token issuer', async () => {
  let attempts = 0;
  const model = anthropicMessages(
    {
      ...settings,
      accessToken: async () => {
        attempts++;
        return token;
      },
    },
    async () => Response.json(reply),
  );
  const other = { ...route, provider: 'openai' as const };
  const error = { message: 'SPEC_MESSAGES_ROUTE_REFUSED' };
  const denied: SpecAccount[] = [
    { ...role, account: 'other' },
    { ...role, billing: 'api-key' },
    { ...role, route: other },
  ];
  for (const account of denied) {
    assert.equal(await model.authorize(account), false);
    await assert.rejects(model.invoke({ ...turn, model_route: account.route }, account), error);
  }
  for (const change of [
    { model: 'other' },
    { model_route: other },
    { model_route: { ...route, model: 'other' } },
  ])
    await assert.rejects(model.invoke({ ...turn, ...change }, role), error);
  assert.equal(attempts, 0);
});

Then('the hosted dispatcher checks both operator limits', () => {
  for (const change of [
    { account: ' ' },
    { limitSeconds: 2147484 },
    ...[0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1].flatMap((value) => [
      { maxTokens: value },
      { limitSeconds: value },
    ]),
  ])
    assert.throws(() => anthropicMessages({ ...options, ...change }), {
      message: 'SPEC_MESSAGES_SETTINGS_INVALID',
    });
  anthropicMessages({ ...options, limitSeconds: 2147483, maxTokens: 1 });
  anthropicMessages({ ...options, limitSeconds: 1 });
});

Then('the Messages request obeys the Spec byte limit', async () => {
  const descriptor = JSON.parse(
    readFileSync(new URL('../../../../packages/sandbox/spec.json', import.meta.url), 'utf8'),
  );
  const bound: number = descriptor.authProxy.policy.maxBodyBytes;
  const codes: string[] = [];
  const events: unknown[] = [];
  let issuances = 0;
  const model = anthropicMessages(
    {
      ...observe(codes),
      beginTurn: audit(events),
      async accessToken() {
        issuances++;
        return token;
      },
    },
    async () => Response.json(reply),
  );
  // Exercise the configured boundary without allocating a 64 MiB request for every mutation.
  let measured = bound;
  const byteLength = Buffer.byteLength;
  const meter = mock.method(Buffer, 'byteLength', (...args: Parameters<typeof byteLength>) =>
    typeof args[0] === 'string' && args[0].includes(turn.prompt) ? measured : byteLength(...args),
  );
  try {
    await model.invoke(turn, role, context);
    measured++;
    await assert.rejects(model.invoke(turn, role, context), { message: 'SPEC_REQUEST_TOO_LARGE' });
    assert.equal(issuances, 1);
    assert.deepEqual(codes, ['request_size']);
    assert.deepEqual(events, [
      { ...context, model: route.model },
      'sent',
      { usage: reply.usage },
      { finished: undefined },
      { ...context, model: route.model },
      { finished: 'request_size' },
    ]);
    const silent = anthropicMessages(options, async () => Response.json(reply));
    await assert.rejects(silent.invoke(turn, role), { message: 'SPEC_REQUEST_TOO_LARGE' });
  } finally {
    meter.mock.restore();
  }
});

Then('expiry during token acquisition prevents the Messages request', async () => {
  const controller = new AbortController();
  const timer = mock.method(AbortSignal, 'timeout', () => controller.signal);
  let requests = 0;
  let received: AbortSignal | undefined;
  const codes: string[] = [];
  try {
    const model = anthropicMessages(
      {
        ...observe(codes),
        async accessToken(signal) {
          received = signal;
          controller.abort();
          return token;
        },
      },
      async () => {
        requests++;
        return Response.json(reply);
      },
    );
    await assert.rejects(model.invoke(turn, role), { message: 'SPEC_MESSAGE_REFUSED' });
    assert.deepEqual(
      timer.mock.calls.map((call) => call.arguments),
      [[13000]],
    );
    assert.equal(received, controller.signal);
    assert.equal(requests, 0);
    assert.deepEqual(codes, ['deadline']);
  } finally {
    timer.mock.restore();
  }
});

Then('an unobserved rejection exposes only the Messages refusal', async () => {
  const silent = anthropicMessages(options, async () => new Response(token, { status: 401 }));
  await assert.rejects(silent.invoke(turn, role), { message: 'SPEC_MESSAGE_REFUSED' });
});

Then('a rate limit is reported even if cancelling the body reaches the deadline', async () => {
  const controller = new AbortController();
  const timer = mock.method(AbortSignal, 'timeout', () => controller.signal);
  const codes: string[] = [];
  try {
    const model = anthropicMessages({ ...options, ...observe(codes) }, async () => {
      const stream = new ReadableStream(
        {
          pull(stream) {
            stream.error(Error(token));
          },
          cancel() {
            controller.abort();
            throw Error(token);
          },
        },
        { highWaterMark: 0 },
      );
      return new Response(stream, { status: 429 });
    });
    await assert.rejects(model.invoke(turn, role), { message: 'SPEC_MESSAGE_REFUSED' });
    assert.ok(controller.signal.aborted);
    assert.deepEqual(codes, ['http_429']);
  } finally {
    timer.mock.restore();
  }
});

const overrides: Record<string, object> = {
  'wrong type': { type: 'error' },
  'wrong role': { role: 'user' },
  'missing message ID': { id: undefined },
  'invalid message ID': { id: 'bad id' },
  'other model': { model: 'other' },
  'missing usage': { usage: null },
  'negative usage': { usage: { output_tokens: -1 } },
  'fractional usage': { usage: { output_tokens: 1.2 } },
  'excess usage': { usage: { output_tokens: settings.maxTokens + 1 } },
  truncation: { stop_reason: 'max_tokens' },
  refusal: { stop_reason: 'refusal' },
  'unknown stop': { stop_reason: token },
  'missing stop': { stop_reason: undefined },
  'null stop': { stop_reason: null },
  'tool block': { content: [...reply.content, { type: 'tool_use' }] },
  'empty content': { content: [] },
  'blank text': { content: [{ type: 'text', text: '  ' }] },
};
// With no prefetch, a pull is a read by the consumer. Even an otherwise valid Message on an
// unsuccessful HTTP response must be cancelled unread. Both reading and cancelling set bodyUsed.
function rejectedBody(events: string[], failCancel: boolean) {
  return new ReadableStream(
    {
      pull(controller) {
        events.push('read');
        controller.enqueue(Buffer.from(JSON.stringify(reply)));
        controller.close();
      },
      cancel() {
        events.push('cancel');
        if (failCancel) throw Error(token);
      },
    },
    { highWaterMark: 0 },
  );
}

Then(
  'a hosted turn with {string} is refused after {int} Messages requests as {string}',
  async (fault: string, count: number, reason: string) => {
    const codes: string[] = [];
    let requests = 0;
    let issuances = 0;
    const events: string[] = [];
    const observed: unknown[] = [];
    const missing = fault === 'missing body' || fault === 'missing error body';
    const status =
      new Map([
        ['unauthorized', 401],
        ['rate limit', 429],
        ['overloaded', 529],
        ['cancel error', 503],
        ['missing error body', 401],
      ]).get(fault) ?? (fault.startsWith('status ') ? Number(fault.slice(7)) : undefined);
    const model = anthropicMessages(
      {
        ...observe(codes),
        beginTurn: audit(observed),
        async accessToken() {
          issuances++;
          if (fault === 'issuer error') throw Error(token);
          if (fault === 'empty token') return '';
          if (fault === 'malformed token') return 'bad token';
          if (fault === 'token prefix') return ' ' + token;
          if (fault === 'token suffix') return token + ' ';
          if (fault === 'non-ASCII token') return 'é';
          return token;
        },
      },
      async () => {
        observed.push('fetch');
        requests++;
        if (fault === 'transport error') throw Error(token);
        if (fault === 'broken stream')
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.error(Error(token));
              },
            }),
          );
        if (missing) return new Response(null, { status });
        if (fault === 'malformed JSON') return new Response(token);
        if (status) return new Response(rejectedBody(events, fault === 'cancel error'), { status });
        return Response.json({ ...reply, ...overrides[fault] });
      },
    );
    // The public refusal also sanitizes a decoder's TypeError. Observe its boundary before that catch.
    const reader = missing ? mock.method(Readable, 'fromWeb') : undefined;
    try {
      await assert.rejects(model.invoke(turn, role, context), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, 'SPEC_MESSAGE_REFUSED');
        assert.equal(error.cause, undefined);
        assert.deepEqual(Object.keys(error), []);
        return true;
      });
      if (reader) assert.equal(reader.mock.callCount(), 0);
    } finally {
      reader?.mock.restore();
    }
    assert.equal(requests, count);
    assert.equal(issuances, 1);
    assert.deepEqual(events, status && !missing ? ['cancel'] : []);
    assert.deepEqual(codes, [reason]);
    assert.deepEqual(observed, [
      { ...context, model: route.model },
      ...(count ? ['sent', 'fetch'] : []),
      ...(Object.hasOwn(overrides, fault) ? [{ usage: { ...reply, ...overrides[fault] }.usage }] : []),
      { finished: reason },
    ]);
  },
);

Then('hosted usage distinguishes a repeated draft ID and two concurrent judges', async () => {
  const { config, host } = fixture();
  const accepted = {
    source_sha256: 'a'.repeat(64),
    feature_sha256: createHash('sha256').update(config.feature_description).digest('hex'),
  };
  config.intent_source = { path: '/private/intent.md', source_sha256: accepted.source_sha256 };
  config.prd_context = 'feature';
  host.verifyIntent = async () => accepted;
  config.drafter = { ...role, quota: 4 };
  const reviewer = { ...route, model: 'reviewer' };
  const panel = { ...route, model: 'panel' };
  config.reviewer = { ...config.drafter, route: reviewer };
  config.panel_reviewer = { ...config.drafter, route: panel };
  const batches = [
    [turn],
    [{ ...turn, prompt: 'Correct the section.' }],
    [reviewer, panel].map((model_route) => ({
      ...turn,
      model_route,
      model: model_route.model,
      invocation_id: model_route.model,
    })),
  ];
  const run_id = 'run_host_test';
  let submitted = 0;
  host.call = async (tool) => {
    if (tool === 'start_pipeline')
      return JSON.stringify({
        run_id,
        state_summary: { planning_stage: 'define', accepted_intent_v1: accepted },
      });
    if (tool === 'submit_action_result') {
      submitted++;
      return JSON.stringify({ run_id });
    }
    const invocations = batches[submitted];
    const count = invocations?.length ?? 0;
    const action = invocations
      ? {
          kind: 'spawn_subagents',
          purpose: count === 1 ? 'draft' : 'judge',
          batch_id: count === 1 ? 'draft' : 'verify',
          invocations,
        }
      : { kind: 'failed', step: 'verify', reason: 'end' };
    return JSON.stringify({ run_id, action, __page: { offset: 0, count, total: count, next_offset: null } });
  };
  const traces: unknown[][] = [];
  const model = anthropicMessages(
    {
      ...options,
      beginTurn(input) {
        const trace: unknown[] = [];
        traces.push(trace);
        return audit(trace)(input);
      },
    },
    async (_, init) => {
      const { model } = JSON.parse(String(init?.body));
      const output_tokens = model === 'panel' ? 4 : model === 'reviewer' ? 3 : submitted + 1;
      return Response.json({ ...reply, id: 'msg_' + output_tokens, model, usage: { output_tokens } });
    },
  );
  host.authorize = model.authorize;
  host.invoke = model.invoke;
  await driveHostedDefine(host, config);
  assert.equal(submitted, 3);
  const expected = [
    { ...context, model: route.model },
    { ...context, model: route.model, batch: 1 },
    { role: 'review', model: 'reviewer', purpose: 'judge', batch: 2, index: 0 },
    { role: 'panel', model: 'panel', purpose: 'judge', batch: 2, index: 1 },
  ];
  assert.deepEqual(
    traces,
    expected.map((turn, index) => [
      turn,
      'sent',
      { usage: { output_tokens: index + 1 } },
      { finished: undefined },
    ]),
  );
});

Then('the shared hosted account stops the reviewer after one {string} draft', async (outcome: string) => {
  const { config, host } = fixture();
  const accepted = {
    source_sha256: 'a'.repeat(64),
    feature_sha256: createHash('sha256').update(config.feature_description).digest('hex'),
  };
  config.intent_source = { path: '/private/intent.md', source_sha256: accepted.source_sha256 };
  config.prd_context = 'feature';
  config.drafter = role;
  config.reviewer = { ...role, route: { ...route, model: 'fixture-reviewer' } };
  host.verifyIntent = async () => accepted;
  let requests = 0;
  const codes: string[] = [];
  const events: unknown[] = [];
  const model = anthropicMessages({ ...options, ...observe(codes), beginTurn: audit(events) }, async () => {
    requests++;
    return outcome === 'served' ? Response.json(reply) : new Response(token, { status: 401 });
  });
  host.authorize = model.authorize;
  host.invoke = model.invoke;
  const results: unknown[] = [];
  const run_id = 'run_host_test';
  const end = { kind: 'failed', step: 'verify', reason: 'end' };
  host.call = async (tool, args) => {
    assert.ok(!JSON.stringify(args).includes(token));
    if (tool === 'start_pipeline')
      return JSON.stringify({
        run_id,
        state_summary: { planning_stage: 'define', accepted_intent_v1: accepted },
      });
    if (tool === 'submit_action_result') {
      results.push(args['result']);
      return JSON.stringify({ run_id });
    }
    const invocation =
      results.length === 0
        ? turn
        : {
            ...turn,
            invocation_id: 'review',
            model_route: config.reviewer.route,
            model: config.reviewer.route.model,
          };
    const action =
      results.length >= 2
        ? end
        : {
            kind: 'spawn_subagents',
            purpose: results.length === 0 ? 'draft' : 'judge',
            batch_id: invocation.invocation_id,
            invocations: [invocation],
          };
    return JSON.stringify({ run_id, action, __page: { offset: 0, count: 1, total: 1, next_offset: null } });
  };
  assert.deepEqual(await driveHostedDefine(host, config), {
    status: 'failed',
    run_id,
    action: end,
    activity: {
      last_batch: 'judge',
      reserved: 1,
      received: outcome === 'served' ? 1 : 0,
      account_refused: 1,
      receipt_refused: outcome === 'served' ? 0 : 1,
    },
  });
  assert.equal(requests, 1);
  assert.deepEqual(codes, outcome === 'served' ? [] : ['http_401']);
  assert.deepEqual(events, [
    { ...context, model: route.model },
    'sent',
    ...(outcome === 'served' ? [{ usage: reply.usage }] : []),
    { finished: outcome === 'served' ? undefined : 'http_401' },
  ]);
  const draft =
    outcome === 'served'
      ? { raw_text: ' A B\n', model_receipt: { ...route, session_id: reply.id } }
      : { error: 'SPEC_NATIVE_RECEIPT_REFUSED' };
  assert.deepEqual(results, [
    { kind: 'subagent_batch_result', batch_id: 'draft', responses: [{ invocation_id: 'draft', ...draft }] },
    {
      kind: 'subagent_batch_result',
      batch_id: 'review',
      responses: [{ invocation_id: 'review', error: 'SPEC_ACCOUNT_OR_QUOTA_REFUSED' }],
    },
  ]);
  assert.ok(!JSON.stringify(host.load()).includes(token));
});
