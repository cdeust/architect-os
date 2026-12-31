// A request the network or a server cuts, on the real host of the OpenAI route. The endpoints are in memory, except in
// `connections`, where local servers really drop the connections of the two clients the host uses.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync } from 'node:fs';
import { createServer, request as local } from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { mock } from 'node:test';
import { callModel, CutRequest } from '../../packages/sandbox/dist/src/model-call.js';
import { openaiAgent } from '../../scripts/openai-agent.mjs';
import { openaiHost } from '../../scripts/openai-host.mjs';
import { attempt, patience, SilentRequest } from '../../scripts/openai-retry.mjs';
import { calls as asks, says } from '../../packages/sandbox/features/steps/responses-host.ts';
import { memoryPlace } from '../../packages/sandbox/features/steps/tool-fixture.ts';
import {
  accessToken,
  api,
  build,
  capped,
  environment,
  exchange,
  grant,
  journalOf,
  limited as limitedBy,
  logged,
  now,
  review,
  root,
  server,
  strays,
  trial,
  urls,
} from './openai-api.mjs';
import {
  answered,
  answers,
  closed,
  each,
  failed,
  failedWith,
  failing,
  lostAfter,
  refused,
  reserved,
  soon,
  streamOf,
  throws,
} from './openai-cuts.mjs';

/** Each cut request has its own row, and is sent again on a new reservation with a new token. */
async function resent() {
  const cuts = [
    throws(failed('ECONNRESET')),
    throws(failed('UND_ERR_SOCKET', 'cause')),
    lostAfter('event: response.created\n'),
    lostAfter('', 'text/event-stream', failed('UND_ERR_SOCKET', 'cause')),
    answers(500),
    answers(408),
    answers(409),
    answers(503, { ...soon, 'x-should-retry': 'true' }),
  ];
  await each(cuts, async (failure) => {
    const env = environment('generate-openai', 'plan');
    const { transport, tried, calls } = failing(env, 3, [failure, failure]);
    const host = openaiHost(env, transport);
    const answer = await host.answer(build, 'p', 30);
    assert.equal(answer.text, 'A message');
    assert.equal(tried.length, 3);
    assert.equal(new Set(tried.map(({ body }) => String(body))).size, 1);
    // The input is counted once.
    assert.deepEqual(calls, [0, 1, 2, 0, 1, 0, 1, 0, 1, 3]);
    assert.deepEqual(journalOf(env), [
      reserved(1),
      closed(1),
      reserved(2),
      closed(2),
      reserved(3),
      answered(3, 'resp_1'),
    ]);
    assert.equal(await host.ready(build), true);
  });
  assert.deepEqual(logged, []);
}

/** A limit on the rate passes: the request it refused is sent again, like one that was cut. */
async function rates() {
  const passing = [
    limitedBy('rate_limit_exceeded', { headers: soon }),
    limitedBy('slow_down', { headers: soon }),
  ];
  await each(
    passing.flatMap((failure) => [2, 3].map((index) => ({ failure, index }))),
    async ({ failure, index }) => {
      const env = environment('generate-openai', 'plan');
      const { transport, tried, calls } = failing(env, index, [failure, failure]);
      const host = openaiHost(env, transport);
      assert.equal((await host.answer(build, 'p', 30)).text, 'A message');
      assert.equal(tried.length, 3);
      if (index === 2) {
        assert.deepEqual(calls, [0, 1, 0, 1, 0, 1, 2, 0, 1, 3]);
        assert.deepEqual(journalOf(env), [reserved(1), answered(1, 'resp_1')]);
        return;
      }
      // Its reason is known: the input is not counted again.
      assert.deepEqual(calls, [0, 1, 2, 0, 1, 0, 1, 0, 1, 3]);
      const rows = [reserved(1), closed(1), reserved(2), closed(2), reserved(3), answered(3, 'resp_1')];
      assert.deepEqual(journalOf(env), rows);
    },
  );
  // Those of the two identity endpoints are about the rate alone, whatever they say.
  for (const index of [0, 1]) {
    for (const [headers, served] of [
      [soon, true],
      [{ ...soon, 'x-should-retry': 'false' }, false],
    ]) {
      const env = environment('generate-openai', 'plan');
      const { transport, tried } = failing(env, index, [answers(429, headers)]);
      const turn = openaiHost(env, transport).answer(build, 'p', 30);
      if (served) assert.equal((await turn).text, 'A message');
      else await assert.rejects(turn, refused);
      // The turn asks for two tokens: the one of its count met the 429.
      assert.equal(tried.length, served ? 3 : 1);
    }
  }
  assert.deepEqual(logged, []);
}

/** A limit that lasts ends the host at the first 429, with its public name. */
async function lasting() {
  const reached = 'HOSTED_OPENAI_LIMIT_REACHED';
  const no = { ...soon, 'x-should-retry': 'false' };
  for (const [name, failure] of [
    ['HOSTED_OPENAI_CREDIT_EXHAUSTED', limitedBy('credit_balance_exhausted', { headers: soon })],
    ['HOSTED_OPENAI_CREDIT_EXHAUSTED', limitedBy('credit_balance_exhausted', { headers: no })],
    ...['billing_not_active', 'organization_usage_limit_exceeded'].map((code) => [reached, limitedBy(code)]),
    ...['api_key', 'project', 'organization'].map((who) => [
      reached,
      limitedBy(who + '_spend_limit_exceeded'),
    ]),
    // A code that is not documented, of the documented family.
    [reached, limitedBy('other', { type: 'insufficient_quota', headers: soon })],
    [reached, limitedBy('rate_limit_exceeded', { headers: no })],
    [reached, answers(429, no)],
  ]) {
    for (const index of [2, 3]) {
      logged.length = 0;
      const env = environment('generate-openai', 'plan');
      const { transport, tried } = failing(env, index, [failure]);
      const host = openaiHost(env, transport);
      await assert.rejects(host.answer(build, 'p', 30), { message: name });
      assert.deepEqual([tried.length, logged], [1, [name]]);
      assert.equal(await host.ready(build), false);
      if (index === 3) assert.deepEqual(journalOf(env), [reserved(1), closed(1)]);
    }
  }
}

/** Nothing goes to a model after a 429 without a reason, before the API has served a count again. */
async function unexplained() {
  const saying = (value) => () => Response.json(value, { status: 429, headers: soon });
  const lost = () => new Response(lostAfter('{"error":{"co')().body, { status: 429, headers: soon });
  const silent = [answers(429), lost, saying(null), saying({}), saying({ error: { code: 'other' } })];
  await each(silent, async (failure) => {
    const env = environment('generate-openai', 'plan');
    const { transport, answers: served } = server(env);
    // The model refuses the first request of the panel, then the count refuses twice.
    const failures = { [urls[3]]: [failure], [urls[2]]: [undefined, undefined, failure, failure] };
    const asked = [];
    const host = openaiHost(env, async (url, init) => {
      if (url !== exchange && url.startsWith(api)) asked.push(urls.indexOf(url));
      const refusal = failures[url]?.shift();
      return refusal ? refusal(init) : transport(url, init);
    });
    const turns = await host.reserveBatch(
      ['p', 'q'].map((prompt) => ({ model: review, prompt })),
      30,
    );
    assert.equal((await turns[0]()).text, 'A message');
    assert.equal((await turns[1]()).text, 'A message');
    // One count that is served is enough, for every request that follows.
    assert.deepEqual(asked, [2, 2, 3, 2, 2, 2, 3, 3]);
    assert.equal(served.length, 2);
    const [one, two] = [answered(3, 'resp_1', review), answered(2, 'resp_2', review)];
    assert.deepEqual(journalOf(env), [reserved(1), reserved(2), closed(1), reserved(3), one, two]);
  });
  // Another member of the panel counts first, when the one that met the 429 still waits.
  const env = environment('generate-openai', 'plan');
  const { transport, calls } = failing(env, 3, [answers(429, { 'retry-after': '20' })]);
  const host = openaiHost(env, transport);
  const turns = await host.reserveBatch(
    [build, review].map((model) => ({ model, prompt: 'p' })),
    1,
  );
  const waiting = assert.rejects(turns[0](), refused);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const before = calls.length;
  assert.equal((await turns[1]()).text, 'A message');
  assert.deepEqual(calls.slice(before), [0, 1, 2, 0, 1, 3]);
  await waiting;
  assert.deepEqual(logged, []);
}

/** What would fail again is not sent again. */
async function definitive() {
  for (const failure of [
    answers(503, { ...soon, 'x-should-retry': 'false' }),
    answers(499),
    answers(400),
    throws(failed('CERT_HAS_EXPIRED')),
    throws(failed('HPE_INVALID_CONSTANT', 'cause')),
    throws(Error(accessToken)),
    lostAfter('', 'text/event-stream', Error(accessToken)),
  ]) {
    for (const index of [0, 1, 2, 3]) {
      const env = environment('generate-openai', 'plan');
      const { transport, tried } = failing(env, index, [failure]);
      const host = openaiHost(env, transport);
      await assert.rejects(host.answer(build, 'p', 30), refused);
      assert.equal(tried.length, 1);
      assert.equal(await host.ready(build), false);
      if (index === 3) assert.deepEqual(journalOf(env), [reserved(1), closed(1)]);
      else
        assert.ok(!existsSync(join(root, 'state', 'openai', env.GITHUB_RUN_ID + '-1-generate-openai.jsonl')));
    }
  }
}

/** The identity and the count cost nothing: they are asked again without a reservation. */
async function free() {
  const cuts = [
    throws(failed('ETIMEDOUT')),
    answers(502),
    answers(408),
    lostAfter('{"val', 'application/json'),
  ];
  await each(
    [0, 1, 2].flatMap((index) => cuts.map((failure) => ({ index, failure }))),
    async ({ index, failure }) => {
      const env = environment('generate-openai', 'plan');
      const { transport, tried, calls } = failing(env, index, [failure, failure]);
      const host = openaiHost(env, transport);
      const [turn] = await host.reserveBatch([{ model: review, prompt: 'p' }], 30);
      assert.equal(tried.length, 3);
      assert.deepEqual(journalOf(env), [reserved(1)]);
      // Neither a count that took long nor a turn that is called late is sent with a token that has expired since.
      if (index === 2) assert.deepEqual(calls, [0, 1, 0, 1, 0, 1, 2]);
      const before = calls.length;
      assert.equal((await turn()).text, 'A message');
      assert.deepEqual(calls.slice(before), [0, 1, 3]);
      assert.deepEqual(journalOf(env), [reserved(1), answered(1, 'resp_1', review)]);
    },
  );
}

/** No number of attempts ends it: the turn does, the declaration, or a 429 met by another request. */
async function endings() {
  const always = (failure) => ({ shift: () => failure });
  // Its time limit.
  const slow = environment('generate-openai', 'plan');
  const down = failing(slow, 3, always(answers(503, { 'retry-after-ms': '100' })));
  const host = openaiHost(slow, down.transport);
  await assert.rejects(host.answer(build, 'p', 1), refused);
  // Less than a second holds the two first delays at most, whatever shorter one the server asks for.
  assert.ok(down.tried.length >= 2 && down.tried.length <= 3, String(down.tried.length));
  assert.equal(await host.ready(build), false);
  const rows = journalOf(slow);
  assert.deepEqual(rows.slice(0, 4), [reserved(1), closed(1), reserved(2), closed(2)]);
  // A wait longer than the turn ends with it, however long the server asks for.
  for (const wait of ['60', '99999999999']) {
    const env = environment('generate-openai', 'plan');
    const { transport, tried } = failing(env, 3, always(answers(503, { 'retry-after': wait })));
    const started = Date.now();
    await assert.rejects(openaiHost(env, transport).answer(build, 'p', 1), refused);
    assert.ok(Date.now() - started < 5000);
    assert.equal(tried.length, 1);
    assert.deepEqual(journalOf(env), [reserved(1), closed(1)]);
  }
  // The declaration.
  const env = environment('generate-openai', 'plan', { expiresAt: Math.ceil(Date.now() / 1000) + 1 });
  const ending = failing(env, 3, always(answers(503, { 'retry-after-ms': '100' })));
  await assert.rejects(openaiHost(env, ending.transport).answer(build, 'p', 30), refused);
  // It is read before a new attempt.
  const clock = Date.now;
  const late = environment('generate-openai', 'plan');
  const expired = () => {
    Date.now = () => grant.expiresAt * 1000;
    return answers(503)();
  };
  const stale = failing(late, 3, [expired]);
  await assert.rejects(openaiHost(late, stale.transport).answer(build, 'p', 30));
  Date.now = clock;
  assert.equal(stale.tried.length, 1);
  // The 429 of another request ends the wait, under its own name.
  const pair = environment('generate-openai', 'plan');
  const waiting = Promise.withResolvers();
  const both = failing(pair, 3, [
    () => {
      waiting.resolve();
      return answers(503, { 'retry-after': '20' })();
    },
    capped,
  ]);
  const shared = openaiHost(pair, both.transport);
  const limited = { message: 'HOSTED_OPENAI_LIMIT_REACHED' };
  const first = assert.rejects(shared.answer(build, 'p', 30), limited);
  await waiting.promise;
  await new Promise(setImmediate);
  await assert.rejects(shared.answer(review, 'p', 30), limited);
  await first;
  assert.equal(both.tried.length, 2);
}

/** The longer of what the server asks for and of a delay that doubles, which is drawn in its upper half. */
async function waits() {
  const waitOf = async (headers) => {
    const transport = async () => new Response('', { status: 503, headers });
    const { signal } = new AbortController();
    const error = await attempt(transport, 'x', { signal }).catch((error) => error);
    assert.ok(error instanceof CutRequest);
    assert.equal(error.message, 'MODEL_REQUEST_CUT');
    return error.wait;
  };
  const date = (seconds) => new Date((now + seconds) * 1000).toUTCString();
  for (const [headers, wait] of [
    [{ 'retry-after-ms': '250', 'retry-after': '9' }, 250],
    [{ 'retry-after-ms': '0.5' }, 0.5],
    [{ 'retry-after-ms': 'x9', 'retry-after': '9' }, 9000],
    [{ 'retry-after-ms': '9x', 'retry-after': '1.5' }, 1500],
    [{ 'retry-after': '12' }, 12_000],
    [{ 'retry-after': '0' }, undefined],
    [{ 'retry-after': 'soon' }, undefined],
    [{ 'retry-after': date(-60) }, undefined],
    [{}, undefined],
  ])
    assert.equal(await waitOf(headers), wait, JSON.stringify(headers));
  const until = await waitOf({ 'retry-after': date(600) });
  assert.ok(until > 500_000 && until <= 600_000, String(until));

  const { signal } = new AbortController();
  const slept = [];
  const pause = patience(signal, async (wait, _value, options) => slept.push([wait, options.signal]));
  // A server that asks for less than the doubled delay each time does not set the pace.
  for (const wait of [undefined, 1, 1, 60_000, 1, 1e12]) await pause({ wait });
  const [first, second, third, asked, fifth, longest] = slept.map(([wait]) => wait);
  for (const [wait, most] of [
    [first, 500],
    [second, 1000],
    [third, 2000],
    [fifth, 8000],
  ])
    assert.ok(wait >= most / 2 && wait <= most, `${wait} for ${most}`);
  // A longer timer of Node would end at once.
  assert.deepEqual([asked, longest], [60_000, 2_147_483_000]);
  assert.ok(slept.every(([, given]) => given === signal));
  const drawn = [];
  for (let i = 0; i < 20; i++) await patience(signal, async (wait) => drawn.push(wait))({});
  assert.ok(new Set(drawn).size > 1);
}

/** A tool call that came whole before the cut is not played: the host acts on a whole answer only. */
async function session() {
  const worktree = join(root, 'repo');
  mkdirSync(worktree);
  const env = environment('build-openai', 'build');
  const bash = (id, command) => asks(id, 'bash', { command, wait_seconds: null });
  const item = bash('c0', 'echo cut >> played');
  const event = { type: 'response.output_item.done', output_index: 0, item };
  const cut = lostAfter('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n');
  const replies = [[bash('c1', 'echo whole >> played && cat played')], [says('Done.')]];
  const broken = streamOf([failedWith({ code: 'server_error' }, 'used')]);
  const { transport, answers: whole } = failing(env, 3, [cut, broken], { session: () => replies.shift() });
  const seen = [];
  const agent = openaiAgent(openaiHost(env, transport), (turn) => seen.push(turn));
  const request = {
    worktree,
    brief: 'Brief',
    config: { provider: 'openai', model: build, effort: 'high', limitSeconds: 30 },
    maxBytes: 100_000,
    systemPrompt: 'Trusted task',
    onOutput: () => {},
  };
  const { place } = memoryPlace(root);
  const outcome = await agent.play(request, place);
  assert.equal(outcome.measure.report, 'Done.');
  assert.equal(whole[1].input.at(-1).output, '[exit code 0]\nwhole\n');
  assert.deepEqual(
    outcome.receipts.map(({ request, terminal, inputTokens }) => [request, terminal, inputTokens]),
    [
      [1, 'interrupted', null],
      [2, 'failed', 3],
      [3, 'completed', 3],
      [4, 'completed', 3],
    ],
  );
  const usage = { inputTokens: 3, outputTokens: 2 };
  assert.deepEqual(
    seen.map(({ status, usage }) => [status, usage]),
    [
      ['unanswered', null],
      ['unanswered', { inputTokens: 3, outputTokens: 1 }],
      ['served', usage],
      ['served', usage],
    ],
  );
  const { openaiTrace } = await import('../../scripts/refused-build.mjs');
  const trace = openaiTrace({ base: 'change', parent: 'a'.repeat(40) }, join(root, 'trace'));
  for (const turn of seen) trace.record(turn);
  assert.deepEqual(journalOf(env), [
    reserved(1),
    closed(1),
    reserved(2),
    { request: 2, unusable: 'failed', inputTokens: 3, outputTokens: 1 },
    reserved(3),
    answered(3, 'resp_1'),
    reserved(4),
    answered(4, 'resp_2'),
  ]);

  // The end of the session ends the wait, not the host.
  const short = environment('build-openai', 'build');
  const down = failing(short, 3, [answers(503, { 'retry-after': '20' })], { session: () => [] });
  const host = openaiHost(short, down.transport);
  const config = { ...request.config, limitSeconds: 1 };
  const stopped = await openaiAgent(host).play({ ...request, config }, place);
  assert.deepEqual([stopped.stopped, stopped.receipts.length], [true, 1]);
  assert.equal(await host.ready(build), true);
  assert.deepEqual(journalOf(short), [reserved(1), closed(1)]);
}

/** The two clients of the host name a lost connection as `attempt` reads it, at each moment it can be lost. */
async function connections() {
  let play;
  const stand = createServer((request, response) => play(request, response)).listen(0, '127.0.0.1');
  await once(stand, 'listening');
  const { port } = stand.address();
  mock.method(https, 'request', (_url, { agent: _agent, ...options }, given) =>
    local('http://127.0.0.1:' + port, options, given),
  );
  syncBuiltinESMExports();
  const options = (signal = AbortSignal.timeout(10_000)) => ({
    method: 'POST',
    headers: {},
    body: '{}',
    signal,
  });
  const url = 'http://127.0.0.1:' + port;
  try {
    for (const client of [fetch, callModel]) {
      const ask = async (signal) => (await attempt(client, url, options(signal))).text();
      play = (_request, response) => response.destroy();
      await assert.rejects(ask(), CutRequest);
      play = (_request, response) => {
        response.writeHead(200).write('the start');
        setTimeout(() => response.destroy(), 50);
      };
      await assert.rejects(ask(), CutRequest);
      play = (_request, response) => response.end('whole');
      assert.equal(await ask(), 'whole');
      // The end of the turn is not a cut.
      const turn = new AbortController();
      play = (_request, response) => {
        response.writeHead(200).write('the start');
        setTimeout(() => turn.abort(), 50);
      };
      await assert.rejects(ask(turn.signal), (error) => !(error instanceof CutRequest));
      // A server that says nothing, before its answer or in it, is not one that says something from time to time.
      const patient = async (silence) => (await attempt(client, url, options(), silence)).text();
      play = () => {};
      await assert.rejects(patient(100), SilentRequest);
      play = (_request, response) => response.writeHead(200).write('the start');
      await assert.rejects(patient(100), SilentRequest);
      play = async (_request, response) => {
        response.writeHead(200);
        for (let i = 0; i < 8; i++) {
          response.write('.');
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        response.end();
      };
      assert.equal(await patient(500), '........');
    }
  } finally {
    stand.closeAllConnections();
    stand.close();
  }
  await once(stand, 'close');
  for (const client of [fetch, callModel]) await assert.rejects(attempt(client, url, options()), CutRequest);
}

await {
  resent,
  rates,
  lasting,
  unexplained,
  definitive,
  free,
  endings,
  waits,
  session,
  connections,
}[trial]();
assert.deepEqual(strays, []);
console.log(trial);
