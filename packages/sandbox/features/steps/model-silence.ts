import { codexModels } from '@architect-os/contracts';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { Socket, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { ResponsesProxy, type ResponseReceipt } from '../../src/responses-proxy.js';
import { Given, stored, Then, When, type SandboxWorld } from './helpers.js';

const [MODEL] = codexModels;
const PROVIDER = 'api.openai.com';
const BODY = JSON.stringify({ model: MODEL, store: false, stream: true, input: [] });
const COMMENT = ': thinking\n\n';
const ANSWER =
  'data: ' +
  JSON.stringify({
    type: 'response.completed',
    response: {
      model: MODEL,
      status: 'completed',
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    },
  }) +
  '\n\n';
const EVENTS = { 'content-type': 'text/event-stream' };

/** The silence of the provider, 300 times shorter than the 750 s it stands for. */
const SILENCE_MS = 2500;
/** What any limit of a client becomes in that shorter time: the 300 s after which Node's own gives up last 1 s. */
const SHORTER = 300;

type Reply = (response: ServerResponse) => void;
const silentAmid: Reply = (response) => {
  response.writeHead(200, EVENTS).write(COMMENT);
  setTimeout(() => response.end(ANSWER), SILENCE_MS);
};
const REPLIES: Record<string, Reply> = {
  'answers at once': (response) => response.writeHead(200, EVENTS).end(COMMENT + ANSWER),
  'is silent before its answer longer than Node': (response) =>
    setTimeout(() => response.writeHead(200, EVENTS).end(COMMENT + ANSWER), SILENCE_MS),
  'is silent in the middle of its answer longer than Node': silentAmid,
  'never says anything': () => {},
  'gives a redirection to another address': (response) =>
    response.writeHead(307, { location: '/elsewhere', 'content-type': 'text/event-stream' }).end(ANSWER),
  'gives an answer that has no body': (response) => response.writeHead(204, EVENTS).end(),
  'gives an answer cut before its end': (response) => {
    response.writeHead(200, { ...EVENTS, 'content-length': '9999' }).write(COMMENT);
    setTimeout(() => response.destroy(), 20);
  },
  'gives the certificate of another host': (response) => response.writeHead(200, EVENTS).end(ANSWER),
};

interface Seen {
  method?: string | undefined;
  url?: string | undefined;
  headers: IncomingMessage['headers'];
  body: string;
}
/** The provider, reached over TLS or not: what it got, and the connections it holds. */
interface Provider {
  seen: Seen[];
  open: Set<Socket>;
}
interface Outcome {
  receipt?: ResponseReceipt;
  error?: Error;
  got: string;
  status?: number;
  records: ResponseReceipt[];
  signal: AbortSignal;
}

function certificate(world: SandboxWorld, host: string) {
  const dir = mkdtempSync(join(tmpdir(), 'aos-provider-'));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const [key, cert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')];
  execFileSync(
    'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=' + host]
      .concat(['-addext', 'subjectAltName=DNS:' + host])
      .concat(['-keyout', key, '-out', cert]),
    { stdio: 'pipe' },
  );
  return { key: readFileSync(key, 'utf8'), cert: readFileSync(cert, 'utf8') };
}

async function serve(world: SandboxWorld, provider: Provider, server: Server, reply: Reply) {
  server.on('request', async (request: IncomingMessage, response: ServerResponse) => {
    const { method, url, headers } = request;
    provider.seen.push({ method, url, headers, body: Buffer.concat(await request.toArray()).toString() });
    reply(response);
  });
  server.on('connection', (socket: Socket) => {
    provider.open.add(socket);
    socket.on('close', () => provider.open.delete(socket));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  world.cleanups.push(() => {
    server.closeAllConnections();
    server.close();
  });
  return (server.address() as AddressInfo).port;
}

/** Whichever client of Node the host uses reaches the stand-in under the name of the provider, and nothing else. */
function redirectClients(world: SandboxWorld, secure: number, plain: number, ca: string) {
  const { request } = https;
  const secured = mock.method(https, 'request', ((
    url: string | URL,
    options: https.RequestOptions,
    answered: (response: IncomingMessage) => void,
  ) => {
    assert.equal(new URL(url).hostname, PROVIDER);
    const lookup = (_host: string, _options: unknown, found: (...args: unknown[]) => void) =>
      found(null, [{ address: '127.0.0.1', family: 4 }]);
    return request(
      url,
      { ...options, port: secure, defaultPort: secure, lookup, ca } as https.RequestOptions,
      answered,
    );
  }) as typeof https.request);
  syncBuiltinESMExports();
  const local = globalThis.fetch;
  const fetched = mock.method(globalThis, 'fetch', (_url: string, init?: RequestInit) =>
    local('http://127.0.0.1:' + plain + '/v1/responses', init),
  );
  world.cleanups.push(() => {
    secured.mock.restore();
    syncBuiltinESMExports();
    fetched.mock.restore();
  });
}

/** Shortens the limits of both clients as the silence is: those of `fetch`, and any a socket is given. */
async function shortenLimits(world: SandboxWorld) {
  // The dispatcher `fetch` creates at its first use, 300 s for each limit (undici, docs/docs/api/Client.md).
  await fetch('data:,');
  type Dispatcher = { constructor: new (options: object) => Dispatcher };
  const holder = globalThis as unknown as Record<symbol, Dispatcher>;
  const key = Symbol.for('undici.globalDispatcher.2');
  const usual = holder[key]!;
  const limit = 300_000 / SHORTER;
  holder[key] = new usual.constructor({ headersTimeout: limit, bodyTimeout: limit });
  const idle = Socket.prototype.setTimeout;
  const sockets = mock.method(
    Socket.prototype,
    'setTimeout',
    function (this: Socket, ms: number, run?: () => void) {
      return idle.call(this, ms / SHORTER, run);
    },
  );
  world.cleanups.push(() => {
    holder[key] = usual;
    sockets.mock.restore();
  });
}

async function provide(world: SandboxWorld, kind: string) {
  const reply = REPLIES[kind];
  assert.ok(reply, kind);
  const tls = certificate(world, kind.includes('another host') ? 'other.example' : PROVIDER);
  const provider: Provider = { seen: [], open: new Set() };
  const secure = await serve(world, provider, https.createServer(tls), reply);
  const plain = await serve(world, provider, http.createServer(), reply);
  redirectClients(world, secure, plain, tls.cert);
  world.state['provider'] = provider;
  return plain;
}

Given(
  "a model provider that is silent {} longer than Node's own client waits",
  async function (where: string) {
    await shortenLimits(this);
    const plain = await provide(this, 'is silent ' + where + ' longer than Node');
    // The witness of that silence: Node's own client gives up on it.
    await assert.rejects(
      fetch('http://127.0.0.1:' + plain, { method: 'POST', body: BODY }).then((r) => r.text()),
      (error: Error) => /Timeout/.test((error.cause as Error)?.name),
    );
  },
);
Given('a model provider that gives {}', async function (kind: string) {
  await provide(this, 'gives ' + kind);
});
Given('a model provider that never says anything', async function () {
  await provide(this, 'never says anything');
});
Given('a model provider that answers at once', async function () {
  const kept = mock.method(Socket.prototype, 'setKeepAlive');
  this.state['kept'] = kept;
  this.cleanups.push(() => kept.mock.restore());
  await provide(this, 'answers at once');
});

async function relay(world: SandboxWorld, end?: string) {
  const records: ResponseReceipt[] = [];
  const seconds = end === 'the time of the session' ? 1 : 30;
  const proxy = new ResponsesProxy(
    MODEL,
    { requests: 2, tokens: 99, bytes: 99999, seconds },
    async () => 'fixture-account',
    (receipt) => records.push(receipt),
  );
  const outcome: Outcome = { got: '', records, signal: proxy.signal };
  if (end === 'the withdrawal of the right')
    void (async () => {
      const provider = stored<Provider>(world, 'provider');
      while (provider.seen.length === 0) await delay(10);
      proxy.revoke();
    })();
  try {
    outcome.receipt = await proxy.relay(
      {
        method: 'POST',
        path: '/v1/responses',
        token: proxy.token,
        headers: { 'x-codex-turn-state': 'turn' },
        body: Buffer.from(BODY),
      },
      {
        start: async (status) => void (outcome.status = status),
        write: async (chunk) => void (outcome.got += Buffer.from(chunk).toString()),
      },
    );
  } catch (error) {
    outcome.error = error as Error;
  }
  world.state['outcome'] = outcome;
}
When('the host relays a call of the guest to that provider', async function () {
  await relay(this);
});
When('the host relays a call of the guest to that provider until {}', async function (end: string) {
  await relay(this, end);
});

Then('the guest gets the whole answer and the call is recorded as {string}', function (terminal: string) {
  const { error, got, status, receipt, records } = stored<Outcome>(this, 'outcome');
  assert.equal(error, undefined);
  assert.equal(status, 200);
  assert.equal(got, COMMENT + ANSWER);
  assert.equal(receipt?.terminal, terminal);
  assert.deepEqual(records, [receipt]);
});
Then(
  'the call is refused with {string} and its connection is closed',
  { timeout: 10_000 },
  async function (code: string) {
    const { error, signal, records } = stored<Outcome>(this, 'outcome');
    const provider = stored<Provider>(this, 'provider');
    assert.equal(error?.message, code);
    assert.ok(signal.aborted);
    assert.equal(records[0]?.terminal, 'interrupted');
    assert.ok(provider.seen.length <= 1, 'the provider got one request at most');
    while (provider.open.size > 0) await delay(10);
  },
);
Then(
  'the provider got the request of the guest, the credential of the host and a connection that is kept alive',
  function () {
    const { error } = stored<Outcome>(this, 'outcome');
    assert.equal(error, undefined);
    assert.deepEqual(stored<Provider>(this, 'provider').seen, [
      {
        method: 'POST',
        url: '/v1/responses',
        headers: {
          host: PROVIDER,
          connection: 'close',
          'user-agent': 'node',
          'x-codex-turn-state': 'turn',
          authorization: 'Bearer fixture-account',
          'content-type': 'application/json',
          accept: 'text/event-stream',
          'accept-encoding': 'identity',
          'content-length': String(BODY.length),
        },
        body: BODY,
      },
    ]);
    const kept = stored<{ mock: { calls: { arguments: unknown[] }[] } }>(this, 'kept');
    assert.ok(kept.mock.calls.some(({ arguments: [on, after] }) => on === true && after === 60_000));
  },
);
