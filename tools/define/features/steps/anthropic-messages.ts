import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { mock } from 'node:test';
import { Then } from '@cucumber/cucumber';
import type { SpecAccount, SpecInvocation } from '@architect-os/contracts';
import { driveHostedDefine } from '../../src/application/drive-spec.js';
import { anthropicMessages } from '../../src/infrastructure/anthropic-messages.js';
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
const settings = { account: role.account, limitSeconds: 13 };
const token = '!synthetic-credential~';
const options = { ...settings, accessToken: async () => token };
function observe(codes: string[]) {
  return { ...settings, onRefusal: (reason: string) => codes.push(reason) };
}
const capacity = { type: 'model', id: route.model, max_tokens: 7 };
const catalogue = 'https://api.anthropic.com/v1/models/';
function events({ content, usage, stop_reason, ...header }: typeof reply) {
  return [
    { type: 'message_start', message: { ...header, content: [] } },
    { type: 'ping' },
    ...content.flatMap((block, index) => [
      {
        type: 'content_block_start',
        index,
        content_block: block.type === 'text' ? { type: 'text', text: block.text!.slice(0, 1) } : block,
      },
      ...(block.type === 'text'
        ? [{ type: 'content_block_delta', index, delta: { type: 'text_delta', text: block.text!.slice(1) } }]
        : []),
      ...(block.type === 'thinking'
        ? [
            { type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: token } },
            { type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: token } },
          ]
        : []),
      { type: 'content_block_stop', index },
    ]),
    { type: 'message_delta', delta: { stop_reason }, usage },
    { type: 'message_stop' },
  ];
}
function stream(items: { type: string }[], fault?: string) {
  const prefix = fault === 'malformed field' ? 'invalid: field\n' : '';
  return new Response(
    prefix +
      items
        .map(
          (item) =>
            'event: ' +
            item.type +
            '\ndata: ' +
            JSON.stringify(fault === 'mismatched event' && item.type === 'ping' ? { type: 'error' } : item) +
            '\n\n',
        )
        .join(''),
  );
}
const serve = async (url: Parameters<typeof fetch>[0]) =>
  url === catalogue + route.model ? Response.json(capacity) : stream(events(reply));

const reply = {
  type: 'message',
  role: 'assistant',
  id: 'msg_abc',
  model: route.model,
  stop_reason: 'end_turn',
  usage: { output_tokens: capacity.max_tokens },
  content: [
    { type: 'thinking', thinking: 'private' },
    { type: 'text', text: ' A ' },
    { type: 'redacted_thinking', data: 'private' },
    { type: 'text', text: 'B\n' },
  ],
};

Then(
  'a hosted turn for {string} with {string} effort returns the assistant text and its receipt',
  async (invocation_id: string, effort: string) => {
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
        if (url === catalogue + route.model) {
          calls.push({ url, ...init });
          return Response.json(capacity);
        }
        calls.push({ url, ...init, body: JSON.parse(String(init?.body)) });
        return stream(events(reply));
      },
    );
    assert.equal(model.billing, 'federated');
    assert.equal(await model.authorize(role), true);
    const request = { ...turn, invocation_id };
    const reader = mock.method(Readable, 'fromWeb');
    try {
      assert.deepEqual(
        await model.invoke(effort === 'none' ? request : { ...request, effort: 'high' }, role),
        {
          text: ' A B\n',
          route,
          billing: role.billing,
          account: role.account,
          session_id: reply.id,
        },
      );
      assert.ok(deadline instanceof AbortSignal);
      assert.deepEqual(
        reader.mock.calls.map((c) => c.arguments[1]),
        [{ signal: deadline }, { signal: deadline }],
      );
    } finally {
      reader.mock.restore();
    }
    assert.deepEqual(calls, [
      {
        url: catalogue + route.model,
        method: 'GET',
        redirect: 'error',
        signal: deadline,
        headers: { authorization: 'Bearer ' + token, 'anthropic-version': '2026-10-21' },
      },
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
          stream: true,
          system:
            readFileSync(new URL('../../../../packages/sandbox/prompts/spec.md', import.meta.url), 'utf8') +
            (invocation_id === 'section_generate_testing'
              ? '\nKeep this section within the character allowance in the request. Keep the requested structure, sources, identifiers, acceptance links and verification details. Refer to earlier requirements by ID. State each item once. For areas outside the change, briefly explain why they are unaffected. Do not invent extra work or reproduce whole files.'
              : ''),
          messages: [{ role: 'user', content: turn.prompt }],
          max_tokens: capacity.max_tokens,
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
    serve,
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

Then('the hosted dispatcher checks the operator deadline', () => {
  for (const change of [
    { account: ' ' },
    { limitSeconds: 2147484 },
    ...[0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1].flatMap((value) => [{ limitSeconds: value }]),
  ])
    assert.throws(() => anthropicMessages({ ...options, ...change }), {
      message: 'SPEC_MESSAGES_SETTINGS_INVALID',
    });
  anthropicMessages({ ...options, limitSeconds: 2147483 });
  anthropicMessages({ ...options, limitSeconds: 1 });
});

Then('the Messages request obeys the Spec byte limit', async () => {
  const descriptor = JSON.parse(
    readFileSync(new URL('../../../../packages/sandbox/spec.json', import.meta.url), 'utf8'),
  );
  const bound: number = descriptor.authProxy.policy.maxBodyBytes;
  const codes: string[] = [];
  let issuances = 0;
  const model = anthropicMessages(
    {
      ...observe(codes),
      async accessToken() {
        issuances++;
        return token;
      },
    },
    serve,
  );
  // Exercise the configured boundary without allocating a 64 MiB request for every mutation.
  let measured = bound;
  let extra = 0;
  const byteLength = Buffer.byteLength;
  const meter = mock.method(Buffer, 'byteLength', (...args: Parameters<typeof byteLength>) =>
    typeof args[0] === 'string' && args[0].includes(turn.prompt)
      ? measured + (args[0].includes('"max_tokens"') ? extra : 0)
      : byteLength(...args),
  );
  try {
    await model.invoke(turn, role);
    extra++;
    await assert.rejects(model.invoke(turn, role), { message: 'SPEC_MESSAGE_REFUSED' });
    measured++;
    await assert.rejects(model.invoke(turn, role), { message: 'SPEC_REQUEST_TOO_LARGE' });
    assert.equal(issuances, 2);
    assert.deepEqual(codes, ['request_size', 'request_size']);
    const silent = anthropicMessages(options, serve);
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
        return stream(events(reply));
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
  const denied = anthropicMessages(options, async () => new Response(token, { status: 401 }));
  await assert.rejects(denied.invoke(turn, role), { message: 'SPEC_MESSAGE_REFUSED' });
  const events: string[] = [];
  const silent = anthropicMessages(options, async (url) =>
    url === catalogue + route.model
      ? Response.json(capacity)
      : new Response(rejectedBody(events, false), { status: 400 }),
  );
  await assert.rejects(silent.invoke(turn, role), { message: 'SPEC_MESSAGE_REFUSED' });
  assert.deepEqual(events, ['cancel']);
});

Then('a rate limit is reported even if cancelling the body reaches the deadline', async () => {
  const controller = new AbortController();
  const timer = mock.method(AbortSignal, 'timeout', () => controller.signal);
  const codes: string[] = [];
  try {
    const model = anthropicMessages({ ...options, ...observe(codes) }, async (url) => {
      if (url === catalogue + route.model) return Response.json(capacity);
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
  'excess usage': { usage: { output_tokens: capacity.max_tokens + 1 } },
  truncation: { stop_reason: 'max_tokens' },
  refusal: { stop_reason: 'refusal' },
  'unknown stop': { stop_reason: token },
  'missing stop': { stop_reason: undefined },
  'null stop': { stop_reason: null },
  'tool block': { content: [...reply.content, { type: 'tool_use' }] },
  'empty content': { content: [] },
  'blank text': { content: [{ type: 'text', text: '  ' }] },
};
Then('a Messages bad request with {string} reports only {string}', async (detail: string, code: string) => {
  const codes: string[] = [];
  const calls: unknown[] = [];
  const controller = new AbortController();
  const timer = mock.method(AbortSignal, 'timeout', () => controller.signal);
  const prefixes: Record<string, string> = {
    organization: 'You have reached your specified API usage limits.',
    workspace: 'You have reached your specified workspace API usage limits.',
    credit: 'Your credit balance is too low to access the Anthropic API.',
    'long prompt': 'prompt is too long: ',
    'quoted reason': 'unknown value: prompt is too long',
    oversized: 'prompt is too long: ' + 'x'.repeat(65536),
  };
  try {
    const model = anthropicMessages({ ...options, ...observe(codes) }, async (url) => {
      calls.push(url);
      if (url === catalogue + route.model) return Response.json(capacity);
      const init = { status: 400 };
      if (detail === 'missing body') return new Response(null, init);
      if (detail === 'invalid JSON') return new Response(token, init);
      if (detail === 'deadline' || detail === 'broken stream') {
        return new Response(
          new ReadableStream(
            {
              pull(stream) {
                if (detail === 'broken stream') return stream.error(Error(token));
                const late = { type: 'error', error: { type: 'invalid_request_error', message: token } };
                stream.enqueue(Buffer.from(JSON.stringify(late)));
                controller.abort();
                stream.close();
              },
            },
            { highWaterMark: 0 },
          ),
          init,
        );
      }
      return Response.json(
        {
          type: detail === 'wrong envelope' ? token : 'error',
          error: {
            type: detail === 'wrong type' ? token : 'invalid_request_error',
            message: detail === 'missing text' ? undefined : (prefixes[detail] ?? '') + token,
          },
          request_id: token,
        },
        init,
      );
    });
    await assert.rejects(model.invoke(turn, role), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, 'SPEC_MESSAGE_REFUSED');
      assert.equal(error.cause, undefined);
      return true;
    });
    assert.deepEqual(calls, [catalogue + route.model, 'https://api.anthropic.com/v1/messages']);
    assert.deepEqual(codes, [code]);
    assert.equal(controller.signal.aborted, detail === 'deadline');
  } finally {
    timer.mock.restore();
  }
});

// With no prefetch, a pull is a read by the consumer. Both reading and cancelling set bodyUsed.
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
    const bodyEvents: string[] = [];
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
      async (url) => {
        if (url === catalogue + route.model) return Response.json(capacity);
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
        if (fault === 'malformed JSON') return new Response('event: message_start\ndata: ' + token + '\n\n');
        if (status) return new Response(rejectedBody(bodyEvents, fault === 'cancel error'), { status });
        const items = events({ ...reply, ...overrides[fault] });
        if (fault === 'no start') items.shift();
        if (fault === 'no block start') items.splice(2, 1);
        if (fault === 'no block stop')
          items.splice(
            items.findIndex((i) => i.type === 'content_block_stop'),
            1,
          );
        if (fault === 'wrong index') Object.assign(items[2]!, { index: 1 });
        if (fault === 'no final delta') items.splice(-2, 1);
        if (fault === 'no message stop') items.pop();
        if (fault === 'duplicate stop') items.push({ type: 'message_stop' });
        if (fault === 'stream error') items.splice(-1, 0, { type: 'error' });
        if (fault === 'wrong start') items[0]!.type = 'error';
        if (fault === 'wrong block start') items[2]!.type = 'error';
        if (fault === 'wrong delta event') items[3]!.type = 'error';
        if (fault === 'wrong thought type') Object.assign(items[3]!, { delta: { type: 'text_delta' } });
        if (fault === 'open final block') items.splice(-3, 1);
        if (fault === 'late delta') items.splice(-1, 0, items.at(-2)!);
        if (fault === 'redacted delta') {
          const redacted = items.findIndex(
            (i) => 'content_block' in i && i.content_block?.type === 'redacted_thinking',
          );
          items.splice(redacted + 1, 0, { ...items[3]!, index: 2 } as (typeof items)[number]);
        }
        return stream(items, fault);
      },
    );
    // The public refusal also sanitizes a decoder's TypeError. Observe its boundary before that catch.
    const reader = missing ? mock.method(Readable, 'fromWeb') : undefined;
    try {
      await assert.rejects(model.invoke(turn, role), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, 'SPEC_MESSAGE_REFUSED');
        assert.equal(error.cause, undefined);
        assert.deepEqual(Object.keys(error), []);
        return true;
      });
      if (reader) assert.equal(reader.mock.callCount(), 1); // Only the Models response.
    } finally {
      reader?.mock.restore();
    }
    assert.equal(requests, count);
    assert.equal(issuances, 1);
    assert.deepEqual(bodyEvents, status && !missing ? [status === 400 ? 'read' : 'cancel'] : []);
    assert.deepEqual(codes, [reason]);
  },
);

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
  const model = anthropicMessages({ ...options, ...observe(codes) }, async (url) => {
    if (url === catalogue + route.model) return Response.json(capacity);
    requests++;
    return outcome === 'served' ? stream(events(reply)) : new Response(token, { status: 401 });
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

Then(
  'repeated planning turns use the selected model capacity and accept complete replies above the old allowance',
  async () => {
    const lookups: string[] = [];
    const turns: number[] = [];
    const limits = new Map([
      [route.model, 8193],
      ['fixture-reviewer', 16385],
    ]);
    const model = anthropicMessages(options, async (url, init) => {
      if (init?.method === 'GET') {
        const id = String(url).slice(catalogue.length);
        lookups.push(id);
        return Response.json({ ...capacity, id, max_tokens: limits.get(id) });
      }
      const sent = JSON.parse(String(init?.body));
      turns.push(sent.max_tokens);
      const items: { type: string; delta?: object; usage?: object }[] = events({
        ...reply,
        model: sent.model,
        usage: { output_tokens: limits.get(sent.model)! },
      });
      items.splice(-2, 0, {
        type: 'message_delta',
        delta: { stop_reason: null },
        usage: { output_tokens: 1 },
      });
      return stream(items);
    });
    for (const id of [route.model, 'fixture-reviewer', route.model]) {
      const selected = { ...route, model: id };
      const result = await model.invoke(
        { ...turn, model: id, model_route: selected },
        { ...role, route: selected },
      );
      assert.equal(result.text, ' A B\n');
    }
    assert.deepEqual(lookups, [route.model, 'fixture-reviewer']);
    assert.deepEqual(turns, [8193, 16385, 8193]);
  },
);
Then(
  'model metadata with {string} prevents generation with {string}',
  async (fault: string, reason: string) => {
    const changes: Record<string, object> = {
      'wrong type': { type: 'other' },
      'other model': { id: 'other' },
      missing: { max_tokens: undefined },
      null: { max_tokens: null },
      zero: { max_tokens: 0 },
      negative: { max_tokens: -1 },
      fractional: { max_tokens: 1.2 },
      unsafe: { max_tokens: Number.MAX_SAFE_INTEGER + 1 },
    };
    const urls: unknown[] = [];
    const codes: string[] = [];
    const model = anthropicMessages({ ...options, ...observe(codes) }, async (url) => {
      urls.push(url);
      if (fault === 'unavailable') return new Response(token, { status: 403 });
      if (fault === 'bad lookup') return new Response(token, { status: 400 });
      if (fault === 'no body') return new Response(null);
      if (fault === 'invalid JSON') return new Response(token);
      return Response.json({ ...capacity, ...changes[fault] });
    });
    await assert.rejects(model.invoke(turn, role), { message: 'SPEC_MESSAGE_REFUSED' });
    assert.deepEqual(urls, [catalogue + route.model]);
    assert.deepEqual(codes, [reason]);
  },
);
