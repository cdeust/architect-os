import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { Given, Then, When, type IWorld } from '@cucumber/cucumber';
import type { SpecAccount, SpecBilling, SpecInvocation } from '@architect-os/contracts';
import { loadTool, startAuthProxy } from '@architect-os/sandbox';
import { codeToolSession, metered, type StepSession } from '@architect-os/sandbox/step-tool';
import type { ClaudeModelDispatcher } from '../../src/domain/dispatcher.js';
import { claudeSessions } from '../../src/infrastructure/claude-sessions.js';
import { recordedAnswers } from '../../src/infrastructure/in-memory-dispatcher.js';

type World = IWorld & { state: Record<string, unknown>; cleanups: (() => Promise<void> | void)[] };
interface Fixture {
  readonly make: (limitSeconds: number) => ClaudeModelDispatcher;
  dispatcher: ClaudeModelDispatcher;
  readonly calls: unknown[];
  reply?: unknown;
  refusal?: unknown;
}
const fixture = (world: World) => world.state['dispatcher'] as Fixture;
const account = (provider: string, model: string, billing = 'subscription') =>
  ({ route: { provider, model }, account: 'owner', billing, quota: 2 }) as SpecAccount;
const request = (model: string, effort?: string) =>
  ({
    invocation_id: 'turn',
    subagent_type: 'architect',
    description: 'Draft',
    prompt: 'Write the plan as JSON.',
    model,
    model_route: { provider: 'anthropic', model },
    isolation: 'none',
    ...(effort === undefined ? {} : { effort }),
  }) as SpecInvocation;

/**
 * The Claude adapter over a session that writes the committed streams of packages/sandbox/fixtures, in order, with the
 * given exit, as the Claude row of the Builder port contract does (packages/sandbox/features/steps/builder.ts).
 */
function claude(
  world: World,
  files: readonly string[],
  exitCode: number,
  stopped: boolean,
  given?: string,
  billing: SpecBilling = 'subscription',
) {
  const calls: unknown[] = [];
  const stream =
    given ??
    files
      .map((file) => readFileSync(new URL(`../../../../packages/sandbox/fixtures/${file}`, import.meta.url)))
      .join('\n');
  const session: StepSession = async (tool, argv, brief, limitSeconds, onOutput) => {
    calls.push({ tool, argv: [...argv], brief, limitSeconds });
    onOutput(Buffer.from(stream));
    return { exitCode, stopped };
  };
  const make = claudeSessions(session, billing);
  world.state['dispatcher'] = { make, dispatcher: make(600), calls } satisfies Fixture;
}

Given(
  'the {string} dispatcher whose session answers {string} by {string} in session {string}',
  function (this: World, adapter: string, text: string, model: string, session_id: string) {
    if (adapter === 'Claude') return claude(this, ['session.jsonl'], 0, false);
    assert.equal(adapter, 'memory');
    const make = () => recordedAnswers([{ text, model, session_id }], 'subscription');
    this.state['dispatcher'] = { make, dispatcher: make(), calls: [] } satisfies Fixture;
  },
);

Given(
  'the {string} dispatcher of a host billed {string} whose session answers {string} by {string} in session {string}',
  function (
    this: World,
    adapter: string,
    billing: SpecBilling,
    text: string,
    model: string,
    session_id: string,
  ) {
    if (adapter === 'Claude') return claude(this, ['session.jsonl'], 0, false, undefined, billing);
    assert.equal(adapter, 'memory');
    const make = () => recordedAnswers([{ text, model, session_id }], billing);
    this.state['dispatcher'] = { make, dispatcher: make(), calls: [] } satisfies Fixture;
  },
);

When(
  'it answers a request for {string} on an account billed {string}',
  async function (this: World, model: string, billing: string) {
    await answer(this, request(model), account('anthropic', model, billing));
  },
);

Then('the reply is billed {string}', function (this: World, billing: string) {
  const f = fixture(this);
  assert.equal(f.refusal, undefined);
  assert.equal((f.reply as { billing: string }).billing, billing);
});

Then(
  'it authorizes an account billed {string} and not one billed {string}',
  async function (this: World, allowed: string, refused: string) {
    const { dispatcher } = fixture(this);
    assert.equal(await dispatcher.authorize(account('anthropic', 'claude-opus-5-5', allowed)), true);
    assert.equal(await dispatcher.authorize(account('anthropic', 'claude-opus-5-5', refused)), false);
  },
);

Then(
  'it refuses a request on an account billed {string} with {string} before any session',
  async function (this: World, billing: string, code: string) {
    const f = fixture(this);
    const before = f.calls.length;
    await assert.rejects(
      f.dispatcher.invoke(request('claude-opus-5-5'), account('anthropic', 'claude-opus-5-5', billing)),
      { message: code },
    );
    assert.equal(f.calls.length, before, 'a session started');
  },
);

Given(
  'a Claude session that writes the committed {string} and ends with {string}',
  function (this: World, files: string, ending: string) {
    const code = /^the exit code (\d+)$/.exec(ending);
    assert.ok(code !== null || ending === 'the limit');
    claude(this, files.split(' '), code === null ? 0 : Number(code[1]), code === null);
  },
);

async function answer(world: World, invocation: SpecInvocation, on: SpecAccount) {
  const f = fixture(world);
  try {
    f.reply = await f.dispatcher.invoke(invocation, on);
  } catch (error) {
    f.refusal = error;
  }
}

When(
  'it answers a request for {string} on the Claude account {string}',
  async function (this: World, model: string, owner: string) {
    assert.equal(owner, 'owner');
    await answer(this, request(model), account('anthropic', model));
  },
);

When(
  "it answers a request for {string} with effort {string} within the operator's {int} seconds",
  async function (this: World, model: string, effort: string, limit: number) {
    const f = fixture(this);
    f.dispatcher = f.make(limit);
    await answer(this, request(model, effort === 'none' ? undefined : effort), account('anthropic', model));
  },
);

Then(
  'the reply is {string} from anthropic {string} on account {string} by subscription in session {string}',
  function (this: World, text: string, model: string, owner: string, session_id: string) {
    const f = fixture(this);
    assert.equal(f.refusal, undefined);
    assert.deepEqual(f.reply, {
      text,
      route: { provider: 'anthropic', model },
      account: owner,
      billing: 'subscription',
      session_id,
    });
  },
);

Then(
  'it authorizes the provider {string} and not the provider {string}',
  async function (this: World, allowed: string, refused: string) {
    const { dispatcher } = fixture(this);
    assert.equal(await dispatcher.authorize(account(allowed, 'claude-opus-5-5')), true);
    assert.equal(await dispatcher.authorize(account(refused, 'gpt-6')), false);
  },
);

Then(
  'it refuses a request on an OpenAI account with {string} before any session',
  async function (this: World, code: string) {
    const f = fixture(this);
    await assert.rejects(f.dispatcher.invoke(request('gpt-6'), account('openai', 'gpt-6')), {
      message: code,
    });
    assert.deepEqual(f.calls, []);
  },
);

Then('the next request is refused with {string}', async function (this: World, code: string) {
  const { dispatcher } = fixture(this);
  await assert.rejects(
    dispatcher.invoke(request('claude-opus-5-5'), account('anthropic', 'claude-opus-5-5')),
    { message: code },
  );
});

Then('the request is refused with {string}', function (this: World, code: string) {
  const f = fixture(this);
  assert.equal(f.reply, undefined);
  assert.ok(f.refusal instanceof Error);
  assert.equal(f.refusal.message, code);
});

Then(
  'the session was {string} with {string}, the prompt on stdin, for {int} seconds',
  function (this: World, tool: string, argv: string, limitSeconds: number) {
    assert.deepEqual(fixture(this).calls, [
      { tool, argv: argv.split(' '), brief: 'Write the plan as JSON.', limitSeconds },
    ]);
  },
);

/** The stream of a committed specimen replay: a real session of the pinned Claude Code under srt, behind the proxy. */
Given(
  'the Claude dispatcher over the stream of the committed replay {string}',
  function (this: World, file: string) {
    const evidence = JSON.parse(
      readFileSync(
        new URL(`../../../../packages/sandbox/specimens/evidence/${file}`, import.meta.url),
        'utf8',
      ),
    ) as { stream: string };
    const events = evidence.stream
      .split('\n')
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line) as { type?: string; result?: string; session_id?: string });
    this.state['replay'] = {
      result: events.find((event) => event.type === 'result')!.result,
      sessions: [
        ...new Set(events.flatMap((event) => (event.session_id === undefined ? [] : [event.session_id]))),
      ],
    };
    claude(this, [], 0, false, evidence.stream);
  },
);

Then(
  "the reply is the replay's result from anthropic {string} in the replay's one session",
  function (this: World, model: string) {
    const f = fixture(this);
    const replay = this.state['replay'] as { result: string; sessions: string[] };
    assert.equal(f.refusal, undefined);
    assert.equal(replay.sessions.length, 1);
    assert.deepEqual(f.reply, {
      text: replay.result,
      route: { provider: 'anthropic', model },
      account: 'owner',
      billing: 'subscription',
      session_id: replay.sessions[0],
    });
  },
);

// The Claude dispatcher end to end, on the call path of a refusal of the account (journal 284): the real code tool
// session (`codeToolSession`, `runCodeTool`) and the real auth proxy of `spec.json`, over a fake upstream that refuses
// every request for credit, and in place of srt a runner whose session posts one request through the proxy with its
// session token, writes nothing and exits 1.

/** What the API answers to an account without credit, with its request id (docs: errors, request-id). */
const CREDIT = {
  type: 'error',
  error: {
    type: 'invalid_request_error',
    message:
      'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.',
  },
  request_id: 'req_011CSHoEeqs5C35K2UUqR7Fy',
};

/** One POST of the session through the proxy, with its session token; resolves with the status of the answer. */
function post(port: string, sessionToken: string): Promise<number> {
  return new Promise((done, fail) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port: Number(port),
        path: '/v1/messages',
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': sessionToken },
      },
      (res) => {
        res.resume();
        res.on('end', () => done(res.statusCode ?? 0));
      },
    );
    req.on('error', fail);
    req.end(JSON.stringify({ model: 'claude-opus-5-5', max_tokens: 4, messages: [] }));
  });
}

type SessionDependencies = ReturnType<Parameters<typeof codeToolSession>[0]>;

Given(
  'the Claude dispatcher of a host billed "api-key" over a real code tool session and the real auth proxy, whose upstream refuses every request for credit, and whose session posts one request then exits with 1',
  async function (this: World) {
    const keys: unknown[] = [];
    const upstream = createServer((req, res) => {
      keys.push(req.headers['x-api-key']);
      req.resume();
      req.on('end', () => {
        res.writeHead(400, { 'content-type': 'application/json', 'request-id': CREDIT.request_id });
        res.end(JSON.stringify(CREDIT));
      });
    });
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    const root = mkdtempSync(join(tmpdir(), 'aos-dispatch-'));
    mkdirSync(join(root, 'state'), { mode: 0o700 });
    chmodSync(root, 0o700);
    const prompt = join(root, 'prompt.md');
    writeFileSync(prompt, 'prompt');
    this.cleanups.push(async () => {
      await new Promise<void>((done) => upstream.close(() => done()));
      rmSync(root, { recursive: true, force: true });
    });
    let stderr = '';
    const statuses: number[] = [];
    const dependencies = (tool: string): SessionDependencies => ({
      tool: loadTool(fileURLToPath(new URL(`../../../../packages/sandbox/${tool}`, import.meta.url))),
      runtimeRoot: root,
      systemPrompt: () => prompt,
      credential: async () => ({ accessToken: 'host-credential' }),
      scheme: 'x-api-key',
      startProxy: (options) =>
        startAuthProxy({
          ...options,
          upstream: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
        }),
      runner: (variables) => ({
        start: async () => {
          statuses.push(await post(variables['authProxyPort']!, variables['sessionToken']!));
          const [stdin, stdout, err] = [new PassThrough(), new PassThrough(), new PassThrough()];
          stdout.end();
          err.end();
          const exited = Promise.resolve({ code: 1, signal: null });
          return { stdin, stdout, stderr: err, exited, stop: () => exited };
        },
        runInTerminal: () => Promise.reject(new Error('the session of this scenario runs on the streams')),
      }),
      sessionToken: () => 'session-token-of-the-dispatcher',
      outputBound: () => 1 << 20,
      cwd: root,
      argv: [],
      terminal: false,
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new Writable({
        write(chunk: Buffer, _encoding, done) {
          stderr += chunk.toString();
          done();
        },
      }),
    });
    const told: string[] = [];
    const sessions = codeToolSession(metered(dependencies, (line) => told.push(line)));
    const make = claudeSessions(sessions, 'api-key');
    this.state['dispatcher'] = { make, dispatcher: make(600), calls: [] } satisfies Fixture;
    this.state['real session'] = { keys, statuses, stderr: () => stderr, root, told };
  },
);

When('it answers a request on the Claude account billed "api-key"', async function (this: World) {
  await answer(this, request('claude-opus-5-5'), account('anthropic', 'claude-opus-5-5', 'api-key'));
});

Then(
  'the request is refused with {string} alone, its session posted once and the proxy answered {int}',
  function (this: World, code: string, status: number) {
    const f = fixture(this);
    assert.equal((f.refusal as Error).message, code);
    const real = this.state['real session'] as { keys: unknown[]; statuses: number[] };
    assert.deepEqual(real.statuses, [status]);
    assert.deepEqual(real.keys, ['host-credential']);
  },
);

Then('the stderr of its session is the line {string}', function (this: World, line: string) {
  const real = this.state['real session'] as { stderr: () => string };
  assert.equal(real.stderr(), `${line}\n`);
});

Then('the usage journal of its session holds neither the prompt nor a key', function (this: World) {
  const { root } = this.state['real session'] as { root: string };
  const text = readFileSync(join(root, 'state', 'usage.jsonl'), 'utf8');
  for (const secret of ['host-credential', 'session-token-of-the-dispatcher', 'Write the plan as JSON.'])
    assert.ok(!text.includes(secret), 'the usage journal holds a secret or the prompt');
  assert.equal(text.trim().split('\n').length, 1);
});

Then('the caller of the session is told the line of the journal', function (this: World) {
  const { root, told } = this.state['real session'] as { root: string; told: string[] };
  assert.equal(`${told.join('\n')}\n`, readFileSync(join(root, 'state', 'usage.jsonl'), 'utf8'));
});
