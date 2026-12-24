import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { Given, Then, When, type IWorld } from '@cucumber/cucumber';
import type {
  SpecAccount,
  SpecHostJournal,
  SpecHostResult,
  SpecInvocation,
  SpecPlanningConfig,
} from '@architect-os/contracts';
import { SandboxError } from '@architect-os/sandbox/port';
import type { StepSession } from '@architect-os/sandbox/step-tool';
import { driveHostedPlan, driveSpec, type SpecHost } from '../../src/application/drive-spec.js';
import { RunPaused, type ClaudeModelDispatcher } from '../../src/domain/dispatcher.js';
import { claudeSessions, sessionPlaces } from '../../src/infrastructure/claude-sessions.js';
import { exchange } from './hosted-plan.js';
import { fixture } from './spec-host-recovery.js';

type World = IWorld & { state: Record<string, unknown> };

const route = { provider: 'openai', model: 'author' } as const;
const ENDED = { kind: 'done', summary: '', outcome: { status: 'needs_attention', reasons: ['ended'] } };
interface Run {
  host: SpecHost;
  config: SpecPlanningConfig;
  /** The turns a model answered or refused, in the order asked. */
  asked: string[];
  submitted: SpecHostResult[];
  /** How many more turns the model takes before it becomes unavailable. */
  room: number;
  refuses?: string;
  end?: unknown;
}
const runOf = (world: World) => world.state['long run'] as Run;

const turn = (invocation_id: string): SpecInvocation => ({
  invocation_id,
  subagent_type: 'writer',
  description: 'Draft',
  prompt: 'Write ' + invocation_id,
  model: route.model,
  model_route: route,
  isolation: 'none',
});

Given(
  'a producer that asks {int} batch(es) of {int} turns',
  function (this: World, batches: number, size: number) {
    const { host, config } = fixture();
    const run_id = 'run_long_fixture';
    const run: Run = { host, config, asked: [], submitted: [], room: Infinity };
    this.state['long run'] = run;
    host.authorize = async () => true;
    host.call = async (tool, args) => {
      if (tool === 'start_pipeline') return JSON.stringify({ run_id });
      if (tool === 'submit_action_result') {
        run.submitted.push(args['result'] as SpecHostResult);
        return JSON.stringify({ run_id });
      }
      const batch = run.submitted.length;
      const paged = { offset: 0, count: 0, total: 0, next_offset: null };
      // A producer whose batch was refused fails; this one ends, and the scenario counts what was asked.
      const refused = run.submitted.some(
        (result) =>
          result.kind === 'subagent_batch_result' && result.responses.some((reply) => 'error' in reply),
      );
      if (refused || batch === batches) return JSON.stringify({ run_id, action: ENDED, __page: paged });
      const invocations = Array.from({ length: size }, (_, index) => turn(`${batch}-${index}`));
      const action = { kind: 'spawn_subagents', purpose: 'draft', batch_id: `batch-${batch}`, invocations };
      return JSON.stringify({ run_id, action, __page: { ...paged, count: size, total: size } });
    };
    host.invoke = async ({ invocation_id }, account) => {
      if (run.room === 0) throw new RunPaused('SPEC_MODEL_UNAVAILABLE');
      run.room--;
      run.asked.push(invocation_id);
      if (invocation_id === run.refuses) throw Error('refused');
      return { ...account, text: 'answer ' + invocation_id, session_id: 'session-' + invocation_id };
    };
  },
);
Given(/^an operator who gives (?:no quota|a quota of (\d+))$/, function (this: World, given: string | null) {
  const { config } = runOf(this);
  for (const account of [config.drafter, config.reviewer]) {
    delete account.quota;
    if (given !== null) account.quota = Number(given);
  }
});
Given('a model that becomes unavailable after {int} turns', function (this: World, turns: number) {
  runOf(this).room = turns;
});
Given(
  'a model that refuses the first turn, then becomes unavailable after {int} turns',
  function (this: World, turns: number) {
    Object.assign(runOf(this), { refuses: '0-0', room: turns });
  },
);

async function drive(run: Run, resume: boolean): Promise<void> {
  run.end = await driveSpec(run.host, run.config, resume).catch((error: unknown) => error);
}
When(/^the run is driven (?:to its end|until it stops)$/, function (this: World) {
  return drive(runOf(this), false);
});
When('the model is available again and the run resumes', function (this: World) {
  runOf(this).room = Infinity;
  return drive(runOf(this), true);
});
When('the model has room for {int} turn more and the run resumes', function (this: World, turns: number) {
  runOf(this).room = turns;
  return drive(runOf(this), true);
});

Then(
  'it ended as its producer said, after {int} turns, each asked once',
  function (this: World, turns: number) {
    const { end, asked } = runOf(this);
    assert.deepEqual(end, { status: 'needs_attention', run_id: 'run_long_fixture', action: ENDED });
    assert.deepEqual([asked.length, new Set(asked).size], [turns, turns]);
  },
);
Then(
  '{int} results were submitted, each with the answers of its batch in the order asked',
  function (this: World, count: number) {
    const { submitted, asked } = runOf(this);
    assert.equal(submitted.length, count);
    const size = asked.length / count;
    submitted.forEach((result, batch) => {
      assert.deepEqual(result, {
        kind: 'subagent_batch_result',
        batch_id: `batch-${batch}`,
        responses: Array.from({ length: size }, (_, index) => ({
          invocation_id: `${batch}-${index}`,
          raw_text: `answer ${batch}-${index}`,
          model_receipt: { ...route, session_id: `session-${batch}-${index}` },
        })),
      });
    });
  },
);

const lastOf = (journal: SpecHostJournal) => journal.history.at(-1)!;
Then(
  'it stopped with {string}, and {int} turns of its last batch wait',
  function (this: World, code: string, waiting: number) {
    const { end, host } = runOf(this);
    assert.ok(end instanceof RunPaused);
    assert.ok(end.message.startsWith(code + ': '));
    const last = lastOf(host.load()!);
    assert.equal(last.phase, 'dispatching');
    assert.equal(last.reservations.length, 5);
    assert.deepEqual(
      last.waiting,
      ['0', '1', '2', '3', '4'].slice(5 - waiting).map((id) => `${host.load()!.history.length - 1}-${id}`),
    );
    assert.equal(last.receipts.length, 5 - waiting);
  },
);
When(/^its journal is changed: (.*)$/, function (this: World, change: string) {
  const { host } = runOf(this);
  const journal = host.load()!;
  const last = lastOf(journal);
  const changes: Record<string, () => void> = {
    'nothing waits': () => delete last.waiting,
    'an answered turn waits too': () => last.waiting!.push('0-0'),
    'one turn of the three waits': () => (last.waiting = ['0-2']),
    'a turn nobody asked waits': () => (last.waiting = ['0-2', '0-3', 'other']),
    'the batch is already submitted': () => (last.phase = 'submitting'),
    'the batch has a result': () =>
      (last.result = { kind: 'subagent_batch_result', batch_id: 'batch-0', responses: [] }),
  };
  changes[change]!();
  host.save(journal);
});
Then('the run does not resume: {string}, and no turn is asked', async function (this: World, code: string) {
  const run = runOf(this);
  run.room = Infinity;
  await drive(run, true);
  assert.equal((run.end as Error).message, code);
  assert.deepEqual([run.asked.length, run.submitted], [2, []]);
});

Then(
  'a hosted Plan that stopped under the admission {string} resumes under {string} for its last turn alone',
  async function (this: World, first: string, second: string) {
    const plan = exchange('lost');
    const { host, config, source, turns } = plan;
    const invoke = host.invoke;
    host.invoke = async (invocation, account) => {
      if (invocation.model === config.reviewer.route.model) throw new RunPaused('SPEC_MODEL_UNAVAILABLE');
      return invoke(invocation, account);
    };
    const go = (resume: boolean, admission_sha256: string) =>
      driveHostedPlan(host, config, source, resume, { binding: 'job', admission_sha256 });
    const [one, two] = [first, second].map((name) => Buffer.from(name.padEnd(32)).toString('hex')) as [
      string,
      string,
    ];
    await assert.rejects(go(false, one), RunPaused);
    assert.deepEqual([turns, host.load()!.admission_sha256], [['author'], one]);
    host.invoke = invoke;
    await assert.rejects(go(true, two), { message: 'lost projection' });
    assert.deepEqual([turns, host.load()!.admission_sha256], [['author', 'reviewer'], two]);
    this.state['stopped plan'] = { go: (name: string) => go(true, name === first ? one : two), turns };
  },
);
Then(
  'its lost projection is read again under {string} and not under {string}',
  async function (this: World, second: string, first: string) {
    const { go, turns } = this.state['stopped plan'] as {
      go(name: string): Promise<{ status: string }>;
      turns: string[];
    };
    await assert.rejects(go(first), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
    assert.equal((await go(second)).status, 'plan_reviewed');
    assert.deepEqual(turns, ['author', 'reviewer']);
  },
);

Then('a run that stops for {string} says {string}', (code: string, said: string) => {
  assert.equal(new RunPaused(code as RunPaused['code']).message, `${code}: ${said}`);
});

const claude = { provider: 'anthropic', model: 'claude-opus-5-5' } as const;
const owner = { route: claude, account: 'owner', billing: 'subscription' } as SpecAccount;
const asking = (index: number) => ({ ...turn(String(index)), model: claude.model, model_route: claude });
interface Machine {
  dispatcher: ClaudeModelDispatcher;
  sessions: number;
  running: number;
  most: number;
  /** The seconds each session was given. */
  limits: number[];
  fails?: string;
  replies: PromiseSettledResult<{ text: string }>[];
}
const machineOf = (world: World) => world.state['machine'] as Machine;

/** The stream of a session that answered. */
function answerTo(prompt: string): Buffer {
  const session_id = `session ${prompt}`;
  const usage = {
    input_tokens: 1,
    output_tokens: 1,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
  };
  const events = [
    { type: 'assistant', session_id, message: { id: 'answer', model: claude.model } },
    {
      type: 'result',
      subtype: 'success',
      is_error: false,
      num_turns: 1,
      duration_ms: 1,
      total_cost_usd: 0,
      result: `answer to ${prompt}`,
      permission_denials: [],
      usage,
      modelUsage: {},
      session_id,
    },
  ];
  return Buffer.from(events.map((event) => JSON.stringify(event)).join('\n'));
}

Given(
  'a Claude session that takes a moment, on a machine that holds {int}',
  function (this: World, places: number) {
    const machine = { sessions: 0, running: 0, most: 0, replies: [] } as unknown as Machine;
    const session: StepSession = async (_tool, _argv, prompt, _limit, onOutput) => {
      machine.sessions++;
      machine.most = Math.max(machine.most, ++machine.running);
      await setImmediate();
      machine.running--;
      onOutput(answerTo(prompt));
      return { exitCode: prompt === machine.fails ? 1 : 0, stopped: false };
    };
    machine.dispatcher = claudeSessions(session, 'subscription', { places })(600);
    this.state['machine'] = machine;
  },
);
async function ask(machine: Machine, count: number): Promise<void> {
  const requests = Array.from({ length: count }, (_, index) =>
    machine.dispatcher.invoke(asking(index), owner),
  );
  machine.replies = await Promise.allSettled(requests);
}
When('{int} requests are made at once', function (this: World, count: number) {
  return ask(machineOf(this), count);
});
When('{int} requests are made at once and the first session fails', function (this: World, count: number) {
  machineOf(this).fails = 'Write 0';
  return ask(machineOf(this), count);
});
Then(
  'never more than {int} session(s) ran at once, and the {int} requests are answered in the order made',
  function (this: World, places: number, count: number) {
    const { most, sessions, replies } = machineOf(this);
    assert.deepEqual([most, sessions], [places, count]);
    assert.deepEqual(
      replies.map((reply) => reply.status === 'fulfilled' && reply.value.text),
      Array.from({ length: count }, (_, index) => `answer to Write ${index}`),
    );
  },
);
Then(
  'the first request is refused with {string} and the {int} others are answered',
  function (this: World, code: string, others: number) {
    const [first, ...rest] = machineOf(this).replies;
    assert.equal((first as PromiseRejectedResult).reason.message, code);
    assert.deepEqual(
      rest.map(({ status }) => status),
      Array.from({ length: others }, () => 'fulfilled'),
    );
  },
);
Then(
  "a {string} machine of {int} MiB, {int} of them free, the kernel's limit at {int}, holds {int} sessions",
  function (platform: string, total: number, free: number, limit: number, sessions: number) {
    const bytes = 1024 * 1024;
    const memory = { platform, total: total * bytes, free: free * bytes, limit: limit * bytes };
    assert.equal(sessionPlaces(memory), sessions);
  },
);

Given(
  /^a Claude session that ends as the client does when the API answers (.*)$/,
  function (this: World, reason: string) {
    const errors: Record<string, unknown> = {
      'a limit of the account': 'rate_limit',
      'an overload': 'overloaded',
      'a fault of its own': 'server_error',
      'a login that ended': 'authentication_failed',
      'another organization': 'oauth_org_not_allowed',
      'an account on hold': 'account_on_hold',
      'an account to verify': 'verification_required',
      'a bill to settle': 'billing_error',
      'an unknown model': 'model_not_found',
      'a list in place of one': ['rate_limit'],
    };
    const recorded = readFileSync(new URL('../fixtures/account-limit.jsonl', import.meta.url), 'utf8');
    const machine = { sessions: 0, replies: [] } as unknown as Machine;
    const session: StepSession = async (_tool, _argv, _prompt, _limit, onOutput) => {
      machine.sessions++;
      onOutput(
        Buffer.from(recorded.replace('"error":"rate_limit"', `"error":${JSON.stringify(errors[reason])}`)),
      );
      return { exitCode: 1, stopped: false };
    };
    machine.dispatcher = claudeSessions(session, 'subscription')(600);
    this.state['machine'] = machine;
  },
);
/** A machine whose every session ends before it starts, with `error`. */
function cannotStart(world: World, error: Error): void {
  const machine = { sessions: 0, replies: [] } as unknown as Machine;
  const session: StepSession = async () => {
    machine.sessions++;
    throw error;
  };
  machine.dispatcher = claudeSessions(session, 'subscription')(600);
  world.state['machine'] = machine;
}
Given('a host that cannot start a Claude session: {string}', function (this: World, why: string) {
  cannotStart(this, new SandboxError('ISOLATION_UNAVAILABLE', why));
});
Given('a launcher whose Claude session throws {string}', function (this: World, why: string) {
  cannotStart(this, new Error(why));
});
Then('the last line of each refusal is {string}', function (this: World, line: string) {
  for (const reply of machineOf(this).replies)
    assert.equal(((reply as PromiseRejectedResult).reason as Error).message.split('\n').at(-1), line);
});
Given(
  'a Claude session that lasts {int} seconds, on a machine that is taken back after {int}',
  function (this: World, lasts: number, left: number) {
    let clock = 0;
    const limits: number[] = [];
    const machine = { sessions: 0, limits, replies: [] } as unknown as Machine;
    const session: StepSession = async (_tool, _argv, prompt, limit, onOutput) => {
      machine.sessions++;
      limits.push(limit);
      const stopped = lasts > limit;
      clock += Math.min(lasts, limit) * 1000;
      if (!stopped) onOutput(answerTo(prompt));
      return { exitCode: stopped ? 143 : 0, stopped };
    };
    machine.dispatcher = claudeSessions(session, 'subscription', { endsAt: left * 1000, now: () => clock })(
      600,
    );
    this.state['machine'] = machine;
  },
);
Then(
  'they end as {string}, after sessions given {string} seconds',
  function (this: World, ends: string, limits: string) {
    const { replies, limits: given } = machineOf(this);
    const named = replies.map((reply) =>
      reply.status === 'fulfilled' ? 'answered' : (reply.reason as Error).message.split(': ')[0],
    );
    assert.deepEqual([named.join(' '), given.join(' ')], [ends, limits]);
  },
);
When('{int} requests are made one after the other', async function (this: World, count: number) {
  const machine = machineOf(this);
  for (let index = 0; index < count; index++)
    machine.replies.push(...(await Promise.allSettled([machine.dispatcher.invoke(asking(index), owner)])));
});
Then(
  'every one is refused with {string}, after {int} session(s)',
  function (this: World, code: string, sessions: number) {
    const machine = machineOf(this);
    assert.equal(machine.sessions, sessions);
    for (const reply of machine.replies) {
      const { message } = (reply as PromiseRejectedResult).reason as Error;
      assert.equal(message.split(': ')[0], code);
    }
  },
);
