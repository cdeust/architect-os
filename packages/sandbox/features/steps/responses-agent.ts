import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { codexModels } from '@architect-os/contracts';
import type { BuildRequest } from '../../src/builder.js';
import { SandboxError } from '../../src/port.js';
import { offeredTools, responsesAgent, sessionPlace, type TurnSeen } from '../../src/responses-agent.js';
import type { AnswerItem, TurnFields } from '../../src/responses-conversation.js';
import { verdictJsonSchema } from '../../src/review-verdict.js';
import { admittedOutputBound } from '../../src/runtime-context.js';
import type { OpenAIReviewRequest } from '../../src/openai-builder.js';
import { sessionIncident } from '../../src/specimen-tool.js';
import { PKG, Then, type SandboxWorld } from './helpers.js';
import {
  calls,
  cut,
  InMemoryResponsesHost,
  says,
  short,
  silent,
  thinks,
  type Reply,
} from './responses-host.js';
import { memoryPlace, sessionFolders } from './tool-fixture.js';

const [ASTRA, SOL] = codexModels;
const client = { version: 'responses-v1', sha256: 'a'.repeat(64) };
const verdict = { verdict: 'accept', findings: [], not_checked: [], criteria: [], claims: [] };

function stage(
  world: SandboxWorld,
  replies: Reply[],
  { guest, size }: { guest?: Parameters<typeof memoryPlace>[1]; size?: (fields: TurnFields) => number } = {},
) {
  const { root, worktree } = sessionFolders();
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(worktree, 'a.ts'), 'export const old = 1;\n');
  const { place, started } = memoryPlace(root, guest);
  const host = new InMemoryResponsesHost(replies, size);
  const seen: TurnSeen[] = [];
  const agent = responsesAgent(host, client, (turn) => seen.push(turn));
  let stream = '';
  const build = (change: Partial<BuildRequest> = {}, limitSeconds = 30): BuildRequest => ({
    config: { provider: 'openai', model: ASTRA, effort: 'high', limitSeconds },
    worktree,
    systemPrompt: 'Trusted prompt',
    brief: 'The brief',
    maxBytes: 1_000_000,
    onOutput: (chunk) => (stream += String(chunk)),
    ...change,
  });
  const review = (change: Partial<BuildRequest> = {}): OpenAIReviewRequest => ({
    ...build(change),
    config: { provider: 'openai', model: SOL, effort: 'high', limitSeconds: 30 },
    reviewSchema: verdictJsonSchema(),
  });
  const lines = () =>
    stream
      .split('\n')
      .slice(0, -1)
      .map((line) => JSON.parse(line));
  return { worktree, place, started, host, seen, agent, build, review, lines, stream: () => stream };
}

const edit = { path: 'a.ts', old_string: 'old', new_string: 'revised', replace_all: false };
const identity = { provider: 'openai', backend: 'responses', billing: 'api-grant', client };
const usage = (outputTokens: number) => ({ inputTokens: 10, outputTokens });

Then('a Build session plays each call of the model and keeps its report', async function () {
  const both = [
    thinks('sealed'),
    says('I change the constant.'),
    calls('c1', 'edit', edit),
    calls('c2', 'bash', { command: 'cat a.ts', wait_seconds: null }),
  ];
  const s = stage(this, [
    () => both,
    () => [calls('c3', 'read', { path: 'none', offset: null })],
    () => [says('Done.')],
  ]);
  const outcome = await s.agent.play(s.build(), s.place);
  const changed = 'export const revised = 1;\n';
  assert.equal(readFileSync(join(s.worktree, 'a.ts'), 'utf8'), changed);
  assert.deepEqual(
    s.started.map(({ request, stops }) => [request.profile, request.cwd, stops]),
    [['builder', s.worktree, 1]],
  );
  // The outputs come back in the order of the calls, each under its own identifier.
  const news = (call_id: string, output: string) => ({ type: 'function_call_output', call_id, output });
  const edited = `Replaced 1 in ${join(s.worktree, 'a.ts')}`;
  const missing = (s.host.sent[2]!.input.at(-1) as { output: string }).output;
  assert.match(missing, /^Error: ENOENT/);
  const brief = { role: 'user', content: [{ type: 'input_text', text: 'The brief' }] };
  const rules = { role: 'developer', content: [{ type: 'input_text', text: 'Trusted prompt' }] };
  assert.deepEqual(s.host.sent[2]!.input, [
    rules,
    brief,
    ...both,
    news('c1', edited),
    news('c2', '[exit code 0]\n' + changed),
    calls('c3', 'read', { path: 'none', offset: null }),
    news('c3', missing),
  ]);
  const { input, tools, ...rest } = s.host.sent[0]!;
  assert.deepEqual(input, [rules, brief]);
  assert.deepEqual(rest, { model: ASTRA, reasoning: { effort: 'high' } });
  assert.deepEqual(tools, offeredTools(s.place.readLauncher('profiles/builder.json')));
  assert.deepEqual(
    s.host.asked.map(({ seconds }) => seconds),
    [30, 30, 30],
  );

  const receipts = [1, 2, 3].map((request) => ({
    model: ASTRA,
    request,
    terminal: 'completed',
    ...usage(request),
  }));
  const { measure, ...said } = outcome;
  assert.deepEqual(said, { ...identity, sessionId: 'resp_3', receipts, exitCode: 0, stopped: false });
  assert.equal(measure.report, 'Done.');
  assert.equal(measure.completed, true);
  assert.equal(measure.structuredOutput, undefined);
  assert.equal(measure.ignoredLines, 0);
  assert.deepEqual([measure.answers, measure.turns, measure.models], [3, 3, [ASTRA]]);
  assert.deepEqual([measure.inputTokens, measure.outputTokens], [30, 6]);
  assert.ok(measure.durationSeconds >= 0 && measure.durationSeconds < 30);
  assert.deepEqual(
    s.seen,
    receipts.map(({ request }) => ({ role: 'build', model: ASTRA, status: 'served', usage: usage(request) })),
  );
  // The stream has what a client writes: a person reads the session there, and the Step the class of an incident.
  const message = (id: number, content: object[]) => ({
    type: 'assistant',
    message: { id: 'resp_' + id, model: ASTRA, content },
    receipt: receipts[id - 1],
    ...identity,
  });
  const answer = (call_id: string, output: string) => ({ type: 'user', call_id, output });
  assert.deepEqual(s.lines(), [
    message(1, both.slice(1)),
    answer('c1', edited),
    answer('c2', '[exit code 0]\n' + changed),
    message(2, [calls('c3', 'read', { path: 'none', offset: null })]),
    answer('c3', missing),
    message(3, [says('Done.')]),
  ]);
  assert.equal(sessionIncident(s.stream()), undefined);
});

Then('a compaction is a request of the session like the others', async function () {
  const summary: Reply = () => [{ type: 'compaction', encrypted_content: 'x' }];
  const read: Reply = () => [calls('c1', 'read', { path: 'a.ts', offset: null })];
  // Only the first answer leaves no room for what follows it.
  const s = stage(this, [read, summary, () => [says('Done.')]], {
    size: () => (s.host.sent.length === 1 ? 1_000_000 : 10),
  });
  const { receipts, sessionId, measure } = await s.agent.play(s.build(), s.place);
  assert.deepEqual([sessionId, receipts.length, measure.turns], ['resp_3', 3, 3]);
  assert.deepEqual(
    s.seen.map((turn) => [turn.status, turn.usage]),
    [1_000_000, 10, 10].map((inputTokens, i) => ['served', { inputTokens, outputTokens: i + 1 }]),
  );
  assert.deepEqual(
    s.lines().map(({ type, receipt }) => [type, receipt?.request]),
    [
      ['assistant', 1],
      ['user', undefined],
      ['assistant', 2],
      ['assistant', 3],
    ],
  );
});

Then('the place of a real session is made from the files of its launcher', async function () {
  const { root, worktree } = sessionFolders();
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'profiles'));
  writeFileSync(join(root, 'code.json'), 'the frozen file é');
  writeFileSync(join(root, 'profiles', 'builder.json'), 'not a profile');
  const place = sessionPlace(process, root);
  assert.deepEqual([place.node, place.guest], [process.execPath, join(PKG, 'src/tool-guest-main.mjs')]);
  assert.equal(place.lineBytes, admittedOutputBound(process.env));
  assert.equal(place.readLauncher('code.json'), 'the frozen file é');
  // The adapter reads the profile there too: this one is refused before anything starts.
  const started = place.runner({}).start({ profile: 'builder', cwd: worktree, command: ['node'] });
  await assert.rejects(started, /^SandboxError: PROFILE_INVALID: builder\.json n'est pas du JSON$/);
});

Then('a session offers the tools its profile allows, described for a strict call', () => {
  const offered = (profile: string) =>
    offeredTools(readFileSync(join(PKG, 'profiles', profile + '.json'), 'utf8'));
  assert.deepEqual(
    offered('builder').map(({ name }) => name),
    ['bash', 'read', 'edit', 'write'],
  );
  assert.deepEqual(
    offered('reviewer').map(({ name }) => name),
    ['bash', 'read'],
  );
  for (const { type, name, description, strict, parameters, ...rest } of offered('builder')) {
    assert.deepEqual([type, strict, rest], ['function', true, {}]);
    assert.ok(description.length > 20, name);
    // Strict calls need every field required, and no other field.
    const { type: shape, additionalProperties, properties, required, ...more } = parameters;
    assert.deepEqual([shape, additionalProperties, more], ['object', false, {}]);
    assert.deepEqual(required, Object.keys(properties!));
    const path = properties!['path'] as { description?: string } | undefined;
    if (path) assert.match(path.description!, /relative to the worktree/);
  }
});

Then('a Review session gives the verdict of its last message', async function () {
  const text = JSON.stringify(verdict);
  // Only a review has one, whatever a Build writes.
  const other = stage(this, [() => [says(text)]]);
  const built = await other.agent.play(other.build(), other.place);
  assert.deepEqual([built.measure.report, built.measure.structuredOutput], [text, undefined]);
  const s = stage(this, [
    () => [calls('c1', 'bash', { command: 'cat a.ts', wait_seconds: null })],
    () => [says(text)],
  ]);
  const outcome = await s.agent.play(s.review(), s.place);
  assert.equal(s.started[0]!.request.profile, 'reviewer');
  assert.equal(outcome.exitCode, 0);
  assert.deepEqual(outcome.measure.structuredOutput, verdict);
  assert.equal(outcome.measure.report, text);
  assert.deepEqual(outcome.measure.models, [SOL]);
  const { input, text: format, tools } = s.host.sent[0]!;
  assert.equal(
    (input[0] as { content: { text: string }[] }).content[0]!.text,
    `Trusted prompt\n\nEnd with one JSON object, the verdict, matching this schema.\n${verdictJsonSchema()}`,
  );
  assert.deepEqual(format, { format: { type: 'json_object' } });
  assert.deepEqual(tools, offeredTools(s.place.readLauncher('profiles/reviewer.json')));
  assert.deepEqual(
    s.seen.map(({ role, status }) => [role, status]),
    [
      ['review', 'served'],
      ['review', 'served'],
    ],
  );
});

Then('a session without a report, or whose model refuses, ends with exit code 1', async function () {
  const refusal: AnswerItem = {
    type: 'message',
    role: 'assistant',
    status: 'completed',
    content: [{ type: 'refusal', refusal: 'No.' }],
  };
  for (const [role, item] of [
    ['build', says(' \n')],
    ['build', refusal],
    ['review', refusal],
  ] as const) {
    const s = stage(this, [() => [item]]);
    const { exitCode, stopped, sessionId, measure } = await s.agent.play(s[role](), s.place);
    assert.deepEqual([exitCode, stopped, sessionId], [1, false, 'resp_1']);
    assert.deepEqual([measure.completed, measure.report, measure.structuredOutput], [false, '', undefined]);
    assert.deepEqual(
      s.seen.map((turn) => [turn.status, turn.usage]),
      [['invalid', usage(1)]],
    );
    assert.equal(s.lines().length, 1);
  }
});

Then(
  'a Review whose verdict does not match its schema is asked for it again in the same conversation',
  async function () {
    const wrong = [says('not JSON'), says(JSON.stringify({ ...verdict, extra: 1 })), thinks('no message')];
    const text = JSON.stringify(verdict);
    const s = stage(this, [...wrong.map((item) => () => [item]), () => [says(text)]]);
    const { exitCode, receipts, sessionId, measure } = await s.agent.play(s.review(), s.place);
    assert.deepEqual([exitCode, receipts.length, sessionId, measure.report], [0, 4, 'resp_4', text]);
    assert.deepEqual(measure.structuredOutput, verdict);
    assert.deepEqual(
      s.seen.map(({ status }) => status),
      ['invalid', 'invalid', 'invalid', 'served'],
    );
    // The model reads its own answer again, then what is wrong with it.
    const asked = s.host.sent[3]!.input as { role?: string; content?: { text: string }[] }[];
    assert.equal(asked.length, 8);
    assert.deepEqual([asked[2], asked[4], asked[6]], wrong);
    const messages = [3, 5, 7].map((at) => asked[at]!);
    assert.ok(messages.every(({ role }) => role === 'user'));
    const said = messages.map(({ content }) => content![0]!.text);
    for (const [i, part] of [/not valid JSON/, /extra/, /JSON/].entries()) {
      assert.match(said[i]!, /^This is not the verdict:\n/);
      assert.match(said[i]!, part);
      assert.match(said[i]!, /\nEnd with the JSON object alone, matching the schema\.$/);
    }
    assert.deepEqual(
      s.lines().filter(({ type }) => type === 'user'),
      said.map((output) => ({ type: 'user', output })),
    );
    // A model that never gives it is stopped by the time limit alone.
    let asks = 0;
    const never: Reply = async () => {
      asks++;
      await delay(50);
      return [says('not JSON')];
    };
    const endless = stage(this, Array(100).fill(never));
    const late = { ...endless.review(), config: { ...endless.review().config, limitSeconds: 1 } };
    const stopped = await endless.agent.play(late, endless.place);
    assert.deepEqual([stopped.exitCode, stopped.stopped, stopped.measure.completed], [1, true, false]);
    assert.ok(asks > 2, String(asks));
  },
);

Then('a session past its time limit is stopped and keeps what it already used', async function () {
  const s = stage(this, [() => [calls('c1', 'read', { path: 'a.ts', offset: null })], silent]);
  const { exitCode, stopped, sessionId, receipts, measure } = await s.agent.play(s.build({}, 1), s.place);
  assert.deepEqual([exitCode, stopped, sessionId], [1, true, 'resp_1']);
  assert.deepEqual(
    receipts.map(({ terminal, request, inputTokens }) => [terminal, request, inputTokens]),
    [
      ['completed', 1, 10],
      ['interrupted', 2, null],
    ],
  );
  // The usage of the request that was cut is unknown: its receipt says so, and the measure holds what was observed.
  assert.deepEqual([measure.completed, measure.report, measure.answers], [false, '', 2]);
  assert.deepEqual([measure.inputTokens, measure.outputTokens], [10, 1]);
  assert.equal(measure.durationSeconds, 1);
  assert.deepEqual(
    s.seen.map((turn) => [turn.status, turn.usage]),
    [
      ['served', usage(1)],
      ['stopped', null],
    ],
  );
  assert.ok(s.started[0]!.stops > 0);
  assert.equal(await s.agent.ready(s.review().config), true);

  // Its sandbox took all of its time: nothing was asked.
  const late = stage(this, []);
  const runner: typeof late.place.runner = (variables) => ({
    start: async (request) => {
      await delay(1100);
      return late.place.runner(variables).start(request);
    },
  });
  const nothing = await late.agent.play(late.build({}, 1), { ...late.place, runner });
  assert.deepEqual([nothing.stopped, nothing.receipts, nothing.measure.models], [true, [], []]);
  assert.deepEqual(late.seen, []);

  // Not one answer in its time: there is no model to name, and the Step says that nothing served the session.
  const none = stage(this, [silent]);
  const empty = await none.agent.play(none.build({}, 1), none.place);
  assert.deepEqual([empty.sessionId, empty.stopped, empty.measure.answers], [undefined, true, 1]);
  assert.equal(sessionIncident(none.stream()), 'no-model-message');
});

Then('a session whose requests are cut goes on, and counts each of them as unanswered', async function () {
  const read = calls('c1', 'read', { path: 'a.ts', offset: null });
  const s = stage(this, [cut, cut, () => [read], cut, () => [says('Done.')]]);
  const { exitCode, stopped, sessionId, receipts, measure } = await s.agent.play(s.build(), s.place);
  assert.deepEqual([exitCode, stopped, sessionId, measure.report], [0, false, 'resp_5', 'Done.']);
  const lost = (request: number) => ({
    model: ASTRA,
    request,
    terminal: 'interrupted',
    inputTokens: null,
    outputTokens: null,
  });
  const whole = (request: number) => ({
    model: ASTRA,
    request,
    terminal: 'completed',
    ...usage(request),
  });
  assert.deepEqual(receipts, [lost(1), lost(2), whole(3), lost(4), whole(5)]);
  // The measure holds what the answers used.
  assert.deepEqual([measure.answers, measure.inputTokens, measure.outputTokens], [5, 20, 8]);
  assert.deepEqual(
    s.seen.map((turn) => [turn.status, turn.usage]),
    [
      ['unanswered', null],
      ['unanswered', null],
      ['served', usage(3)],
      ['unanswered', null],
      ['served', usage(5)],
    ],
  );
  assert.equal(s.started.length, 1);
});

Then('a session whose sandbox is lost ends with exit code 1, whatever the model said', async function () {
  const s = stage(this, [() => [says('All is done.'), calls('c1', 'bash', {})]], {
    guest: (_stdin, stdout) => stdout.end(),
  });
  const { exitCode, stopped, receipts, measure } = await s.agent.play(s.build(), s.place);
  assert.deepEqual([exitCode, stopped, receipts.length], [1, false, 1]);
  assert.deepEqual([measure.completed, measure.report], [false, '']);
  assert.deepEqual([measure.inputTokens, measure.outputTokens, measure.models], [10, 1, [ASTRA]]);
  // No answer is made up for the call that was lost.
  assert.deepEqual(
    s.lines().map(({ type }) => type),
    ['assistant'],
  );
  assert.equal(await s.agent.ready(s.review().config), true);
});

Then(
  'a session the host ends with {string} is traced as {string}',
  async function (refusal: string, status: string) {
    for (const role of ['build', 'review'] as const) {
      const s = stage(this, [
        () => [calls('c1', 'read', { path: 'a.ts', offset: null })],
        () => Promise.reject(Error(refusal)),
      ]);
      const { exitCode, stopped, sessionId, receipts, measure } = await s.agent.play(s[role](), s.place);
      // The session ends like one of Claude Code: a refused pass, never a Step that stops without a commit.
      assert.deepEqual([exitCode, stopped, sessionId, receipts.length], [1, false, 'resp_1', 2]);
      assert.deepEqual([measure.completed, measure.report], [false, '']);
      const model = role === 'build' ? ASTRA : SOL;
      assert.deepEqual(s.seen, [
        { role, model, status: 'served', usage: usage(1) },
        { role, model, status, usage: null },
      ]);
      assert.ok(s.started[0]!.stops > 0);
      // Only a limit of the account says that no other session would be served.
      const limited = ['credit_exhausted', 'rate_limited'].includes(status);
      assert.equal(sessionIncident(s.stream()), limited ? 'rate-limit' : undefined);
      const last = s.lines().at(-1);
      if (limited) assert.deepEqual(last, { type: 'result', api_error_status: 429, ...identity });
      else assert.equal(last.type, 'user');
      // A host that a limit ended refuses the next session before any request: it fails the same way.
      if (await s.agent.ready(s.review().config)) continue;
      const next = await s.agent.play(s[role](), s.place);
      assert.deepEqual([next.exitCode, next.receipts], [1, []]);
      assert.deepEqual(s.seen.at(-1), { role, model, status: 'interrupted', usage: null });
    }
  },
);

Then(
  'a session whose answer is incomplete ends as invalid, with the usage of that answer',
  async function () {
    const used = { inputTokens: 10, outputTokens: 2 };
    const s = stage(this, [() => [calls('c1', 'read', { path: 'a.ts', offset: null })], short]);
    const { exitCode, stopped, receipts, measure } = await s.agent.play(s.build(), s.place);
    assert.deepEqual([exitCode, stopped, measure.completed], [1, false, false]);
    assert.deepEqual([receipts[1]!.terminal, measure.outputTokens], ['incomplete', 3]);
    assert.deepEqual(
      s.seen.map((turn) => [turn.status, turn.usage]),
      [
        ['served', usage(1)],
        ['invalid', used],
      ],
    );
  },
);

Then('a session refuses a stream past its bound and a sandbox that does not start', async function () {
  const reply: Reply = () => [says('Done.')];
  const whole = stage(this, [reply]);
  await whole.agent.play(whole.build(), whole.place);
  const bytes = Buffer.byteLength(whole.stream());
  const exact = stage(this, [reply]);
  assert.equal((await exact.agent.play(exact.build({ maxBytes: bytes }), exact.place)).exitCode, 0);
  const over = stage(this, [reply]);
  await assert.rejects(over.agent.play(over.build({ maxBytes: bytes - 1 }), over.place), {
    message: 'BUILD_RESPONSES_EDIT_REFUSED',
  });
  assert.equal(over.stream(), '');
  // The bound is on the whole stream, not on each line of it.
  const long = stage(this, [() => [calls('c1', 'read', { path: 'a.ts', offset: null })], reply]);
  await assert.rejects(long.agent.play(long.build({ maxBytes: bytes + 20 }), long.place), {
    message: 'BUILD_RESPONSES_EDIT_REFUSED',
  });
  const refusal = new SandboxError('ISOLATION_UNAVAILABLE', 'fixture');
  const s = stage(this, []);
  const runner = () => ({ start: () => Promise.reject(refusal) });
  await assert.rejects(s.agent.play(s.build(), { ...s.place, runner }), refusal);
  assert.deepEqual([s.seen, s.host.sent], [[], []]);
});

Then('the agent is ready for the OpenAI models its host still admits', async function () {
  const s = stage(this, [() => [says('Done.')]]);
  const { config } = s.review();
  assert.equal(await s.agent.ready(config), true);
  assert.equal(await s.agent.ready({ ...config, provider: 'anthropic' as 'openai' }), false);
  assert.equal(await s.agent.ready({ ...config, model: 'gpt-other' as typeof SOL }), false);
  assert.deepEqual(s.agent.client, client);
  await assert.rejects(
    s.agent.play(s.build({ config: { ...s.build().config, model: 'x' as typeof SOL } }), s.place),
  );
  assert.deepEqual(s.started, []);
  // Who watches the requests is the choice of the launcher.
  const quiet = responsesAgent(s.host, client);
  assert.equal((await quiet.play(s.build(), s.place)).exitCode, 0);
});
