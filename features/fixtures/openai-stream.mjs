// An answer that fails, closes or falls silent once its stream is open, on the real host of the OpenAI route. The endpoints
// are in memory.
import assert from 'node:assert/strict';
import { openaiHost } from '../../scripts/openai-host.mjs';
import { longestSilence } from '../../scripts/openai-retry.mjs';
import {
  accessToken,
  build,
  environment,
  journalOf,
  logged,
  server,
  strays,
  trial,
  urls,
} from './openai-api.mjs';
import { answered, closed, each, failed, failing, lostAfter, refused, reserved } from './openai-cuts.mjs';

/** A stream of these events, which the server then closes, or whose connection is lost. */
const streamOf =
  (events, end = 'closed') =>
  () => {
    const text = events.map(([label, data]) => `event: ${label}\ndata: ${JSON.stringify(data)}\n\n`).join('');
    if (end === 'lost') return lostAfter(text)();
    return new Response(text, { headers: { 'content-type': 'text/event-stream' } });
  };
const created = ['response.created', { type: 'response.created' }];
/** The event of an answer that failed: https://developers.openai.com/api/reference/resources/responses/streaming-events */
const failedWith = (error, used) => {
  const usage = used && { input_tokens: 3, output_tokens: 1, total_tokens: 4 };
  const response = { model: build, status: 'failed', error, usage: usage ?? null };
  return ['response.failed', { type: 'response.failed', response }];
};
const errorOf = (event) => ['error', { type: 'error', message: accessToken, param: null, ...event }];
/** The three ways a stage asks: Spec or a single question, the panel of a Plan, a session. */
const entries = {
  answer: async (host) => host.answer(build, 'p', 30),
  panel: async (host) => (await host.reserveBatch([{ model: build, prompt: 'p' }], 30))[0](),
  session: async (host, record = () => {}) => {
    const input = [{ role: 'user', content: [{ type: 'input_text', text: 'p' }] }];
    const fields = { model: build, input, tools: [], reasoning: { effort: 'high' } };
    return host.turn(fields, 30, new AbortController().signal, record);
  },
};
const everyEntry = (cases) => cases.flatMap((given) => Object.keys(entries).map((entry) => [entry, given]));

/** A failure that passes, announced in a stream already open, is a cut. Its row keeps the usage that came with it. */
async function announced() {
  const unusable = (request) => ({ request, unusable: 'failed', inputTokens: 3, outputTokens: 1 });
  const cases = [
    ...['server_error', 'rate_limit_exceeded'].map((code) => [streamOf([failedWith({ code })])]),
    [streamOf([created, failedWith({ code: 'server_error' }, 'used')]), unusable],
    [streamOf([created, errorOf({ code: 'server_error' })])],
    [streamOf([errorOf({ error: { code: 'server_is_overloaded', type: 'service_unavailable_error' } })])],
    // The label of the event alone says what it is.
    [streamOf([['error', { error: { code: 'slow_down' } }]])],
    [streamOf([errorOf({ code: 'server_error' })], 'lost')],
    // The server closed the stream before its final event, in good order.
    [streamOf([created])],
    [streamOf([])],
    [() => new Response(Buffer.from([0x64, 0xc3]), { headers: { 'content-type': 'text/event-stream' } })],
  ];
  await each(everyEntry(cases), async ([entry, [failure, row = closed]]) => {
    const env = environment('generate-openai', 'plan');
    const { transport, tried } = failing(env, 3, [failure, failure]);
    const host = openaiHost(env, transport);
    const seen = [];
    const { receipt } = await entries[entry](host, (one) => seen.push(one));
    assert.equal(receipt.terminal, 'completed');
    assert.equal(tried.length, 3);
    const rows = [reserved(1), row(1), reserved(2), row(2), reserved(3), answered(3, 'resp_1')];
    assert.deepEqual(journalOf(env), rows);
    assert.equal(await host.ready(build), true);
    if (entry === 'session') {
      const used = row === unusable;
      const tokens = seen.map(({ terminal, inputTokens }) => [terminal === 'completed', inputTokens]);
      assert.deepEqual(tokens, [...Array(2).fill([false, used ? 3 : null]), [true, 3]]);
    }
  });
  assert.deepEqual(logged, []);
}

/** An answer that came whole before its connection was lost is used, and paid once. */
async function whole() {
  await each(Object.keys(entries), async (entry) => {
    const env = environment('generate-openai', 'plan');
    const { transport, calls } = server(env);
    const host = openaiHost(env, async (url, init) => {
      const response = await transport(url, init);
      return url === urls[3] ? lostAfter(await response.text())() : response;
    });
    const { receipt } = await entries[entry](host);
    assert.deepEqual([receipt.terminal, receipt.inputTokens], ['completed', 3]);
    assert.deepEqual(calls, [0, 1, 2, 3]);
    assert.deepEqual(journalOf(env), [reserved(1), answered(1, 'resp_1')]);
    assert.equal(await host.ready(build), true);
  });
}

/** A server that says nothing for five minutes is given up once, then waited for as long as the turn lasts. */
async function mute() {
  const { setTimeout: later } = globalThis;
  const watched = [];
  // What a real connection does: these are in memory, and no timer of the host keeps the process alive.
  const connected = setInterval(() => {}, 1000);
  // Five minutes pass in 50 ms.
  globalThis.setTimeout = (play, wait, ...rest) => {
    if (wait === longestSilence) watched.push(wait);
    return later(play, wait === longestSilence ? 50 : wait, ...rest);
  };
  const ending = (signal, end) => signal.addEventListener('abort', () => end(signal.reason), { once: true });
  const nothing = ({ signal }) => new Promise((_, end) => ending(signal, end));
  const saying =
    (text) =>
    ({ signal }) => {
      const start = (stream) => {
        stream.enqueue(Buffer.from(text));
        ending(signal, (reason) => stream.error(reason));
      };
      return new Response(new ReadableStream({ start }), {
        headers: { 'content-type': 'text/event-stream' },
      });
    };
  assert.equal(longestSilence, 300_000);
  await each(
    everyEntry([nothing, saying('event: response.created\ndata: {}\n\n')]),
    async ([entry, silent]) => {
      const env = environment('generate-openai', 'plan');
      const { transport, tried } = failing(env, 3, [silent]);
      const host = openaiHost(env, async (url, init) => {
        // The second answer comes after a longer silence than the one the first request was given up for.
        if (url === urls[3] && tried.length === 1) await new Promise((resolve) => later(resolve, 200));
        return transport(url, init);
      });
      const { receipt } = await entries[entry](host);
      assert.equal(receipt.terminal, 'completed');
      assert.equal(tried.length, 2);
      assert.deepEqual(journalOf(env), [reserved(1), closed(1), reserved(2), answered(2, 'resp_1')]);
      assert.equal(await host.ready(build), true);
    },
  );
  // The request that is sent again is not watched.
  assert.equal(watched.length, 6);
  // What was whole before the silence is kept.
  const env = environment('generate-openai', 'plan');
  const { transport, calls } = server(env);
  const host = openaiHost(env, async (url, init) => {
    const response = await transport(url, init);
    return url === urls[3] ? saying(await response.text())(init) : response;
  });
  assert.equal((await host.answer(build, 'p', 30)).text, 'A message');
  assert.deepEqual(calls, [0, 1, 2, 3]);
  // The end of the turn is not a silence.
  const short = environment('generate-openai', 'plan');
  globalThis.setTimeout = later;
  const over = failing(short, 3, [nothing]);
  await assert.rejects(openaiHost(short, over.transport).answer(build, 'p', 1), refused);
  assert.equal(over.tried.length, 1);
  clearInterval(connected);
}

/** Any other reason in an open stream is final, whatever ends the stream. A limit that lasts stops the host. */
async function final() {
  const policy = ['invalid_prompt', 'bio_policy', 'image_content_policy_violation', 'vector_store_timeout'];
  const cases = [
    ...policy.map((code) => streamOf([failedWith({ code })])),
    streamOf([failedWith(null)]),
    streamOf([failedWith({ code: null })]),
    streamOf([failedWith({ code: 'unknown' }, 'used')]),
    streamOf([errorOf({ code: 'ERR_SOMETHING' })]),
    streamOf([errorOf({ code: null })]),
    streamOf([errorOf({ code: 'invalid_prompt' })], 'lost'),
  ];
  await each(everyEntry(cases), async ([entry, failure]) => {
    const env = environment('generate-openai', 'plan');
    const { transport, tried } = failing(env, 3, [failure]);
    const host = openaiHost(env, transport);
    await assert.rejects(entries[entry](host), refused);
    assert.equal(tried.length, 1);
    assert.equal(journalOf(env).length, 2);
    // A request that fails ends its session alone.
    assert.equal(await host.ready(build), entry === 'session');
  });
  assert.deepEqual(logged, []);
  for (const [entry, [name, failure]] of everyEntry([
    ['HOSTED_OPENAI_CREDIT_EXHAUSTED', streamOf([errorOf({ code: 'credit_balance_exhausted' })], 'lost')],
    ['HOSTED_OPENAI_LIMIT_REACHED', streamOf([failedWith({ code: 'project_spend_limit_exceeded' })])],
    ['HOSTED_OPENAI_LIMIT_REACHED', streamOf([errorOf({ error: { type: 'insufficient_quota' } })])],
  ])) {
    logged.length = 0;
    const env = environment('generate-openai', 'plan');
    const { transport, tried } = failing(env, 3, [failure]);
    const host = openaiHost(env, transport);
    await assert.rejects(entries[entry](host), { message: name });
    assert.deepEqual([tried.length, logged], [1, [name]]);
    assert.equal(await host.ready(build), false);
    assert.deepEqual(journalOf(env), [reserved(1), closed(1)]);
  }
}

await { announced, whole, mute, final }[trial]();
assert.deepEqual(strays, []);
console.log(trial);
