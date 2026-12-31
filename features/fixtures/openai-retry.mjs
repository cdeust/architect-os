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
import { attempt, patience } from '../../scripts/openai-retry.mjs';
import { calls as asks, says } from '../../packages/sandbox/features/steps/responses-host.ts';
import { memoryPlace } from '../../packages/sandbox/features/steps/tool-fixture.ts';
import {
  accessToken,
  build,
  environment,
  grant,
  journalOf,
  logged,
  now,
  review,
  root,
  server,
  strays,
  throttled,
  trial,
  urls,
} from './openai-api.mjs';

const refused = { message: 'HOSTED_OPENAI_RESPONSE_REFUSED' };
const reserved = (request) => ({ request, counted: 3 });
const closed = (request) => ({ request, unanswered: 'usage unknown' });
const answered = (request, id, model = build) => ({ request, id, model, inputTokens: 3, outputTokens: 2 });
const failed = (code, where = 'code') =>
  Object.assign(Error(accessToken), where === 'cause' ? { cause: { code } } : { code });
const soon = { 'retry-after-ms': '1' };
const answers =
  (status, headers = soon) =>
  () =>
    new Response(accessToken, { status, headers });
/** A reply whose connection is lost after this text. */
const lostAfter =
  (text, type = 'text/event-stream', error = failed('ECONNRESET')) =>
  () => {
    const body = new ReadableStream({
      start: (controller) => controller.enqueue(Buffer.from(text)),
      pull: (controller) => controller.error(error),
    });
    return new Response(body, { headers: { 'content-type': type } });
  };
const throws = (error) => () => {
  throw error;
};

/** The endpoints, where the first requests to the one of this index fail one after the other. */
function failing(env, index, failures, options) {
  const stand = server(env, options);
  const tried = [];
  const transport = async (url, init) => {
    if (url !== urls[index]) return stand.transport(url, init);
    tried.push(init);
    const failure = failures.shift();
    return failure ? failure(init) : stand.transport(url, init);
  };
  return { ...stand, transport, tried };
}

/** Each cut request has its own row, and is sent again on a new reservation with a new token. */
async function resent() {
  for (const failure of [
    throws(failed('ECONNRESET')),
    throws(failed('UND_ERR_SOCKET', 'cause')),
    lostAfter('event: response.created\n'),
    lostAfter('', 'text/event-stream', failed('UND_ERR_SOCKET', 'cause')),
    answers(500),
    answers(503, { ...soon, 'x-should-retry': 'true' }),
  ]) {
    const env = environment('generate-openai', 'plan');
    const { transport, tried, calls } = failing(env, 3, [failure, failure]);
    const host = openaiHost(env, transport);
    const answer = await host.answer(build, 'p', 30);
    assert.equal(answer.text, 'A message');
    assert.equal(tried.length, 3);
    assert.equal(new Set(tried.map(({ body }) => String(body))).size, 1);
    // The input is counted once.
    assert.deepEqual(calls, [0, 1, 2, 0, 1, 0, 1, 3]);
    assert.deepEqual(journalOf(env), [
      reserved(1),
      closed(1),
      reserved(2),
      closed(2),
      reserved(3),
      answered(3, 'resp_1'),
    ]);
    assert.equal(await host.ready(build), true);
  }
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
      if (index === 3) assert.deepEqual(journalOf(env), [reserved(1)]);
      else
        assert.ok(!existsSync(join(root, 'state', 'openai', env.GITHUB_RUN_ID + '-1-generate-openai.jsonl')));
    }
  }
}

/** The identity and the count cost nothing: they are asked again without a reservation. */
async function free() {
  for (const index of [0, 1, 2])
    for (const failure of [
      throws(failed('ETIMEDOUT')),
      answers(502),
      lostAfter('{"val', 'application/json'),
    ]) {
      const env = environment('generate-openai', 'plan');
      const { transport, tried } = failing(env, index, [failure, failure]);
      const host = openaiHost(env, transport);
      const [turn] = await host.reserveBatch([{ model: review, prompt: 'p' }], 30);
      assert.equal(tried.length, 3);
      assert.deepEqual(journalOf(env), [reserved(1)]);
      assert.equal((await turn()).text, 'A message');
      assert.deepEqual(journalOf(env), [reserved(1), answered(1, 'resp_1', review)]);
    }
}

/** No number of attempts ends it: the turn does, the declaration, or a 429 met by another request. */
async function endings() {
  const always = (failure) => ({ shift: () => failure });
  // Its time limit.
  const slow = environment('generate-openai', 'plan');
  const down = failing(slow, 3, always(answers(503, { 'retry-after-ms': '100' })));
  const host = openaiHost(slow, down.transport);
  await assert.rejects(host.answer(build, 'p', 1), refused);
  assert.ok(down.tried.length > 3 && down.tried.length <= 10, String(down.tried.length));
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
    // The next process of the job can go on: what was cut is closed.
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
    throttled,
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

/** What the server asks for, or else a delay that doubles; each is drawn in its upper half. */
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
  for (const wait of [undefined, undefined, 7, undefined, 1e12]) await pause({ wait });
  const [first, second, asked, fourth, longest] = slept.map(([wait]) => wait);
  for (const [wait, most] of [
    [first, 500],
    [second, 1000],
    [fourth, 4000],
  ])
    assert.ok(wait >= most / 2 && wait <= most, `${wait} for ${most}`);
  // A longer timer of Node would end at once.
  assert.deepEqual([asked, longest], [7, 2_147_483_000]);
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
  const { transport, answers: whole } = failing(env, 3, [cut], { session: () => replies.shift() });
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
      [2, 'completed', 3],
      [3, 'completed', 3],
    ],
  );
  const usage = { inputTokens: 3, outputTokens: 2 };
  assert.deepEqual(
    seen.map(({ status, usage }) => [status, usage]),
    [
      ['unanswered', null],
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
    answered(2, 'resp_1'),
    reserved(3),
    answered(3, 'resp_2'),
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
    }
  } finally {
    stand.closeAllConnections();
    stand.close();
  }
  await once(stand, 'close');
  for (const client of [fetch, callModel]) await assert.rejects(attempt(client, url, options()), CutRequest);
}

await { resent, definitive, free, endings, waits, session, connections }[trial]();
assert.deepEqual(strays, []);
console.log(trial);
