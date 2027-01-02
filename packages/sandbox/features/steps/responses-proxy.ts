import assert from 'node:assert/strict';
import { codexModels, LONGEST_TIMER_SECONDS } from '@architect-os/contracts';
import { Then } from '@cucumber/cucumber';
import { CutRequest } from '../../src/model-call.js';
import {
  eventTail,
  ResponsesProxy,
  type RelayRequest,
  type ResponseFailure,
  type ResponseReceipt,
} from '../../src/responses-proxy.js';

const [, SOL] = codexModels;
const model = SOL;
const body = () => ({
  model: model as string,
  store: false,
  stream: true,
  tools: [{ type: 'function', name: 'write' }],
  input: [{ role: 'user', content: 'edit' }],
});
const wire = (value: unknown) => 'data: ' + JSON.stringify(value) + '\r\n\r\n';
const terminal = (status: string, which: string = model, total = 5) =>
  wire({
    type: 'response.' + status,
    response: { model: which, status, usage: { input_tokens: 3, output_tokens: 2, total_tokens: total } },
  });
function fixture(kind = 'completed', other = 'other') {
  let sent = 0;
  const log: ResponseReceipt[] = [];
  const failures: ResponseFailure[] = [];
  const requests: Uint8Array[] = [];
  const responses: Buffer[] = [];
  const observed: Buffer[] = [];
  const starts: unknown[] = [];
  const account = 'fixture-host-only';
  const message =
    'event: provider.new-control\r\ndata: opaque-extension\r\n\r\n' +
    wire({ type: 'response.new_notification', value: 'α' }) +
    wire({ type: 'response.output_item.done', item: { type: 'function_call', call_id: 'c', name: 'write' } });
  const upstream: typeof fetch = async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.method, 'POST');
    assert.deepEqual(
      { ...init?.headers },
      {
        'accept-encoding': 'identity',
        'content-type': 'application/json',
        accept: 'text/event-stream',
        authorization: 'Bearer ' + account,
        'x-codex-turn-state': 'opaque',
      },
    );
    sent++;
    if (kind === 'network failure') throw Error(account);
    if (kind === 'bodyless refusal') return new Response(null, { status: 403 });
    if (kind === 'invalid HTTP status')
      return Object.defineProperty(new Response(null), 'status', { value: NaN });
    if (kind === 'cut before the answer') throw new CutRequest(7);
    requests.push(init!.body as Uint8Array);
    if (kind === 'rate limit') return new Response(account, { status: 429 });
    if (kind === 'named error' || kind === 'anonymous error')
      return new Response(
        kind === 'named error'
          ? 'event: error\ndata: ' + account + '\n\n'
          : wire({ type: 'error', message: account }),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    const bytes = Buffer.from(
      message +
        (kind === 'cut'
          ? 'data: {'
          : terminal(
              ['incomplete', 'failed'].includes(kind) ? kind : 'completed',
              kind === 'wrong model' ? other : model,
              kind === 'invalid usage' ? 99 : 5,
            )),
    );
    responses.push(bytes);
    return new Response(
      new ReadableStream({
        start(s) {
          if (kind === 'cut in the answer') return s.error(new CutRequest(7));
          for (const byte of bytes) s.enqueue(Uint8Array.of(byte));
          s.close();
        },
      }),
      {
        status: kind === 'http error' ? 403 : 200,
        headers: {
          'content-type': kind === 'wrong type' ? 'application/json' : 'text/event-stream',
          'set-cookie': 'private',
          'openai-organization': 'account',
          'x-codex-safety-buffering-enabled': 'true',
        },
      },
    );
  };
  const budget = {
    seconds: 5,
    bytes: kind === 'output excess' ? 220 : 10000,
    tokens: kind === 'token excess' ? 4 : 10,
    requests: 2,
  };
  const proxy = new ResponsesProxy(
    model,
    budget,
    async () => {
      if (kind === 'account failure') throw Error(account);
      return account;
    },
    (r, failure) => {
      log.push(r);
      if (failure) failures.push(failure);
    },
    upstream,
  );
  const request: RelayRequest = {
    method: 'POST',
    path: '/v1/responses',
    token: proxy.token,
    headers: { cookie: 'guest', authorization: 'guest', host: 'guest', 'x-codex-turn-state': 'opaque' },
    body: Buffer.from(JSON.stringify(body(), null, 2)),
  };
  const downstream = {
    start: async (status: number, headers: Record<string, string>) => {
      if (kind === 'client start') throw Error(account);
      starts.push({ status, headers });
    },
    write: async (bytes: Uint8Array) => {
      if (kind === 'client write') throw Error(account);
      observed.push(Buffer.from(bytes));
    },
  };
  return {
    requests,
    responses,
    observed,
    starts,
    proxy,
    request,
    downstream,
    log,
    failures,
    sent: () => sent,
  };
}
Then('the stream verifier keeps at most four trailing characters across every split', () => {
  const record = 'data: example\r\n\r\n';
  for (let split = 0; split <= record.length; split++) {
    const first = eventTail(undefined, record.slice(0, split));
    assert.equal(first, record.slice(0, split).slice(-4));
    assert.equal(eventTail(first, record.slice(split)), '\r\n\r\n');
  }
});

Then('the response log identifies a transport timeout without an HTTP status', async () => {
  const timer = new AbortController();
  const timeout = mock.method(AbortSignal, 'timeout', () => timer.signal);
  const failures: ResponseFailure[] = [];
  try {
    const f = fixture();
    f.proxy.revoke();
    const proxy = new ResponsesProxy(
      model,
      { requests: 1, seconds: 1, bytes: f.request.body.length },
      async () => 'fixture',
      (_, failure) => failures.push(failure!),
      async () => {
        timer.abort();
        throw new CutRequest();
      },
    );
    await assert.rejects(proxy.relay({ ...f.request, token: proxy.token }, f.downstream), CutRequest);
    assert.deepEqual(failures, [{ stage: 'transport', stop: 'timeout' }]);
  } finally {
    timeout.mock.restore();
  }
});

Then('the host relays two native Responses requests byte for byte', async function () {
  const f = fixture();
  const r1 = await f.proxy.relay(f.request, f.downstream);
  const second = Buffer.from(
    JSON.stringify(
      { ...body(), input: [{ type: 'function_call_output', call_id: 'c', output: 'file written' }] },
      null,
      3,
    ),
  );
  const r2 = await f.proxy.relay({ ...f.request, body: second }, f.downstream);
  const expected = { model, request: 1, terminal: 'completed', inputTokens: 3, outputTokens: 2 };
  assert.deepEqual(r1, expected);
  assert.deepEqual(r2, { ...expected, request: 2 });
  assert.deepEqual(f.log, [r1, r2]);
  assert.deepEqual(f.failures, []);
  assert.deepEqual(
    f.requests.map((b) => Buffer.from(b)),
    [f.request.body, second],
  );
  assert.deepEqual(Buffer.concat(f.observed), Buffer.concat(f.responses));
  assert.deepEqual(
    f.starts,
    Array(2).fill({
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'x-codex-safety-buffering-enabled': 'true' },
    }),
  );
  await assert.rejects(f.proxy.relay(f.request, f.downstream), { message: 'RESPONSES_BUDGET' });
  assert.equal(f.sent(), 2);
  f.proxy.revoke();
});
Then(
  'only the host sees the failure at {string} with HTTP status {string} for {string}',
  async (stage: string, status: string, kind: string) => {
    const f = fixture(kind, 'private-model');
    const run = () => f.proxy.relay(f.request, f.downstream);
    await assert.rejects(run());
    await assert.rejects(run(), { message: 'RESPONSES_TOKEN' });
    assert.equal(f.sent(), kind === 'account failure' ? 0 : 1);
    assert.deepEqual(f.failures, [
      {
        stage,
        ...(status && { status: Number(status) }),
        ...(kind === 'wrong type' && { envelope: 'json' }),
      },
    ]);
    assert.deepEqual(f.log, [
      kind === 'token excess'
        ? { model, request: 1, terminal: 'completed', inputTokens: 3, outputTokens: 2 }
        : { model, request: 1, terminal: 'interrupted', inputTokens: null, outputTokens: null },
    ]);
  },
);
Then('the Responses proxy rejects {string} before upstream access', async function (kind: string) {
  const f = fixture();
  const r = f.request;
  const value = body();
  switch (kind) {
    case 'wrong method':
      r.method = 'GET';
      break;
    case 'wrong route':
      r.path += '?url=other';
      break;
    case 'wrong token':
      r.token = 'incorrect';
      break;
    case 'other run': {
      const other = fixture();
      r.token = other.proxy.token;
      other.proxy.revoke();
      break;
    }
    case 'revoked run':
      f.proxy.revoke();
      break;
    case 'other model':
      value.model = 'another';
      break;
    case 'duplicate model':
      r.body = Buffer.from('{"model":"other",' + JSON.stringify(value).slice(1));
      break;
    case 'store true':
      value.store = true;
      break;
    case 'stream false':
      value.stream = false;
      break;
    case 'hosted tool':
      value.tools[0]!.type = 'web_search';
      break;
    case 'hosted input tool':
      r.body = Buffer.from(
        JSON.stringify({ ...value, input: [{ type: 'additional_tools', tools: [{ type: 'mcp' }] }] }),
      );
      break;
    case 'bytes':
      r.body = Buffer.alloc(10001);
      break;
    default:
      assert.fail();
  }
  if (['other model', 'store true', 'stream false', 'hosted tool'].includes(kind))
    r.body = Buffer.from(JSON.stringify(value));
  await assert.rejects(f.proxy.relay(r, f.downstream), /^Error: RESPONSES_/);
  assert.equal(f.sent(), 0);
  assert.deepEqual(f.starts, []);
  assert.deepEqual(f.log, []);
  f.proxy.revoke();
});
Then(
  'the host records {string} as {string} and refuses another dispatch',
  async function (kind: string, result: string) {
    const f = fixture(kind);
    const run = () => f.proxy.relay(f.request, f.downstream);
    const refused = /^[A-Z]/.test(result);
    if (refused) await assert.rejects(run(), { message: result });
    else assert.equal((await run()).terminal, result);
    assert.equal(f.log.length, 1);
    assert.equal(
      f.log[0]!.terminal,
      kind === 'token excess' ? 'completed' : refused ? 'interrupted' : result,
    );
    await assert.rejects(run(), { message: 'RESPONSES_TOKEN' });
    assert.equal(f.sent(), 1);
  },
);

Then(
  'an answer for the model {string} is refused and shows {string}',
  async function (received: string, shown: string) {
    const f = fixture('wrong model', received);
    await assert.rejects(f.proxy.relay(f.request, f.downstream), {
      message: 'RESPONSES_MODEL',
      received: shown || undefined,
    });
  },
);

Then(
  'a request {string} keeps its own name, and its receipt says that nothing was observed',
  async (kind) => {
    const f = fixture(kind);
    await assert.rejects(f.proxy.relay(f.request, f.downstream), (error) => {
      assert.ok(error instanceof CutRequest);
      assert.equal(error.message, 'MODEL_REQUEST_CUT');
      assert.equal(error.wait, 7);
      return true;
    });
    assert.deepEqual(f.log, [
      { model, request: 1, terminal: 'interrupted', inputTokens: null, outputTokens: null },
    ]);
    // The proxy never sends it again: the host does, with another proxy.
    await assert.rejects(f.proxy.relay(f.request, f.downstream), { message: 'RESPONSES_TOKEN' });
    assert.equal(f.sent(), 1);
  },
);

Then('an answer followed by {string} is {string}', async (what: string, result: string) => {
  const receipts: ResponseReceipt[] = [];
  const f = fixture();
  f.proxy.revoke();
  const body = new ReadableStream<Uint8Array>({
    start: (s) => s.enqueue(Buffer.from(terminal('completed'))),
    pull(s) {
      if (what === 'the end of the session') proxy.revoke();
      s.error(what === 'an unknown failure' ? Error('other') : new CutRequest());
    },
  });
  const proxy = new ResponsesProxy(
    model,
    { bytes: 65536, requests: 1, seconds: 5 },
    async () => 'fixture',
    (r) => receipts.push(r),
    async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
  );
  const relayed = proxy.relay({ ...f.request, token: proxy.token }, f.downstream);
  const whole = { model, request: 1, terminal: 'completed', inputTokens: 3, outputTokens: 2 };
  if (result === 'completed') {
    assert.deepEqual(await relayed, whole);
    assert.deepEqual(receipts, [whole]);
  } else {
    await assert.rejects(relayed, { message: result });
    assert.equal(receipts[0]!.terminal, 'interrupted');
  }
  proxy.revoke();
});

Then('the proxy observes the {string} fixture as {string}', async function (kind: string, expected: string) {
  const event = (type: string, status: string, usage: unknown, label = type, which: string = model) =>
    'event: ' +
    label +
    '\ndata: ' +
    JSON.stringify({ type, response: { model: which, status, usage } }) +
    '\n\n';
  const usage = { input_tokens: 3, output_tokens: 2, total_tokens: 5 };
  const ok = event('response.completed', 'completed', usage);
  const cases: Record<string, string | Buffer> = {
    'named completed': ok,
    'both terminal events': ok + ok,
    'label mismatch': event('response.failed', 'failed', usage, 'response.completed'),
    // What is not a terminal of this protocol says nothing of a model.
    'other model without usage': event('response.completed', 'completed', undefined, undefined, 'other'),
    'payload mismatch': event('response.completed', 'failed', usage),
    'named malformed': 'event: response.completed\ndata: malformed\n\n' + ok,
    'failed without usage': event('response.failed', 'failed', null),
    'incomplete without usage': event('response.incomplete', 'incomplete', undefined),
    'completed without usage': event('response.completed', 'completed', undefined),
    'invalid UTF8': Buffer.concat([Buffer.from('data: '), Buffer.from([255]), Buffer.from('\n\n' + ok)]),
    'trailing invalid UTF8': Buffer.concat([Buffer.from(ok), Buffer.from([0xc3])]),
    'interrupted body': '',
    'orphan terminal bytes': ok.trimEnd(),
    'end in a character': Buffer.from([0x64, 0xc3]),
    'unknown SSE field': 'vendor: future\n\n' + ok,
    'unknown extension':
      'event: vendor.future\ndata: opaque signature\n\ndata: [DONE]\n\ndata: null\n\n' + ok,
  };
  const raw = Buffer.from(cases[kind]!);
  const receipts: ResponseReceipt[] = [];
  const response =
    kind === 'interrupted body'
      ? new ReadableStream<Uint8Array>({
          pull(c) {
            c.error(Error('cut'));
          },
        })
      : new Uint8Array(raw);
  const proxy = new ResponsesProxy(
    model,
    { tokens: 5, bytes: 65536, requests: 1, seconds: 5 },
    async () => 'fixture',
    (r) => receipts.push(r),
    async () => new Response(response, { headers: { 'content-type': ' text/event-stream ; charset=utf-8' } }),
  );
  const f = fixture();
  f.proxy.revoke();
  const attempt = proxy.relay({ ...f.request, token: proxy.token }, f.downstream);
  // A stream that closes before its final event was cut. Anything wrong in what came is refused.
  const refusal = { interrupted: 'RESPONSES_STREAM', cut: 'MODEL_REQUEST_CUT' }[expected];
  if (refusal) await assert.rejects(attempt, { message: refusal });
  else assert.equal((await attempt).terminal, expected);
  assert.deepEqual(receipts, [
    {
      model,
      request: 1,
      terminal: refusal ? 'interrupted' : expected,
      inputTokens: expected === 'completed' ? 3 : null,
      outputTokens: expected === 'completed' ? 2 : null,
    },
  ]);
  if (!refusal) assert.deepEqual(Buffer.concat(f.observed), raw);
  proxy.revoke();
});

Then('the proxy enforces the {string} limit with an upstream witness', async function (kind: string) {
  const raw = Buffer.from(terminal('completed'));
  const fixtureRequest = Buffer.from(JSON.stringify(body()));
  const both = fixtureRequest.length + raw.length;
  const budget = {
    requests: kind === 'requests' ? 1 : 3,
    ...(kind !== 'no token bound' && { tokens: kind === 'tokens' ? 5 : 20 }),
    bytes: kind === 'total bytes' ? both : kind === 'request bytes' ? fixtureRequest.length : both * 3,
    seconds: kind === 'deadline' ? 1 : 5,
  };
  const receipts: ResponseReceipt[] = [];
  let requests = 0,
    grants = 0;
  const failures: ResponseFailure[] = [];
  let ready!: () => void, resume!: () => void;
  const staged = new Promise<void>((done) => {
    ready = done;
  });
  const permission = new Promise<void>((done) => {
    resume = done;
  });
  const proxy = new ResponsesProxy(
    model,
    budget,
    async () => {
      grants++;
      if (kind === 'concurrent') {
        ready();
        await permission;
      }
      if (kind === 'revoke during access') proxy.revoke();
      return 'fixture';
    },
    (r, failure) => {
      receipts.push(r);
      if (failure) failures.push(failure);
    },
    async (_url, init) => {
      requests++;
      assert.equal(init?.cache, 'no-store');
      if (kind === 'revoke during fetch') proxy.revoke();
      return new Response(new Uint8Array(raw), { headers: { 'content-type': 'text/event-stream' } });
    },
  );
  const request = {
    method: 'POST',
    path: '/v1/responses',
    token: proxy.token,
    headers: {},
    body: fixtureRequest,
  };
  let started = 0,
    written = 0;
  const down = {
    start: async () => {
      started++;
      if (kind === 'revoke during stream') proxy.revoke();
    },
    write: async () => {
      written++;
      if (kind === 'revoke at EOF') proxy.revoke();
    },
  };
  const run = () => proxy.relay(request, down);
  try {
    if (kind === 'invalid budget') {
      for (const field of Object.keys(budget))
        for (const invalid of [0, -1, 1.5, Infinity]) {
          assert.throws(
            () =>
              new ResponsesProxy(
                model,
                { ...budget, [field]: invalid },
                async () => '',
                () => {},
              ),
            { message: 'RESPONSES_BUDGET' },
          );
        }
      // The longest wait of a timer is admitted; beyond it, the session would end at once.
      const lasting = (seconds: number) =>
        new ResponsesProxy(
          model,
          { ...budget, seconds },
          async () => '',
          () => {},
        );
      assert.equal(lasting(LONGEST_TIMER_SECONDS).signal.aborted, false);
      assert.throws(() => lasting(LONGEST_TIMER_SECONDS + 1), { message: 'RESPONSES_BUDGET' });
    } else if (kind === 'deadline') {
      await new Promise((done) => setTimeout(done, 1050));
      await assert.rejects(run(), { message: 'RESPONSES_TOKEN' });
      assert.equal(grants, 0);
    } else if (kind.startsWith('revoke ')) {
      await assert.rejects(run(), { message: 'RESPONSES_STREAM' });
      assert.equal(grants, 1);
      assert.equal(requests, kind === 'revoke during access' ? 0 : 1);
      assert.equal(receipts[0]?.terminal, 'interrupted');
      assert.deepEqual(failures, [
        kind === 'revoke during access'
          ? { stage: 'account', stop: 'revoked' }
          : { stage: kind === 'revoke during fetch' ? 'envelope' : 'stream', status: 200, stop: 'revoked' },
      ]);
      assert.equal(started, ['revoke during access', 'revoke during fetch'].includes(kind) ? 0 : 1);
      assert.equal(written, kind === 'revoke at EOF' ? 1 : 0);
    } else if (kind === 'concurrent') {
      const first = run();
      await staged;
      await assert.rejects(run(), { message: 'RESPONSES_BUDGET' });
      resume();
      await first;
      assert.equal(requests, 1);
      assert.equal(grants, 1);
    } else if (kind === 'no token bound') {
      for (let turn = 1; turn <= 3; turn++) assert.equal((await run()).terminal, 'completed');
      assert.deepEqual(
        receipts.map(({ inputTokens, outputTokens }) => [inputTokens, outputTokens]),
        Array(3).fill([3, 2]),
      );
    } else if (kind === 'request bytes') {
      await assert.rejects(
        proxy.relay({ ...request, body: Buffer.concat([fixtureRequest, Buffer.from(' ')]) }, down),
        { message: 'RESPONSES_BUDGET' },
      );
      assert.equal(grants, 0);
      await assert.rejects(run(), { message: 'RESPONSES_STREAM' });
      assert.equal(requests, 1);
    } else {
      assert.equal((await run()).terminal, 'completed');
      await assert.rejects(run(), { message: 'RESPONSES_BUDGET' });
      assert.equal(requests, 1);
      assert.equal(grants, 1);
    }
  } finally {
    resume();
    proxy.revoke();
  }
});
Then('the host forwards namespaced custom tools and escaped JSON input', async function () {
  const f = fixture();
  try {
    const request = {
      ...body(),
      tools: [{ type: 'namespace', name: 'agent', tools: [{ type: 'custom', name: 'patch' }] }],
      input: [
        null,
        'literal',
        { type: 'additional_tools', tools: [{ type: 'function', name: 'shell' }] },
        { role: 'user', content: 'quoted "this": "that"' },
      ],
    };
    const native = Buffer.from(JSON.stringify(request));
    assert.equal((await f.proxy.relay({ ...f.request, body: native }, f.downstream)).terminal, 'completed');
    assert.deepEqual(Buffer.from(f.requests[0]!), native);
  } finally {
    f.proxy.revoke();
  }
});
Then('the host refuses an invalid UTF-8 request before retrieving the account token', async function () {
  const f = fixture();
  const buf = Buffer.from(JSON.stringify(body()));
  buf[buf.indexOf('edit')] = 255;
  await assert.rejects(f.proxy.relay({ ...f.request, body: buf }, f.downstream), {
    message: 'RESPONSES_BODY',
  });
  assert.equal(f.sent(), 0);
  f.proxy.revoke();
});
Then('a mixed-case Responses stream reaches the client unchanged', async () => {
  const f = fixture();
  f.proxy.revoke();
  const raw = terminal('completed');
  const proxy = new ResponsesProxy(
    model,
    { requests: 1, bytes: 65536, tokens: 5, seconds: 5 },
    async () => 'fixture',
    () => {},
    async () => new Response(raw, { headers: { 'content-type': 'Text/Event-Stream ; Charset=UTF-8' } }),
  );
  const result = await proxy.relay({ ...f.request, token: proxy.token }, f.downstream);
  assert.equal(result.terminal, 'completed');
  assert.deepEqual(Buffer.concat(f.observed), Buffer.from(raw));
  assert.deepEqual(f.starts, [
    { status: 200, headers: { 'content-type': 'text/event-stream; Charset=UTF-8' } },
  ]);
  proxy.revoke();
});
Then(
  'a response with {string} is disposed with only {string} in the private diagnostic',
  async function (kind: string, reason: string) {
    let cancelled = 0;
    const failures: ResponseFailure[] = [];
    const receipts: ResponseReceipt[] = [];
    const f = fixture();
    f.proxy.revoke();
    const proxy = new ResponsesProxy(
      model,
      { requests: 1, bytes: 65536, tokens: 5, seconds: 5 },
      async () => 'fixture',
      (receipt, failure) => {
        receipts.push(receipt);
        if (failure) failures.push(failure);
      },
      async () =>
        new Response(
          kind === 'empty body'
            ? null
            : new ReadableStream({
                cancel() {
                  cancelled++;
                },
              }),
          kind === 'missing content type'
            ? undefined
            : {
                headers: {
                  'content-type':
                    kind === 'empty body' ? 'text/event-stream' : kind + '; private-marker=secret',
                },
              },
        ),
    );
    await assert.rejects(proxy.relay({ ...f.request, token: proxy.token }, f.downstream), {
      message: 'RESPONSES_STREAM',
    });
    assert.deepEqual(f.starts, []);
    assert.equal(cancelled, kind === 'empty body' ? 0 : 1);
    assert.deepEqual(failures, [{ stage: 'envelope', status: 200, envelope: reason }]);
    assert.deepEqual(receipts, [
      { model, request: 1, terminal: 'interrupted', inputTokens: null, outputTokens: null },
    ]);
  },
);

function subscriptionWire(kind: string) {
  const event = (type: string, fields: object, label = type) =>
    (kind === 'data only' ? '' : 'event: ' + label + '\r\n') + wire({ type, ...fields });
  const response = { object: 'response', id: 'resp_fixture', model };
  const usage = { input_tokens: 3, output_tokens: 2, total_tokens: 5 };
  const start = (overrides = {}) =>
    event('response.created', { response: { ...response, status: 'in_progress', ...overrides } });
  const delta = event('response.output_text.delta', { delta: 'α' });
  const end = (overrides = {}, status = 'completed') =>
    event('response.' + status, { response: { ...response, usage, status, ...overrides } });
  const full = start() + delta + end();
  const marker = 'data: [DONE]\n\n';
  const cases: Record<string, string | Buffer> = {
    'final marker': full + marker,
    'early marker': start() + marker + end(),
    'named marker': full + 'event: response.completed\n' + marker,
    'invalid marker': full + 'data: [OTHER]\n\n',
    'late delta': full + delta,
    'duplicate start': start() + full,
    'incomplete delimiter': full + 'data: [DONE]\n',
    'unfinished suffix': full + 'x',
    'wrong delta label':
      start() + event('response.output_text.delta', { delta: 'a' }, 'response.other') + end(),
    'missing creation':
      event('response.in_progress', { response: { ...response, status: 'in_progress' } }) + end(),
    'empty creation': start() + event('response.created', {}) + end(),
    'empty stream': '',
    'JSON body': JSON.stringify({ detail: 'private-marker' }),
    'HTML body': '<html>private-marker</html>',
    'non-SSE prefix': 'private-marker\n\n' + full,
    'missing start': delta + end(),
    'wrong start status': start({ status: 'completed' }) + end(),
    'wrong object': start({ object: 'private-marker' }) + end(),
    'empty id': start({ id: '' }) + end({ id: '' }),
    'wrong start model': start({ model: 'other' }) + end(),
    'wrong label': start() + event('response.output_text.delta', { delta: 'α' }, 'response.failed') + end(),
    'foreign event': start() + event('vendor.event', {}) + end(),
    'missing terminal': start() + delta,
    'duplicate terminal': full + end(),
    'changed id': start() + end({ id: 'resp_other' }),
    'changed model': start() + end({ model: 'other' }),
    'invalid usage': start() + end({ usage: { ...usage, total_tokens: 0 } }),
    'error event': start() + event('error', { message: 'private-marker' }) + end(),
    failed: start() + end({}, 'failed'),
    incomplete: start() + end({}, 'incomplete'),
    'invalid UTF-8': Buffer.concat([Buffer.from(full), Buffer.from([0xff])]),
  };
  return Buffer.from(cases[kind] ?? full);
}

Then(
  'the subscription relay handles {string} as {string} before exposing any bytes',
  async (kind: string, expected: string) => {
    const f = fixture();
    f.proxy.revoke();
    const bytes = subscriptionWire(kind);
    let offset = 0;
    let eof = false;
    // Disable read-ahead so a client write before the final read is observable.
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (offset < bytes.length) {
            if (kind === 'empty chunks') controller.enqueue(new Uint8Array());
            return controller.enqueue(Uint8Array.of(bytes[offset++]!));
          }
          if (kind === 'cut after terminal') return controller.error(new CutRequest());
          eof = true;
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const headers = new Headers({
      'set-cookie': 'private-marker',
      'x-codex-safety-buffering-enabled': 'true',
    });
    if (kind === 'explicit JSON') headers.set('content-type', 'application/json');
    if (kind === 'explicit empty type') headers.set('content-type', '');
    if (kind === 'compressed') headers.set('content-encoding', 'gzip');
    const proxy = new ResponsesProxy(
      model,
      {
        requests: 1,
        seconds: 5,
        tokens: kind === 'token limit' ? 4 : 5,
        bytes: f.request.body.length + bytes.length - (kind === 'byte limit' ? 1 : 0),
      },
      async () => 'fixture',
      (receipt, failure) => {
        f.log.push(receipt);
        if (failure) f.failures.push(failure);
      },
      async () => new Response(stream, { status: kind === 'HTTP refusal' ? 403 : 200, headers }),
      'verify-events',
    );
    let premature = false;
    const attempt = proxy.relay(
      { ...f.request, token: proxy.token },
      {
        async start(status, selected) {
          premature ||= !eof;
          await f.downstream.start(status, selected);
          if (expected === 'revoked') proxy.revoke();
        },
        async write(chunk) {
          premature ||= !eof;
          await f.downstream.write(chunk);
        },
      },
    );
    if (expected === 'completed') {
      const receipt = await attempt;
      assert.deepEqual(receipt, {
        model,
        request: 1,
        terminal: 'completed',
        inputTokens: 3,
        outputTokens: 2,
      });
      assert.deepEqual(f.log, [receipt]);
      assert.deepEqual(f.failures, []);
      assert.deepEqual(f.starts, [
        {
          status: 200,
          headers: { 'content-type': 'text/event-stream', 'x-codex-safety-buffering-enabled': 'true' },
        },
      ]);
      assert.deepEqual(Buffer.concat(f.observed), bytes);
      if (kind === 'empty chunks') assert.equal(f.observed.length, bytes.length);
    } else if (expected === 'revoked') {
      await assert.rejects(attempt, { message: 'RESPONSES_STREAM' });
      assert.equal(f.starts.length, 1);
      assert.deepEqual(f.observed, []);
      assert.deepEqual(f.failures, [
        { stage: 'client', stop: 'revoked', status: 200, envelope: 'missing-type', stream: 'terminal' },
      ]);
    } else {
      await assert.rejects(attempt, (error: Error) => {
        assert.doesNotMatch(error.message, /private-marker/);
        return true;
      });
      assert.deepEqual(f.starts, []);
      assert.deepEqual(f.observed, []);
      assert.equal(f.log.length, 1);
      assert.doesNotMatch(JSON.stringify([f.log, f.failures]), /private-marker/);
      if (kind === 'empty stream') assert.equal(f.failures[0]?.stream, 'empty');
      if (kind === 'JSON body') assert.equal(f.failures[0]?.stream, 'opening');
      if (kind === 'missing start') assert.equal(f.failures[0]?.stream, 'first-event');
      if (kind === 'missing terminal') assert.equal(f.failures[0]?.stream, 'events');
      if (kind === 'cut after terminal') assert.equal(f.failures[0]?.stream, 'terminal');
      if (kind === 'unfinished suffix') assert.equal(f.failures[0]?.stage, 'terminal');
      if (kind === 'missing terminal') assert.equal(f.failures[0]?.envelope, 'missing-type');
      if (kind === 'explicit empty type') assert.equal(f.failures[0]?.stage, 'envelope');
      assert.ok(proxy.signal.aborted);
    }
    assert.equal(premature, false);
    proxy.revoke();
  },
);

import { withResponsesHttp } from '../../src/responses-http.js';
Then('the HTTP Responses listener observes {string} at the host boundary', async function (kind: string) {
  const f = fixture(kind === 'cut response' ? 'cut' : kind === 'token limit' ? 'token excess' : 'completed');
  let url = '';
  const response = await withResponsesHttp(f.proxy, f.request.body.length, async ({ port }) => {
    url = 'http://127.0.0.1:' + port + '/v1/responses';
    const headers: Record<string, string> = { 'x-codex-turn-state': 'opaque', cookie: 'private-marker' };
    if (kind !== 'missing authorization')
      headers.authorization =
        (kind === 'wrong scheme' ? 'Absent ' : 'Bearer ') +
        (kind === 'wrong token' ? 'other' : f.proxy.token);
    const run = async () => {
      const response = await fetch(kind === 'unknown route' ? url + '/other' : url, {
        method: kind === 'other method' ? 'PUT' : 'POST',
        headers,
        body:
          kind === 'bad JSON'
            ? '{'
            : kind === 'request too large'
              ? f.request.body.toString() + ' '
              : f.request.body.toString(),
      });
      const text = await response.text();
      if (kind === 'native bytes') {
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('x-codex-safety-buffering-enabled'), 'true');
        assert.equal(response.headers.get('set-cookie'), null);
        assert.equal(text, f.responses[0]!.toString());
        assert.deepEqual(Buffer.from(f.requests[0]!), f.request.body);
      } else {
        const expected =
          kind === 'request too large'
            ? 413
            : ['wrong scheme', 'wrong token', 'missing authorization'].includes(kind)
              ? 401
              : 403;
        assert.equal(response.headers.get('connection'), 'close');
        assert.equal(response.status, expected);
        assert.equal(text, '');
      }
    };
    if (kind === 'cut response' || kind === 'token limit') await assert.rejects(run(), TypeError);
    else await run();
    if (['bad JSON', 'request too large'].includes(kind))
      assert.throws(() => f.proxy.authorize('POST', '/v1/responses', f.proxy.token), {
        message: 'RESPONSES_TOKEN',
      });
    return 'verified';
  });
  assert.equal(response.result, 'verified');
  assert.equal(
    response.refused,
    ['request too large', 'bad JSON', 'cut response', 'token limit'].includes(kind),
  );
  assert.equal(f.sent(), ['native bytes', 'cut response', 'token limit'].includes(kind) ? 1 : 0);
  await assert.rejects(fetch(url));
  assert.throws(() => f.proxy.authorize('POST', '/v1/responses', f.proxy.token), {
    message: 'RESPONSES_TOKEN',
  });
});

import { request as upload } from 'node:http';
import { mock } from 'node:test';
Then(
  'the Responses listener handles {string} while the first upload is incomplete',
  async function (operation: string) {
    const f = fixture();
    let admit!: () => void;
    const admitted = new Promise<void>((resolve) => {
      admit = resolve;
    });
    const authorize = f.proxy.authorize.bind(f.proxy);
    const spy = mock.method(f.proxy, 'authorize', (method: string, path: string, token: string) => {
      authorize(method, path, token);
      admit();
    });
    let first: ReturnType<typeof upload> | undefined;
    try {
      const { refused } = await withResponsesHttp(f.proxy, f.request.body.length, async ({ port }) => {
        const url = 'http://127.0.0.1:' + port + '/v1/responses';
        const headers = { authorization: 'Bearer ' + f.proxy.token, 'x-codex-turn-state': 'opaque' };
        let finish!: (status: number) => void;
        const finished = new Promise<number>((resolve) => {
          finish = resolve;
        });
        first = upload(url, { method: 'POST', headers }, (res) => {
          res.resume();
          res.on('end', () => finish(res.statusCode!));
        });
        first.on('error', () => finish(0));
        first.write(f.request.body);
        await admitted;
        if (operation === 'concurrent request') {
          const busy = await fetch(url, { method: 'POST', headers, body: '{}' });
          assert.equal(busy.status, 429);
          assert.equal(await busy.text(), '');
          first.end();
          assert.equal(await finished, 200);
        }
      });
      assert.equal(refused, operation === 'builder exits');
      assert.equal(f.sent(), operation === 'concurrent request' ? 1 : 0);
    } finally {
      first?.destroy();
      spy.mock.restore();
    }
  },
);

import { Server as TcpServer } from 'node:net';
import { Server as HttpServer } from 'node:http';
Then('the host binds and tears down the Step listener on loopback', async function () {
  const f = fixture();
  const bind = mock.method(TcpServer.prototype, 'listen'),
    close = mock.method(HttpServer.prototype, 'closeAllConnections');
  try {
    const server = await withResponsesHttp(f.proxy, 4096, async (net) => net);
    assert.ok(server.result.port > 0);
    assert.deepEqual(
      bind.mock.calls.map((c) => c.arguments),
      [[0, '127.0.0.1']],
    );
    assert.deepEqual(
      new Set(close.mock.calls.map((c) => c.this)),
      new Set(bind.mock.calls.map((c) => c.this)),
    );
  } finally {
    bind.mock.restore();
    close.mock.restore();
  }
});
Then(
  'the HTTP relay delivers headers before the first provider chunk and omits an absent turn state',
  async function () {
    const f = fixture();
    f.proxy.revoke();
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const signal = AbortSignal.timeout(3000);
    const proxy = new ResponsesProxy(
      model,
      { seconds: 5, bytes: 4096, requests: 1, tokens: 5 },
      async () => 'fixture',
      () => {},
      async (_url, init) => {
        assert.equal(new Headers(init!.headers).has('x-codex-turn-state'), false);
        return new Response(
          new ReadableStream({
            start(controller) {
              stream = controller;
            },
          }),
          { headers: { 'content-type': 'text/event-stream' } },
        );
      },
    );
    await withResponsesHttp(proxy, 4096, async ({ port }) => {
      try {
        const reply = await fetch('http://127.0.0.1:' + port + '/v1/responses', {
          method: 'POST',
          headers: { authorization: 'Bearer ' + proxy.token },
          body: f.request.body.toString(),
          signal,
        });
        assert.equal(reply.status, 200);
        const expected = terminal('completed');
        stream.enqueue(Buffer.from(expected));
        stream.close();
        assert.equal(await reply.text(), expected);
      } finally {
        if (stream?.desiredSize !== 0) stream?.error();
      }
    });
  },
);
