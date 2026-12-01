import assert from 'node:assert/strict';
import { chmodSync, rmSync, writeFileSync } from 'node:fs';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { UsageRecordSchema } from '@architect-os/contracts';
import type { StartedBroker } from '../../src/main.js';
import type { BrokerConfig } from '../../src/infrastructure/config.js';
import { holdRequest, type Held } from '../../../../packages/sandbox/features/held-request.js';
import {
  fakeUpstream,
  keyFile,
  send,
  startTestBroker,
  testConfig,
  type Answer,
  type UpstreamAnswer,
} from './harness.js';
import { Given, Then, When, slot, type BrokerWorld } from './helpers.js';

class BrokerScenario {
  upstream: Awaited<ReturnType<typeof fakeUpstream>> | undefined;
  key = '';
  keyPath = '';
  broker: StartedBroker | undefined;
  client: Client | undefined;
  usage: unknown[] = [];
  answers: Answer[] = [];
  tokens: string[] = [];
  toolResult: { isError?: boolean; text: string } | undefined;
  /** A request whose headers are sent and whose body is held. */
  held: Held | undefined;
  /** A request the upstream has received and not answered yet. */
  atUpstream: Promise<Answer> | undefined;
}
const scenario = (world: BrokerWorld) => slot(world, 'broker', () => new BrokerScenario());
const must = <T>(value: T | undefined, what: string): T => {
  assert.ok(value !== undefined, `${what} must be given first`);
  return value;
};

Given('a fake upstream answering a JSON message', async function () {
  const upstream = await fakeUpstream();
  scenario(this).upstream = upstream;
  this.cleanups.push(() => upstream.close());
});

/** Starts a broker over the upstream of the scenario, its key in a file of its own, from the committed configuration as `change` alters it. */
async function startBroker(
  world: BrokerWorld,
  key: string,
  change: (committed: BrokerConfig) => BrokerConfig = (committed) => committed,
): Promise<void> {
  const s = scenario(world);
  const file = keyFile(key);
  world.cleanups.push(file.remove);
  s.key = key;
  s.keyPath = file.file;
  const started = await startTestBroker(change(testConfig(must(s.upstream, 'an upstream').url, file.file)));
  Object.assign(s, { broker: started.broker, client: started.client, usage: started.usage });
  world.cleanups.push(() => started.broker.close());
}

Given('a broker over that upstream with the key {string}', async function (key: string) {
  await startBroker(this, key);
});

Given(
  'a broker over that upstream with the key {string} and a budget of {int} requests per token',
  async function (key: string, requests: number) {
    await startBroker(this, key, (committed) => ({
      ...committed,
      bounds: { ...committed.bounds, requestsPerToken: requests },
    }));
  },
);

Given(
  'a broker over that upstream with the key {string} and no route without max_tokens',
  async function (key: string) {
    await startBroker(this, key, (committed) => ({
      ...committed,
      bounds: { ...committed.bounds, routesWithoutMaxTokens: [] },
    }));
  },
);

/** The OAuth token of a scenario, composed at run time: the committed tree holds no credential shape. */
const OAUTH_TOKEN = `${['sk', 'ant', 'oat01'].join('-')}-token-of-the-scenario`;

Given(
  'a broker over that upstream that sends the OAuth token of the scenario as a bearer',
  async function () {
    await startBroker(this, OAUTH_TOKEN, (committed) => ({ ...committed, scheme: 'bearer' as const }));
  },
);

const ANSWER_NAMES: Record<string, UpstreamAnswer> = {
  'a JSON message': 'json',
  'a stream of events': 'sse',
  'an API error': 'error',
};

Given('the fake upstream answers {}', function (name: string) {
  const kind = ANSWER_NAMES[name];
  assert.ok(kind !== undefined, `no upstream answer named "${name}"`);
  must(scenario(this).upstream, 'an upstream').answer(kind);
});

Then('the gateway sees the MCP server {string} version {string}', function (name: string, version: string) {
  assert.deepEqual(must(scenario(this).client, 'a gateway').getServerVersion(), { name, version });
});

/** The text of a tool result, and whether it is an error. */
async function callTool(world: BrokerWorld, name: string, args: Record<string, unknown>) {
  const s = scenario(world);
  const result = (await must(s.client, 'a gateway').callTool({ name, arguments: args })) as {
    isError?: boolean;
    content: { type: string; text: string }[];
  };
  s.toolResult = {
    ...(result.isError === undefined ? {} : { isError: result.isError }),
    text: result.content[0]?.text ?? '',
  };
  return s.toolResult;
}

const grant = async (world: BrokerWorld, token: string, task: string, parent?: string) => {
  scenario(world).tokens.push(token);
  return callTool(world, 'token_grant', { token, task, ...(parent === undefined ? {} : { parent }) });
};

Given(
  'the gateway grants the token {string} to the task {string} called by {string}',
  async function (token: string, task: string, parent: string) {
    const result = await grant(this, token, task, parent);
    // A Given that must hold: the first grant of a token succeeds. A When below checks a refused one.
    if (scenario(this).tokens.filter((t) => t === token).length === 1)
      assert.deepEqual(result, { text: '{"granted":true}' });
  },
);

Given(
  'the gateway grants the token {string} to the task {string}',
  async function (token: string, task: string) {
    assert.deepEqual(await grant(this, token, task), { text: '{"granted":true}' });
  },
);

When('the gateway revokes the token {string}', async function (token: string) {
  await callTool(this, 'token_revoke', { token });
});

Then('the broker answered the revocation with {string}', function (text: string) {
  assert.deepEqual(scenario(this).toolResult, { text });
});

Then('the grant is refused with {string}', function (text: string) {
  assert.deepEqual(scenario(this).toolResult, { isError: true, text });
});

When('the gateway calls token_grant with {string}', async function (args: string) {
  scenario(this).tokens.push('tok_hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh');
  await callTool(this, 'token_grant', JSON.parse(args) as Record<string, unknown>);
});

Then('the grant is refused by the schema', function () {
  const result = must(scenario(this).toolResult, 'a tool result');
  assert.equal(result.isError, true);
  assert.match(result.text, /Input validation error/);
});

const port = (world: BrokerWorld) => must(scenario(world).broker, 'a broker').relay.port;

const post = async (
  world: BrokerWorld,
  method: string,
  path: string,
  headers: Record<string, string>,
  body: string,
) => {
  scenario(world).answers.push(await send(port(world), method, path, headers, body));
};

When(
  'the worker posts {string} to {string} with the token {string}',
  async function (body: string, path: string, token: string) {
    await post(this, 'POST', path, { 'x-api-key': token, 'content-type': 'application/json' }, body);
  },
);

When(
  'the worker posts {string} to {string} with the headers {string}',
  async function (body: string, path: string, pairs: string) {
    const headers = Object.fromEntries(pairs.split(', ').map((pair) => pair.split('=') as [string, string]));
    await post(this, 'POST', path, headers, body);
  },
);

When(
  'the worker sends {string} to {string} with the token {string}',
  async function (method: string, path: string, token: string) {
    await post(this, method, path, { 'x-api-key': token }, method === 'GET' ? '' : '{}');
  },
);

const lastAnswer = (world: BrokerWorld) => must(scenario(world).answers.at(-1), 'an answer');

Then('the broker answers 200 with the body of the upstream', function () {
  const answer = lastAnswer(this);
  assert.equal(answer.status, 200);
  assert.match(answer.body, /SECRET-CONTENT/);
});

Then('the broker answers {int} {string}', function (status: number, type: string) {
  const answer = lastAnswer(this);
  assert.equal(answer.status, status);
  assert.equal((JSON.parse(answer.body) as { error: { type: string } }).error.type, type);
});

Then('the broker answers {int} with exactly:', function (status: number, body: string) {
  assert.deepEqual([lastAnswer(this).status, lastAnswer(this).body], [status, body]);
});

const upstreamRequests = (world: BrokerWorld) => must(scenario(world).upstream, 'an upstream').requests;

Then(
  'the upstream received one POST to {string} with the body {string}',
  function (url: string, body: string) {
    const requests = upstreamRequests(this);
    assert.deepEqual(
      requests.map(({ method, url, body }) => ({ method, url, body })),
      [{ method: 'POST', url, body }],
    );
  },
);

Then(
  'the upstream request carried the OAuth token of the scenario as its bearer and no x-api-key',
  function () {
    const key = OAUTH_TOKEN;
    const [request] = upstreamRequests(this);
    assert.deepEqual(
      [request?.headers['authorization'], request?.headers['x-api-key']],
      [`Bearer ${key}`, undefined],
    );
  },
);

Then(
  'the upstream request carried the key {string} in x-api-key and no authorization',
  function (key: string) {
    const [request] = upstreamRequests(this);
    assert.deepEqual([request?.headers['x-api-key'], request?.headers['authorization']], [key, undefined]);
  },
);

Then('the upstream of the broker received no request', function () {
  assert.deepEqual(upstreamRequests(this), []);
});

/** The usage records, once the notifications sent with the answers have arrived. */
async function usage(world: BrokerWorld): Promise<unknown[]> {
  await new Promise((settled) => setTimeout(settled, 50));
  return scenario(world).usage;
}

Then('the gateway got one usage record matching:', async function (expected: string) {
  const records = (await usage(this)) as Record<string, unknown>[];
  assert.equal(records.length, 1, JSON.stringify(records));
  const want = JSON.parse(expected) as Record<string, unknown>;
  const record = records[0] as Record<string, unknown>;
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((key) => [key, record[key]])), want);
  assert.equal(typeof record['at'], 'string');
});

Then('the usage record has no parent', async function () {
  const [record] = (await usage(this)) as Record<string, unknown>[];
  assert.equal('parent' in (record ?? {}), false);
});

Then('the gateway got no usage record', async function () {
  assert.deepEqual(await usage(this), []);
});

Then('every usage record is valid against the contract of the broker', async function () {
  for (const record of await usage(this)) UsageRecordSchema.parse(record);
});

Then('no usage record and no answer holds the key, the token or the content', async function () {
  const s = scenario(this);
  const text = JSON.stringify([await usage(this), s.answers.map((a) => [a.headers, a.status])]);
  for (const secret of [s.key, ...s.tokens]) assert.ok(!text.includes(secret), 'a secret leaked');
  assert.ok(!JSON.stringify(await usage(this)).includes('SECRET-CONTENT'), 'content in a usage record');
});

/** The key a renewed key file holds: it contains the first, so the scenarios that look for a leaked key see both. */
const renewedKey = (key: string) => `${key}-renewed`;

Given('the key file of the broker is {}', function (change: string) {
  const s = scenario(this);
  const path = s.keyPath;
  if (change === 'removed') rmSync(path);
  // The mode at creation: a key file readable by its group is refused (src/infrastructure/key-file.ts).
  else if (change === 'written again') writeFileSync(path, s.key, { mode: 0o600 });
  else if (change === 'readable by its group') chmodSync(path, 0o640);
  else if (change === 'emptied') writeFileSync(path, '\n');
  // Another key in the same file: what the relay reads again once the upstream refused the first.
  else if (change === 'renewed') writeFileSync(path, renewedKey(s.key), { mode: 0o600 });
  else assert.fail(`no key file change named "${change}"`);
});

Then('the broker refuses it by its bound {string}', function (code: string) {
  const answer = lastAnswer(this);
  assert.deepEqual(
    [answer.status, JSON.parse(answer.body)],
    [
      403,
      {
        type: 'error',
        error: { type: 'permission_error', message: `refused by the bound of the key: ${code}` },
      },
    ],
  );
});

Then('the upstream of the broker received {int} requests', function (count: number) {
  assert.equal(upstreamRequests(this).length, count);
});

Then('the broker answers the statuses {string}', function (statuses: string) {
  assert.deepEqual(
    scenario(this).answers.map((answer) => answer.status),
    statuses.split(',').map(Number),
  );
});

Then('the gateway got the usage records with the error types {string}', async function (types: string) {
  const records = (await usage(this)) as Record<string, unknown>[];
  assert.deepEqual(
    records.map((record) => record['error_type'] ?? '-'),
    types.split(','),
  );
});

Then('the message of the refusal of the broker is {string}', function (message: string) {
  assert.equal((JSON.parse(lastAnswer(this).body) as { error: { message: string } }).error.message, message);
});

When(
  'the worker posts to {string} with the token {string} the body:',
  async function (path: string, token: string, body: string) {
    await post(this, 'POST', path, { 'x-api-key': token, 'content-type': 'application/json' }, body);
  },
);

Then('the upstream received one POST to {string} with the body:', function (url: string, body: string) {
  assert.deepEqual(
    upstreamRequests(this).map(({ method, url, body }) => ({ method, url, body })),
    [{ method: 'POST', url, body }],
  );
});

When(
  'the worker sends the headers of {string} to {string} with the token {string} and waits for the broker to ask for the body',
  async function (body: string, path: string, token: string) {
    scenario(this).held = await holdRequest(
      port(this),
      path,
      { 'x-api-key': token, 'content-type': 'application/json' },
      body,
    );
  },
);

When('the worker sends the body it held', async function () {
  scenario(this).answers.push(await must(scenario(this).held, 'a held request').send());
});

Given('the fake upstream refuses the key {string} and holds its answer', function (key: string) {
  must(scenario(this).upstream, 'an upstream').refuse(key);
});

When(
  'the worker posts {string} to {string} with the token {string} and the upstream has received it',
  async function (body: string, path: string, token: string) {
    const s = scenario(this);
    const upstream = must(s.upstream, 'an upstream');
    const next = upstream.requests.length + 1;
    s.atUpstream = send(
      port(this),
      'POST',
      path,
      { 'x-api-key': token, 'content-type': 'application/json' },
      body,
    );
    await upstream.received(next);
  },
);

When('the fake upstream gives the answer it held', async function () {
  const s = scenario(this);
  must(s.upstream, 'an upstream').release();
  s.answers.push(await must(s.atUpstream, 'a request at the upstream'));
});

Then('the upstream requests carried the keys of the file, the first then the renewed one', function () {
  const key = scenario(this).key;
  assert.deepEqual(
    upstreamRequests(this).map((request) => request.headers['x-api-key']),
    [key, renewedKey(key)],
  );
});

Then(
  'the gateway got the usage records {string}, each a status and its task',
  async function (expected: string) {
    const records = (await usage(this)) as Record<string, unknown>[];
    assert.deepEqual(
      records.map((record) => `${String(record['status'])}:${String(record['task'])}`),
      expected.split(','),
    );
  },
);
