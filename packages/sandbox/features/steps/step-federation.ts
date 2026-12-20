import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import { mock } from 'node:test';
import type { IncomingMessage, OutgoingHttpHeaders } from 'node:http';
import { startAuthProxy } from '../../src/auth-proxy.js';
import { processDependencies, runCodeTool } from '../../src/code-tool.js';
import { stepFederation } from '../../src/spec-federation.js';
import { Then } from './helpers.js';

const settings = {
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://pipelines.actions.githubusercontent.com/job/idtoken',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'runner-only',
  RULE: 'rule',
  ORGANIZATION: 'org',
  ACCOUNT: 'account',
  WORKSPACE: 'workspace',
};

const refused = { message: 'SPEC_FEDERATION_REFUSED' };
const live = () => new AbortController().signal;
Then('the builder and reviewer use the session credential without consulting a local login', async () => {
  for (const role of ['code.json', 'review.json']) {
    const proc = {
      env: { ARCHITECT_OS_CLAUDE_AUTH: 'disallowed-test-mode' },
      argv: [process.execPath, 'step'],
      execPath: process.execPath,
      cwd: () => process.cwd(),
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    };
    const controller = new AbortController();
    const source = stepFederation(settings, controller.signal, async () =>
      assert.fail('Unexpected exchange'),
    );
    const deps = processDependencies(proc, () => false, role, undefined, undefined, source);
    assert.equal(deps.scheme, 'bearer');
    assert.equal(deps.credential, source);
    controller.abort();
    await assert.rejects(runCodeTool({ ...deps, startProxy: async () => assert.fail('Unexpected proxy') }), {
      message:
        "ISOLATION_UNAVAILABLE: identifiant de l'hôte illisible (SPEC_FEDERATION_REFUSED) : vérifier l’identité fédérée du job et sa durée de validité",
    });
  }
});
const lease = (id: number) => Response.json({ access_token: 'access-' + id, expires_in: 300 });
const actions = () => Response.json({ value: 'assertion' });
type RequestOptions = { method: string; headers: OutgoingHttpHeaders; signal: AbortSignal };

Then('one Step refresh replaces the rejected token and ignores a late refusal', async function () {
  const calls: string[] = [];
  let time = 0;
  const session = live();
  let read!: ReturnType<typeof stepFederation>;
  assert.doesNotThrow(() => {
    read = stepFederation(
      settings,
      session,
      async (_url, init) => {
        calls.push(init!.method!);
        return init!.method === 'GET' ? actions() : lease(calls.length);
      },
      () => time,
    );
  });
  assert.equal(typeof read, 'function');
  assert.equal(typeof read.federation?.invalidate, 'function');
  // The host checks a credential before launching the sandbox. Its deadline already applies at that point.
  const preflight = read().then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  const observing = getEventListeners(session, 'abort').length;
  assert.ok(observing > 0, 'preflight did not register the session deadline');
  const result = await preflight;
  assert.ok('value' in result, 'preflight rejected a valid exchange');
  assert.deepEqual(getEventListeners(session, 'abort'), []);
  const first = result.value;
  assert.deepEqual(first, { accessToken: 'access-2' });
  const fresh = { accessToken: 'access-4' };
  assert.deepEqual(await Promise.all([read(first.accessToken), read(first.accessToken), read()]), [
    fresh,
    fresh,
    fresh,
  ]);
  assert.deepEqual(await read(first.accessToken), fresh);
  assert.deepEqual(calls, ['GET', 'POST', 'GET', 'POST']);
  time = 300_000;
  assert.deepEqual(await read(), { accessToken: 'access-6' });
});

Then('the next Step call after a failed refresh must exchange again', async function () {
  let count = 0;
  const read = stepFederation(settings, live(), async (_url, init) => {
    if (init!.method === 'GET') return actions();
    if (++count === 2) throw Error('private');
    return lease(count);
  });
  const first = await read();
  await assert.rejects(read(first.accessToken), refused);
  assert.deepEqual(await read(), { accessToken: 'access-3' });
});

Then('Step refuses the duplicate and forgets it before another turn', async function () {
  let count = 0;
  const read = stepFederation(settings, live(), async (_url, init) => {
    if (init!.method === 'GET') return actions();
    return lease(++count === 2 ? 1 : count);
  });
  const first = await read();
  await Promise.all([assert.rejects(read(first.accessToken), refused), assert.rejects(read(), refused)]);
  assert.equal(count, 2);
  assert.deepEqual(await read(), { accessToken: 'access-3' });
});

Then('cancelling a Step exchange releases only its own callers', async function () {
  const session = new AbortController();
  const request = new AbortController();
  const active: AbortSignal[] = [];
  const read = stepFederation(settings, session.signal, async (_url, init) => {
    if (init!.method === 'POST') return lease(1);
    active.push(init!.signal!);
    return actions();
  });
  const one = assert.rejects(read(undefined, request.signal), refused);
  const two = read(undefined, live());
  request.abort('private');
  await one;
  assert.equal(active.length, 1);
  assert.deepEqual(await two, { accessToken: 'access-1' });
  const three = assert.rejects(read('access-1', live()), refused);
  session.abort('private');
  await three;
  assert.equal(active[1]!.aborted, true);
  await assert.rejects(read(), refused);
  assert.equal(active.length, 2);
});

const options = () => ({
  upstream: 'https://api.anthropic.com',
  sessionToken: 'only-for-the-sandbox',
  routes: ['^/v1/'],
  betas: ['oauth-2025-04-20'],
  policy: { maxBodyBytes: 512, bodyFields: ['model'] },
});

Then('closing the Step proxy abandons its pending exchange', async function () {
  let start!: (signal: AbortSignal) => void;
  let release!: (response: Response) => void;
  const started = new Promise<AbortSignal>((resolve) => {
    start = resolve;
  });
  const response = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const session = new AbortController();
  const credential = stepFederation(settings, session.signal, async (_url, init) => {
    start(init!.signal!);
    return response;
  });
  const proxy = await startAuthProxy({ ...options(), credential });
  const call = assert.rejects(
    fetch('http://127.0.0.1:' + proxy.port + '/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': options().sessionToken },
      body: '{}',
    }),
  );
  let closed = false;
  try {
    const pending = await Promise.race([
      started,
      call.then(() => assert.fail('disconnected before exchange')),
    ]);
    assert.equal(pending.aborted, false);
    await proxy.close();
    closed = true;
    await call;
    assert.equal(pending.aborted, true);
    assert.equal(session.signal.aborted, false);
  } finally {
    release(new Response(null, { status: 403 }));
    session.abort();
    if (!closed) await proxy.close();
  }
});

Then('a Step credential rejects another upstream and the API key scheme', async function () {
  const credential = stepFederation(settings, live(), async () => {
    throw Error('unexpected exchange');
  });
  const config = { ...options(), credential };
  for (const change of [
    { upstream: 'https://api.anthropic.com.invalid' },
    { scheme: 'x-api-key' as const },
  ]) {
    await assert.rejects(async () => (await startAuthProxy({ ...config, ...change })).close(), {
      message: 'STEP_FEDERATION_TARGET',
    });
  }
});

Then('the Step relay sends one renewed bearer and only the permitted headers to Messages', async function () {
  const session = new AbortController();
  let exchanges = 0;
  const credential = stepFederation(settings, session.signal, async (_url, init) =>
    init!.method === 'GET' ? actions() : lease(++exchanges),
  );
  const seen: RequestOptions[] = [];
  const cancelled: boolean[] = [];
  const paths: string[] = [];
  const statuses = [401, 200, 401, 401, 200];
  const proxy = await startAuthProxy({ ...options(), credential });
  // Only the loopback proxy is real. Intercept the HTTPS request before any socket is opened.
  const send = mock.method(
    https,
    'request',
    (url: URL, init: RequestOptions, receive: (res: IncomingMessage) => void) => {
      paths.push(url.href);
      seen.push(init);
      cancelled.push(init.signal?.aborted);
      const body = new PassThrough();
      body.once('finish', () => {
        const answer = Object.assign(new PassThrough(), {
          statusCode: statuses.shift(),
          headers: { 'content-type': 'application/json' },
        });
        receive(answer as unknown as IncomingMessage);
        answer.end('{}');
      });
      return body;
    },
  );
  syncBuiltinESMExports();
  const post = async (path: string, beta: string) => {
    const result = await fetch('http://127.0.0.1:' + proxy.port + path, {
      method: 'POST',
      headers: { 'x-api-key': options().sessionToken, 'anthropic-beta': beta },
      body: '{}',
    });
    return { status: result.status, body: await result.json() };
  };
  try {
    for (const route of ['/v1/models', '/v1/other/v1/messages', '/v1/messages/batches']) {
      assert.equal((await post(route, 'beta')).status, 403);
    }
    assert.equal(exchanges, 0);
    const message = '/v1/messages?beta=true';
    const count = '/v1/messages/count_tokens';
    assert.equal((await post(message, 'x-1, OAuth-2025-04-20, x-2')).status, 200);
    assert.equal((await post(count, 'oauth-test')).status, 401);
    assert.equal(exchanges, 3);
    assert.equal((await post('/v1/messages', 'oauth-test')).status, 200);
    assert.equal(exchanges, 4);
    assert.deepEqual(
      paths,
      [message, message, count, count, '/v1/messages'].map((path) => options().upstream + path),
    );
    for (const init of seen) {
      assert.equal(init.method, 'POST');
      assert.ok(init.headers);
      assert.equal(init.headers['x-api-key'], undefined);
      assert.ok(init.signal);
    }
    assert.deepEqual(cancelled, [false, false, false, false, false]);
    assert.deepEqual(
      seen.map(({ headers }) => headers['authorization']),
      [1, 2, 2, 3, 4].map((n) => 'Bearer access-' + n),
    );
    assert.deepEqual(
      seen.map(({ headers }) => headers['anthropic-beta']),
      ['x-1,x-2', 'x-1,x-2', undefined, undefined, undefined],
    );
    session.abort('private');
    assert.ok(seen.every((request) => request.signal.aborted));
    assert.deepEqual(await post(message, 'x-1'), {
      status: 503,
      body: { type: 'error', error: { type: 'api_error', message: 'federated credential unavailable' } },
    });
    assert.equal(seen.length, 5);
  } finally {
    send.mock.restore();
    syncBuiltinESMExports();
    await proxy.close();
  }
});
