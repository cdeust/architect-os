import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Given, Then, When, type IWorld } from '@cucumber/cucumber';
import type { SpecAccount, SpecBilling, SpecInvocation } from '@architect-os/contracts';
import type { StepSession } from '@architect-os/sandbox/step-tool';
import type { ClaudeModelDispatcher } from '../../src/domain/dispatcher.js';
import { claudeSessions } from '../../src/infrastructure/claude-sessions.js';
import { recordedAnswers } from '../../src/infrastructure/in-memory-dispatcher.js';

type World = IWorld & { state: Record<string, unknown> };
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
