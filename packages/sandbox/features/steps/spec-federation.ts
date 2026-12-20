import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { Readable } from 'node:stream';
import { ReadableStream } from 'node:stream/web';
import { mock } from 'node:test';
import { specFederation } from '../../src/index.js';
import { Then } from './helpers.js';

const settings = () => ({
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://pipelines.actions.githubusercontent.com/job/idtoken?api-version=2.0',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'runner-only',
  RULE: 'rule',
  ORGANIZATION: 'org',
  ACCOUNT: 'account',
  WORKSPACE: 'workspace',
});

Then('Spec exchanges once for concurrent turns and refreshes at the expiry boundary', async function () {
  const calls: string[] = [];
  let time = 17;
  const transport: typeof fetch = async (url) => {
    calls.push(String(url));
    time++;
    return Response.json({ value: 'assertion', access_token: 'reply-' + calls.length, expires_in: 1 });
  };
  let token!: ReturnType<typeof specFederation>;
  assert.doesNotThrow(() => {
    token = specFederation(settings(), transport, () => time);
  });
  assert.equal(typeof token, 'function');
  const signals = [live(), live()];
  const waiting = signals.map(token);
  for (const signal of signals) assert.ok(getEventListeners(signal, 'abort').length > 0);
  assert.deepEqual(await Promise.all(waiting), ['reply-2', 'reply-2']);
  for (const signal of signals) assert.deepEqual(getEventListeners(signal, 'abort'), []);
  time = 1017;
  assert.equal(await token(live()), 'reply-2');
  time++;
  assert.equal(await token(live()), 'reply-4');
  assert.equal(calls.length, 4);
});

function refused(reason: unknown) {
  assert.ok(reason instanceof Error);
  assert.equal(reason.message, 'SPEC_FEDERATION_REFUSED');
  assert.equal(reason.cause, undefined);
  assert.deepEqual(Object.keys(reason), []);
  return true;
}

const grant = { access_token: '!access~', expires_in: 1 };
const good = (actions: boolean) => (actions ? { value: '!assertion~' } : grant);
const live = () => new AbortController().signal;

Then(
  'Spec sends the runner credential only to Actions and the assertion only to Anthropic',
  async function () {
    const env = settings();
    env.ACTIONS_ID_TOKEN_REQUEST_URL += '&audience=wrong&audience=again';
    const calls: unknown[] = [];
    const token = specFederation(env, async (url, init) => {
      const { signal, ...request } = init!;
      assert.ok(signal instanceof AbortSignal && !signal.aborted);
      calls.push({ url, ...request });
      return Response.json(good(calls.length === 1));
    });
    env.ACTIONS_ID_TOKEN_REQUEST_TOKEN = env.WORKSPACE = 'changed';
    const signal = live();
    assert.equal(await token(signal), grant.access_token);
    assert.deepEqual(getEventListeners(signal, 'abort'), []);
    assert.deepEqual(calls, [
      {
        url: settings().ACTIONS_ID_TOKEN_REQUEST_URL + '&audience=https%3A%2F%2Fapi.anthropic.com',
        method: 'GET',
        redirect: 'error',
        headers: { authorization: 'Bearer runner-only' },
      },
      {
        url: 'https://api.anthropic.com/v1/oauth/token',
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: '!assertion~',
          federation_rule_id: 'rule',
          organization_id: 'org',
          service_account_id: 'account',
          workspace_id: 'workspace',
        }),
      },
    ]);
  },
);

Then('Spec refuses missing federation settings and destinations outside Actions', function () {
  const env = settings();
  const invalid = (change: Record<string, string | undefined>) =>
    assert.throws(
      () =>
        specFederation({ ...env, ...change }, async () => {
          throw Error('unexpected network');
        }),
      refused,
    );
  for (const key of Object.keys(env)) {
    for (const value of [undefined, '', 'contains space', 'trailing\n', '\x7fsecret', 'É'])
      invalid({ [key]: value });
  }
  for (const url of [
    'not-a-url',
    'http://pipelines.actions.githubusercontent.com',
    'https://actions.githubusercontent.com',
    'https://x.actions.githubusercontent.com.invalid',
    'https://notactions.githubusercontent.com',
    'https://x.actions.githubusercontent.com:8443',
    'https://user@x.actions.githubusercontent.com',
    'https://:password@x.actions.githubusercontent.com',
    env.ACTIONS_ID_TOKEN_REQUEST_URL + '#fragment',
  ])
    invalid({ ACTIONS_ID_TOKEN_REQUEST_URL: url });
});

function boundary(actions: boolean, extra: number) {
  const text = JSON.stringify({ ...good(actions), note: 'é' });
  return new Response(text.padEnd(65_536 + extra - Buffer.byteLength(text) + text.length));
}

function failedBody(events: string[], fault: string, actions: boolean) {
  return new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        events.push('read');
        controller.enqueue(Buffer.from(JSON.stringify(good(actions))));
        controller.close();
      },
      cancel() {
        events.push('cancel');
        if (fault === 'cancel failed') throw Error('private cancellation reason');
      },
    },
    { highWaterMark: 0 },
  );
}

Then(
  'Spec rejects an unusable {string} from {string} without retrying',
  async function (fault: string, issuer: string) {
    const actions = issuer === 'Actions';
    const events: string[] = [];
    let calls = 0;
    let time = 0;
    const token = specFederation(
      settings(),
      async () => {
        if (++calls === 1 && !actions) return Response.json(good(true));
        if (fault === 'transport failed') throw Error('private transport error');
        if (fault === 'oversized') return boundary(actions, 1);
        if (fault === 'malformed') return new Response('private response');
        if (fault === 'no body' || fault === 'no error body')
          return new Response(null, { status: fault === 'no body' ? 200 : 403 });
        if (['rejected', 'redirect', 'cancel failed'].includes(fault))
          return new Response(failedBody(events, fault, actions), {
            status: fault === 'redirect' ? 302 : 201,
          });
        if (fault === 'expired') time = 1000;
        const lifetime: Record<string, unknown> = {
          'no lifetime': undefined,
          'zero lifetime': 0,
          negative: -1,
          fractional: 0.1,
        };
        const texts: Record<string, unknown> = {
          missing: undefined,
          empty: '',
          spaces: 'one two',
          'non-ASCII': 'ê',
        };
        return Response.json({
          ...good(actions),
          ...(fault in texts && { [actions ? 'value' : 'access_token']: texts[fault] }),
          ...(fault in lifetime && { expires_in: lifetime[fault] }),
        });
      },
      () => time,
    );
    const reader = fault.includes('body') ? mock.method(Readable, 'fromWeb') : undefined;
    try {
      await assert.rejects(token(live()), refused);
      if (reader) assert.equal(reader.mock.callCount(), actions ? 0 : 1);
    } finally {
      reader?.mock.restore();
    }
    assert.equal(calls, actions ? 1 : 2);
    assert.deepEqual(events, ['rejected', 'redirect', 'cancel failed'].includes(fault) ? ['cancel'] : []);
  },
);

Then('Spec accepts both responses at exactly the credential byte limit', async function () {
  const token = specFederation(settings(), async (_url, init) => boundary(init!.method === 'GET', 0));
  assert.equal(await token(live()), grant.access_token);
});

Then('Spec shares one refusal and only a later turn can start another exchange', async function () {
  let calls = 0;
  const token = specFederation(settings(), async (_url, init) => {
    if (++calls === 1) throw Error('private');
    return Response.json(good(init!.method === 'GET'));
  });
  await Promise.all([assert.rejects(token(live()), refused), assert.rejects(token(live()), refused)]);
  assert.equal(calls, 1);
  assert.equal(await token(live()), grant.access_token);
  assert.equal(calls, 3);
});

Then('Spec stops the exchange only when its last waiting turn is cancelled', async function () {
  const calls: AbortSignal[] = [];
  let release!: () => void;
  const first = new Promise<void>((resolve) => {
    release = resolve;
  });
  const token = specFederation(settings(), async (_url, init) => {
    calls.push(init!.signal!);
    if (calls.length === 1) await first;
    return Response.json(good(init!.method === 'GET'));
  });
  const a = new AbortController();
  const b = new AbortController();
  const one = token(a.signal);
  const two = token(b.signal);
  assert.equal(calls.length, 1);
  a.abort('secret reason');
  await assert.rejects(one, refused);
  assert.equal(calls[0]!.aborted, false);
  assert.equal(getEventListeners(a.signal, 'abort').length, 0);
  b.abort('secret reason');
  await assert.rejects(two, refused);
  assert.equal(calls[0]!.aborted, true);
  assert.equal(getEventListeners(b.signal, 'abort').length, 0);
  release();
  assert.equal(await token(live()), grant.access_token);
  assert.equal(calls.length, 3);
});

Then('Spec refuses a cancelled turn before consulting the token cache', async function () {
  let calls = 0;
  const token = specFederation(settings(), async (_url, init) => {
    calls++;
    return Response.json(good(init!.method === 'GET'));
  });
  const cancelled = AbortSignal.abort('private');
  await assert.rejects(token(cancelled), refused);
  assert.equal(calls, 0);
  assert.equal(await token(live()), grant.access_token);
  await assert.rejects(token(cancelled), refused);
  assert.equal(calls, 2);
});

Then('Spec cancels an unfinished credential stream on the turn deadline', async function () {
  const caller = new AbortController();
  const events: string[] = [];
  const token = specFederation(settings(), async (_url, init) => {
    if (init!.method === 'GET') return Response.json(good(true));
    return new Response(
      new ReadableStream<Uint8Array>(
        {
          pull() {
            events.push('reading');
            caller.abort('private reason');
          },
          cancel() {
            events.push('cancelled');
          },
        },
        { highWaterMark: 0 },
      ),
    );
  });
  await assert.rejects(token(caller.signal), refused);
  assert.deepEqual(events, ['reading', 'cancelled']);
});

Then('Spec sends no assertion if its last caller leaves at the end of the first response', async function () {
  const caller = new AbortController();
  const calls: string[] = [];
  const original = Readable.fromWeb;
  const adapter = mock.method(Readable, 'fromWeb', (...args: Parameters<typeof original>) => {
    const stream = original.apply(Readable, args);
    stream.once('end', () => caller.abort('private'));
    return stream;
  });
  const token = specFederation(settings(), async (_url, init) => {
    calls.push(init!.method!);
    return Response.json(good(true));
  });
  try {
    await assert.rejects(token(caller.signal), refused);
    assert.deepEqual(calls, ['GET']);
  } finally {
    adapter.mock.restore();
  }
});

Then('Spec checks each deadline when the shared access token is delivered', async function () {
  const second = new AbortController();
  let granted = false;
  const token = specFederation(
    settings(),
    async (_url, init) => {
      granted = init!.method === 'POST';
      return Response.json(good(!granted));
    },
    () => {
      if (granted) second.abort('private');
      return 0;
    },
  );
  const first = token(live());
  const cancelled = assert.rejects(token(second.signal), refused);
  assert.equal(await first, grant.access_token);
  await cancelled;
});
