import { StateJournal } from '../../src/state-journal.js';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { startAuthProxy, type AuthProxy, type CredentialSource } from '../../src/auth-proxy.js';
import { holdRequest } from '../held-request.js';
import {
  Given,
  Then,
  When,
  assertMatches,
  stored,
  withComposedCredentials,
  type SandboxWorld,
} from './helpers.js';

/** Faux amont : enregistre méthode, chemin et en-têtes, répond en SSE avec un `usage`. */
interface Seen {
  method?: string;
  url?: string;
  headers?: IncomingHttpHeaders;
  body?: string;
}
const SSE = [
  'event: message_start',
  'data: {"type":"message_start","message":{"model":"claude-test","content":[],"usage":{"input_tokens":12,"cache_read_input_tokens":3,"cache_creation_input_tokens":2,"output_tokens":1}}}',
  '',
  'event: content_block_delta',
  'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"SECRET-CONTENT"}}',
  '',
  'event: message_delta',
  'data: {"type":"message_delta","usage":{"output_tokens":7}}',
  '',
].join('\n');

/** What the API answers to a credential it has revoked. */
const REVOKED = '{"type":"error","error":{"type":"authentication_error","message":"OAuth token revoked"}}';

/** Everything one proxy scenario shares; `proxy` is replaced when a step restarts it. */
interface ProxyScenario {
  seen: Seen[];
  proxy: AuthProxy | undefined;
  dir: string;
  token: string;
  response?: { status: number; text: string; headers?: IncomingHttpHeaders };
  /** What the host credential was asked with, call by call: the token just refused, or null for none. */
  asked?: (string | null)[];
  /** Sends the body of a request whose headers went first, and keeps its answer. */
  held?: () => Promise<void>;
  /** The answers the upstream gives first, one per request, before its usual ones. */
  next: UpstreamAnswer[];
}
/** An answer the fake upstream gives as it is: a refusal of the API, or a hostile copy of one. */
interface UpstreamAnswer {
  status: number;
  headers: Record<string, string>;
  body: string;
  /** Given, the body is sent as these pieces, each apart (`writeApart`), and `body` is not sent. */
  pieces?: readonly Buffer[];
}
export const scenario = (world: SandboxWorld) => stored<ProxyScenario>(world, 'proxy');
const running = (s: ProxyScenario): AuthProxy => {
  assert.ok(s.proxy, 'the auth proxy is not started');
  return s.proxy;
};

/** Under a folder the proxy creates, so that the folder's mode is the proxy's. */
const journalOf = (s: ProxyScenario) => new StateJournal(s.dir, '${state}/usage.jsonl');
const usageLogPath = (s: ProxyScenario) => journalOf(s).path;

/** Writes `pieces` one after the other, each 50 ms after the last: the proxy reads each as a chunk of its own. */
function writeApart(res: ServerResponse, pieces: readonly Buffer[]): void {
  const [first, ...rest] = pieces;
  if (first === undefined) return void res.end();
  res.write(first);
  setTimeout(() => writeApart(res, rest), 50);
}

const ROUTES = ['^/v1/messages/count_tokens$', '^/v1/messages(\\?[^#]*)?$'];
const POLICY = { bodyFields: ['model', 'messages', 'system', 'tools'], maxBodyBytes: 256 };

Given('a fake upstream answering with a server-sent-events stream that carries a usage', async function () {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-proxy-')));
  mkdirSync(join(dir, 'state'), { mode: 0o700 });
  const seen: Seen[] = [];
  const next: UpstreamAnswer[] = [];
  // `?json` answers a JSON message; `?break` cuts its answer after the headers; `?hold` never answers.
  const upstream: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      const url = req.url ?? '';
      const given = next.shift();
      if (given !== undefined) {
        res.writeHead(given.status, given.headers);
        if (given.pieces !== undefined) return writeApart(res, given.pieces);
        // A faithful upstream that reflects the model asked for, as the 404 of the API does.
        const model = String((JSON.parse(body || '{}') as { model?: unknown }).model);
        return res.end(given.body.replace('<model received>', model));
      }
      // A credential the upstream has revoked: the API answers 401 to it, in JSON, whatever the request.
      if (String(req.headers.authorization).startsWith('Bearer revoked-')) {
        res.writeHead(401, { 'content-type': 'application/json', 'x-request-id': 'r-401' });
        return res.end(REVOKED);
      }
      if (url.includes('hold')) return;
      if (url.includes('json')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end('{"model":"claude-json","content":[],"usage":{"input_tokens":4,"output_tokens":2}}');
      }
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'x-request-id': 'r1',
        te: 'trailers',
        'proxy-connection': 'x',
        upgrade: 'h2c',
        authorization: 'Bearer upstream-only',
        'accept-encoding': 'gzip',
        connection: 'close',
      });
      if (url.includes('break')) {
        res.write(SSE.slice(0, 40));
        return setTimeout(() => res.socket?.destroy(), 20);
      }
      res.end(SSE);
    });
  });
  await new Promise<void>((done) => upstream.listen(0, '127.0.0.1', done));
  this.state['upstream'] = (upstream.address() as AddressInfo).port;
  this.state['proxy'] = { seen, dir, token: '', proxy: undefined, next } satisfies ProxyScenario;
  // Run last-in first-out: the proxy (registered later) closes before its upstream, then the folder goes.
  this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  this.cleanups.push(
    () =>
      new Promise<void>((done) => {
        upstream.closeAllConnections();
        upstream.close(() => done());
      }),
  );
});

Given(
  'an auth proxy over that upstream with the session token {string} and the host credential {string}',
  async function (token: string, credential: string) {
    const s = scenario(this);
    s.token = token;
    s.proxy = await startAuthProxy({
      upstream: `http://127.0.0.1:${stored<number>(this, 'upstream')}`,
      routes: ROUTES,
      betas: ['oauth-2025-04-20'],
      policy: POLICY,
      sessionToken: token,
      credential: async () => ({ accessToken: credential }),
      usageLog: journalOf(s),
    });
    this.cleanups.push(() => running(s).close());
  },
);

Given(
  'the proxy is restarted with a host credential that fails with {string}',
  async function (detail: string) {
    const s = scenario(this);
    await running(s).close();
    s.proxy = await startAuthProxy({
      upstream: 'http://127.0.0.1:9',
      routes: ['^/v1/messages$'],
      betas: [],
      policy: POLICY,
      sessionToken: s.token,
      credential: async () => {
        throw new Error(detail);
      },
    });
  },
);

/** Restarts the proxy of the scenario over the same upstream, with a host credential of the step's own. */
async function restartWith(world: SandboxWorld, credential: CredentialSource): Promise<void> {
  const s = scenario(world);
  await running(s).close();
  s.proxy = await startAuthProxy({
    upstream: `http://127.0.0.1:${stored<number>(world, 'upstream')}`,
    routes: ROUTES,
    betas: ['oauth-2025-04-20'],
    policy: POLICY,
    sessionToken: s.token,
    credential,
    usageLog: journalOf(s),
  });
}

Given(
  'the proxy is restarted with the host credential {string}, renewed to {string} once the upstream has refused it',
  async function (first: string, renewed: string) {
    const asked: (string | null)[] = (scenario(this).asked = []);
    await restartWith(this, async (refused) => {
      asked.push(refused ?? null);
      return { accessToken: refused === first ? renewed : first };
    });
  },
);

Given(
  'the proxy is restarted with the host credential {string}, which cannot be read again once the upstream has refused it',
  async function (first: string) {
    const asked: (string | null)[] = (scenario(this).asked = []);
    await restartWith(this, async (refused) => {
      asked.push(refused ?? null);
      if (refused !== undefined) throw new Error('the keychain is locked');
      return { accessToken: first };
    });
  },
);

Given(
  'the proxy is restarted with the host credential {string}, renewed to {string} by a reading that revokes the session token',
  async function (first: string, renewed: string) {
    const s = scenario(this);
    const asked: (string | null)[] = (s.asked = []);
    await restartWith(this, async (refused) => {
      asked.push(refused ?? null);
      if (refused !== first) return { accessToken: first };
      running(s).revoke();
      return { accessToken: renewed };
    });
  },
);

Then('the host credential was asked for {string}', function (expected: string) {
  assert.deepEqual(scenario(this).asked, JSON.parse(expected));
});

Then('the usage log holds the statuses {string}, in that order', function (statuses: string) {
  const records = readFileSync(usageLogPath(scenario(this)), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => (JSON.parse(line) as { status: number }).status);
  assert.deepEqual(records, JSON.parse(statuses));
});

Given('the proxy is restarted without required betas', async function () {
  const s = scenario(this);
  await running(s).close();
  s.proxy = await startAuthProxy({
    upstream: `http://127.0.0.1:${stored<number>(this, 'upstream')}`,
    routes: ROUTES,
    betas: [],
    policy: POLICY,
    sessionToken: s.token,
    credential: async () => ({ accessToken: 'host-credential' }),
  });
});

Given('the proxy is restarted over an upstream that refuses connections', async function () {
  const s = scenario(this);
  await running(s).close();
  s.proxy = await startAuthProxy({
    upstream: 'http://127.0.0.1:9',
    routes: ROUTES,
    betas: [],
    policy: POLICY,
    sessionToken: s.token,
    credential: async () => ({ accessToken: 'host-credential' }),
  });
});

When('I POST a body of {int} bytes through the proxy', async function (size: number) {
  await send(this, '/v1/messages', { body: `{"model":"${'m'.repeat(size - 12)}"}` }, scenario(this).token);
});

/** node:http, not fetch: fetch refuses to set the hop-by-hop headers these scenarios need. */
When('I POST through the proxy with the raw headers:', async function (table: DataTable) {
  const s = scenario(this);
  const headers = Object.fromEntries(table.raw() as [string, string][]);
  s.response = await new Promise((done, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port: running(s).port,
        path: '/v1/messages',
        method: 'POST',
        headers: { 'x-api-key': s.token, ...headers },
      },
      (res) => {
        let text = '';
        res.on('data', (c: Buffer) => (text += c.toString()));
        res.on('end', () => done({ status: res.statusCode ?? 0, text, headers: res.headers }));
      },
    );
    req.on('error', reject);
    req.end('{}');
  });
});

Then('the proxy response has the header {string} {string}', function (name: string, value: string) {
  assert.equal(scenario(this).response?.headers?.[name], value);
});

Then('the proxy response has no header {string}', function (name: string) {
  assert.equal(scenario(this).response?.headers?.[name], undefined);
});

Then('the proxy response body is exactly:', function (expected: string) {
  assert.equal(scenario(this).response?.text, expected);
});

/** POST (or `init.method`) through the proxy and keep status and whole body. */
async function send(
  world: SandboxWorld,
  path: string,
  init: RequestInit,
  token: string | null,
): Promise<void> {
  const s = scenario(world);
  const headers: Record<string, string> = {};
  if (token !== null) Object.assign(headers, { 'x-api-key': token, 'content-type': 'application/json' });
  const res = await fetch(`http://127.0.0.1:${running(s).port}${path}`, {
    method: 'POST',
    ...init,
    headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
  });
  const headersOut = Object.fromEntries(res.headers);
  s.response = { status: res.status, text: await res.text(), headers: headersOut };
}

When('I POST through the proxy {string} with the body {string}', async function (path: string, body: string) {
  await send(this, path, { body }, scenario(this).token);
});

When(
  'I POST through the proxy {string} with the body {string} and the headers:',
  async function (path: string, body: string, table: DataTable) {
    await send(
      this,
      path,
      { body, headers: Object.fromEntries(table.raw() as [string, string][]) },
      scenario(this).token,
    );
  },
);

When(
  'I POST through the proxy {string} with the body {string} and the session token {string}',
  async function (path: string, body: string, token: string) {
    await send(this, path, { body }, token);
  },
);

When(
  'I POST through the proxy {string} with the body {string} and no authorization',
  async function (path: string, body: string) {
    await send(this, path, { body, headers: {} }, null);
  },
);

When(
  'I POST through the proxy {string} with the body {string} and the session token as a bearer authorization',
  async function (path: string, body: string) {
    const headers = { authorization: `Bearer ${scenario(this).token}` };
    await send(this, path, { body, headers }, null);
  },
);

When('I send {string} to {string} through the proxy', async function (method: string, path: string) {
  await send(this, path, method === 'GET' ? { method } : { method, body: '{}' }, scenario(this).token);
});

When('the session token is revoked', function () {
  running(scenario(this)).revoke();
});

const response = (world: SandboxWorld) => {
  const r = scenario(world).response;
  assert.ok(r, 'no request was sent');
  return r;
};

Then('the proxy response status is {int}', function (status: number) {
  assert.equal(response(this).status, status);
});

Then('the proxy response body is the upstream stream', function () {
  assert.equal(response(this).text, SSE);
});

Then('the proxy response body does contain {string}', function (text: string) {
  assert.ok(response(this).text.includes(text), response(this).text);
});

Then("the upstream request {int} has the upstream's host", function (i: number) {
  assert.equal(scenario(this).seen[i]?.headers?.['host'], `127.0.0.1:${stored<number>(this, 'upstream')}`);
});

Then('the upstream received {int} request(s)', function (count: number) {
  assert.equal(scenario(this).seen.length, count);
});

Then('the upstream received no request', function () {
  assert.deepEqual(scenario(this).seen, []);
});

Then('the upstream request {int} has the url {string}', function (i: number, url: string) {
  assert.equal(scenario(this).seen[i]?.url, url);
});

Then('the upstream request {int} has the body {string}', function (i: number, body: string) {
  assert.equal(scenario(this).seen[i]?.body, body);
});

Then(
  'the upstream request {int} has the header {string} {string}',
  function (i: number, name: string, value: string) {
    assert.equal(scenario(this).seen[i]?.headers?.[name], value);
  },
);

Then('the upstream request {int} has no header {string}', function (i: number, name: string) {
  assert.equal(scenario(this).seen[i]?.headers?.[name], undefined);
});

const usageLog = (world: SandboxWorld) => readFileSync(usageLogPath(scenario(world)), 'utf8');

Then('the usage log holds one record matching:', function (json: string) {
  const record = JSON.parse(usageLog(this).trim()) as Record<string, unknown>;
  assertMatches(record, JSON.parse(json));
  this.state['usageRecord'] = record;
});

Then('the usage log holds one record whose keys are exactly {string}', function (keys: string) {
  const record = JSON.parse(usageLog(this).trim()) as Record<string, unknown>;
  assert.deepEqual(Object.keys(record), keys.split(', '));
});

Then('the usage record has a string {string}', function (key: string) {
  assert.equal(typeof stored<Record<string, unknown>>(this, 'usageRecord')[key], 'string');
});

Then('the usage log does not contain {string}', function (text: string) {
  assert.ok(!usageLog(this).includes(text));
});

Then('the upstream request {int} has the method {string}', function (i: number, method: string) {
  assert.equal(scenario(this).seen[i]?.method, method);
});

Then(
  'the proxy response is a {string} whose message contains {string}',
  function (type: string, text: string) {
    const { error } = JSON.parse(response(this).text) as { error: { type: string; message: string } };
    assert.equal(error.type, type);
    assert.ok(error.message.includes(text), error.message);
  },
);

Given('the proxy is restarted over the upstream addressed as https', async function () {
  const s = scenario(this);
  await running(s).close();
  s.proxy = await startAuthProxy({
    upstream: `https://127.0.0.1:${stored<number>(this, 'upstream')}`,
    routes: ROUTES,
    betas: [],
    policy: POLICY,
    sessionToken: s.token,
    credential: async () => ({ accessToken: 'host-credential' }),
  });
});

Then('the usage log has the mode 600 and its folder the mode 700', function () {
  const file = usageLogPath(scenario(this));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(dirname(file)).mode & 0o777, 0o700);
});

/** Resolves with the connection error, or null when the connection was accepted. */
const connectError = (host: string, port: number): Promise<string | null> =>
  new Promise((done) => {
    const socket = connect({ host, port });
    socket.once('connect', () => {
      socket.destroy();
      done(null);
    });
    socket.once('error', (error: NodeJS.ErrnoException) => done(error.code ?? error.message));
  });

Then('the proxy refuses a connection on {}', async function (host: string) {
  assert.notEqual(await connectError(host, running(scenario(this)).port), null);
});

When(
  'I POST through the proxy {string} with the body {string} and the answer breaks',
  async function (path: string, body: string) {
    const s = scenario(this);
    const res = await fetch(`http://127.0.0.1:${running(s).port}${path}`, {
      method: 'POST',
      body,
      headers: { 'x-api-key': s.token },
    });
    this.state['cut'] = await res.text().then(
      () => false,
      () => true,
    );
  },
);

Then('the proxy answer was cut', function () {
  assert.equal(stored<boolean>(this, 'cut'), true);
});

When(
  'I POST through the proxy {string} with the body {string} without waiting',
  async function (path: string, body: string) {
    const s = scenario(this);
    this.state['inFlight'] = fetch(`http://127.0.0.1:${running(s).port}${path}`, {
      method: 'POST',
      body,
      headers: { 'x-api-key': s.token },
    }).then(
      (res) => res.text().then(() => 'answered'),
      () => 'cut',
    );
    for (let i = 0; i < 100 && s.seen.length === 0; i++) await new Promise((done) => setTimeout(done, 20));
  },
);

Then('the proxy closes within {int} ms', async function (ms: number) {
  const closed = running(scenario(this))
    .close()
    .then(() => 'closed');
  const late = new Promise((done) => setTimeout(() => done('late'), ms));
  assert.equal(await Promise.race([closed, late]), 'closed');
});

Then('the request in flight was cut', async function () {
  assert.equal(await stored<Promise<string>>(this, 'inFlight'), 'cut');
});

Then('starting a proxy whose usage log is under a file fails', async function () {
  const s = scenario(this);
  const file = join(s.dir, 'a-file');
  writeFileSync(file, '');
  await assert.rejects(
    startAuthProxy({
      upstream: `http://127.0.0.1:${stored<number>(this, 'upstream')}`,
      routes: ROUTES,
      betas: [],
      policy: POLICY,
      sessionToken: s.token,
      credential: async () => ({ accessToken: 'host-credential' }),
      usageLog: new StateJournal(file, '${state}/usage.jsonl'),
    }),
  );
});

Given('the usage log can no longer be written', function () {
  const file = usageLogPath(scenario(this));
  rmSync(file, { force: true });
  mkdirSync(file);
});

Given(
  'the proxy is restarted with a host credential whose reading revokes the session token',
  async function () {
    const s = scenario(this);
    await restartWith(this, async () => {
      running(s).revoke();
      return { accessToken: 'host-credential' };
    });
  },
);

/** Answer of node:http, kept as the proxy response of the scenario. */
const keep = (s: ProxyScenario, res: IncomingMessage, done: () => void) => {
  let text = '';
  res.on('data', (c: Buffer) => (text += c.toString()));
  res.on('end', () => {
    s.response = { status: res.statusCode ?? 0, text, headers: res.headers };
    done();
  });
};

/** The headers go first, and the body waits (`../held-request.ts`): the relay has judged the key at its entry. */
When(
  'I send through the proxy the headers of {string} to {string} and wait for the proxy to ask for the body',
  async function (body: string, path: string) {
    const s = scenario(this);
    const headers = { 'x-api-key': s.token, 'content-type': 'application/json' };
    const held = await holdRequest(running(s).port, path, headers, body);
    s.held = async () => {
      const answer = await held.send();
      s.response = { status: answer.status, text: answer.body, headers: answer.headers };
    };
  },
);

When('I send through the proxy the body I held', async function () {
  const held = scenario(this).held;
  assert.ok(held, 'no request is held');
  await held();
});

/** A body whose `marker` stands for bytes given in hexadecimal: bytes a quoted step text cannot carry. */
When(
  'I POST through the proxy {string} the body {string} where {string} is the bytes {string}',
  async function (path: string, text: string, marker: string, hex: string) {
    const s = scenario(this);
    const [before, after] = text.split(marker) as [string, string];
    const body = Buffer.concat([
      Buffer.from(before),
      Buffer.from(hex.replaceAll(' ', ''), 'hex'),
      Buffer.from(after),
    ]);
    await new Promise<void>((done, failed) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: running(s).port,
          path,
          method: 'POST',
          headers: { 'x-api-key': s.token, 'content-type': 'application/json' },
          agent: false,
        },
        (res) => keep(s, res, done),
      );
      req.on('error', failed);
      req.end(body);
    });
  },
);

Given(
  'the proxy is restarted in {string} scheme with the host credential {string} and the betas {string}',
  async function (scheme: string, credential: string, betas: string) {
    const s = scenario(this);
    await running(s).close();
    s.proxy = await startAuthProxy({
      upstream: `http://127.0.0.1:${stored<number>(this, 'upstream')}`,
      routes: ROUTES,
      betas: betas.split(',').filter(Boolean),
      scheme: scheme as 'bearer' | 'x-api-key',
      policy: POLICY,
      sessionToken: s.token,
      credential: async () => ({ accessToken: credential }),
      usageLog: journalOf(s),
    });
  },
);

Given(
  'the proxy is restarted in {string} scheme with a host credential that fails with {string}',
  async function (scheme: string, detail: string) {
    const s = scenario(this);
    await running(s).close();
    s.proxy = await startAuthProxy({
      upstream: 'http://127.0.0.1:9',
      routes: ['^/v1/messages$'],
      betas: [],
      scheme: scheme as 'bearer' | 'x-api-key',
      policy: POLICY,
      sessionToken: s.token,
      credential: async () => {
        throw new Error(detail);
      },
    });
  },
);

export const JSON_TYPE = { 'content-type': 'application/json' };

Given(
  'the upstream answers the next request with {int}, the request-id {string} and the body {string}',
  function (status: number, id: string, body: string) {
    scenario(this).next.push({
      status,
      headers: { ...JSON_TYPE, 'request-id': id },
      body: withComposedCredentials(body),
    });
  },
);

Given(
  'the upstream answers the next request with {int}, no request-id and the body {string}',
  function (status: number, body: string) {
    scenario(this).next.push({ status, headers: JSON_TYPE, body: withComposedCredentials(body) });
  },
);

Given(
  'the upstream answers the next request with {int} and an error whose message is {int} times {string}',
  function (status: number, times: number, text: string) {
    const body = JSON.stringify({
      type: 'error',
      error: { type: 'invalid_request_error', message: text.repeat(times) },
      request_id: 'req_big',
    });
    scenario(this).next.push({ status, headers: JSON_TYPE, body });
  },
);

Then(
  'the proxy counts {int} refused answer(s), the last read {string}',
  function (count: number, last: string) {
    assert.deepEqual(running(scenario(this)).refusals(), { count, last });
  },
);

Then('the proxy counts no refused answer', function () {
  assert.deepEqual(running(scenario(this)).refusals(), { count: 0 });
});

Then('the proxy response body is {string}', function (body: string) {
  assert.equal(response(this).text, body);
});

/** C0 but the line feed, DEL, C1, the line and paragraph separators and every format character (bidi, zero width). */
const RAW_CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]|\p{Cf}/u;

Then('the usage log holds no raw control, bidirectional or zero-width character', function () {
  assert.doesNotMatch(usageLog(this), RAW_CONTROL);
});

Then(
  'the last refused answer the proxy counts holds no raw control, bidirectional or zero-width character',
  function () {
    const { last } = running(scenario(this)).refusals();
    assert.ok(last !== undefined);
    assert.doesNotMatch(last, RAW_CONTROL);
  },
);

Then('the usage log is shorter than {int} bytes', function (bytes: number) {
  assert.ok(Buffer.byteLength(usageLog(this)) < bytes, `${Buffer.byteLength(usageLog(this))} bytes`);
});

Then(
  'the last refused answer the proxy counts reads {int} invalid_request_error, then {int} times {string} and {string} quoted, then request-id {word}',
  function (status: number, times: number, text: string, cut: string, id: string) {
    const { last } = running(scenario(this)).refusals();
    assert.equal(last, `${status} invalid_request_error "${text.repeat(times)}${cut}" request-id ${id}`);
  },
);

Given(
  'the upstream answers the next request with {int}, the request-id {string} and an error body of {int} bytes',
  function (status: number, id: string, bytes: number) {
    const head = '{"type":"error","error":{"type":"invalid_request_error","message":"';
    const body = `${head}${'a'.repeat(bytes - head.length - 3)}"}}`;
    scenario(this).next.push({ status, headers: { ...JSON_TYPE, 'request-id': id }, body });
  },
);

Then('the proxy response body is the {int} bytes the upstream sent', function (bytes: number) {
  const { response, seen } = scenario(this);
  assert.equal(seen.length, 1);
  assert.equal(Buffer.byteLength(response?.text ?? ''), bytes);
  assert.ok(response?.text.startsWith('{"type":"error"'));
});
