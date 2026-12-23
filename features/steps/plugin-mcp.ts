import assert from 'node:assert/strict';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as wait } from 'node:timers/promises';
import type { DataTable } from '@cucumber/cucumber';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { ArchitectWorld } from '../support/world.js';
import { CODEBASE_DIGEST, installedPlugin, readyEngine, renamePlugin } from '../support/plugin-engine.js';
import type { PluginFixture } from '../support/plugin-engine.js';
import { PLUGIN, pluginModule } from '../support/plugin-modules.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

interface Answer {
  readonly text: string;
  readonly isError: boolean;
}

interface EngineCall {
  readonly cwd: string;
  readonly args: string[];
  readonly receipt: string | null;
}

const fixture = (world: ArchitectWorld) => stored<PluginFixture>(world, 'plugin');
const client = (world: ArchitectWorld) => stored<Client>(world, 'client');
const answer = (world: ArchitectWorld) => stored<Answer>(world, 'answer');

function keep(world: ArchitectWorld, made: PluginFixture): PluginFixture {
  world.state['plugin'] = made;
  world.cleanups.push(() => rmSync(made.root, { recursive: true, force: true }));
  return made;
}

/** What the engine received: the npm script and its arguments, without the launcher that comes before them. */
function engineCalls(world: ArchitectWorld): (EngineCall & { script: string; rest: string[] })[] {
  const { log } = fixture(world);
  if (!existsSync(log)) return [];
  return readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as EngineCall)
    .map((call) => ({ ...call, script: call.args[6]!, rest: call.args.slice(8) }));
}

async function call(world: ArchitectWorld, name: string, input: object): Promise<Answer> {
  const result = await client(world).callTool({ name, arguments: { ...input } });
  const [content] = result.content as { type: string; text: string }[];
  const got = { text: content!.text, isError: result.isError === true };
  world.state['answer'] = got;
  return got;
}

const requestInput = ({ worktree, target }: PluginFixture) => ({
  worktree,
  target,
  size: 'standard',
  feature: 'Add widget support',
});

Given('an installed engine that answers as {string}', function (mode: string) {
  keep(this, readyEngine(mode));
});

When(/^(?:the official MCP client|it) connects to the plugin$/, async function () {
  const { plugin, env } = fixture(this);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(plugin, 'libexec', 'mcp-entry.mjs')],
    env: env as Record<string, string>,
  });
  const connected = new Client({ name: 'scenario', version: '1' });
  await connected.connect(transport);
  this.cleanups.unshift(() => connected.close());
  this.state['client'] = connected;
  this.state['server'] = transport.pid;
});

Then('it reads the instructions of the server and these tools:', async function (table: DataTable) {
  const { tools } = await client(this).listTools();
  assert.deepEqual(
    tools.map(({ name, annotations }) => [name, annotations?.readOnlyHint === true ? 'yes' : '']),
    table.rows(),
  );
  const instructions = readFileSync(join(PLUGIN, 'libexec', 'instructions.md'), 'utf8');
  assert.equal(client(this).getInstructions(), instructions);
  assert.equal(client(this).getServerVersion()?.name, 'architect-os');
  // Each tool the instructions name exists, and each skill they name is shipped.
  const named = [...instructions.matchAll(/`([a-z_-]+)`/g)].map(([, name]) => name!);
  const known = [...tools.map(({ name }) => name), ...readdirSync(join(PLUGIN, 'skills'))];
  assert.deepEqual(
    named.filter((name) => !known.includes(name)),
    [],
  );
});

Then('every input of every tool is described, and no other input is accepted', async function () {
  const check = (schema: Record<string, unknown>, at: string): void => {
    assert.equal(schema['additionalProperties'], false, at);
    const properties = schema['properties'] as Record<string, Record<string, unknown>>;
    for (const [name, inner] of Object.entries(properties)) {
      if (inner['type'] === 'object') check(inner, `${at}.${name}`);
      else assert.ok(String(inner['description'] ?? '').endsWith('.'), `${at}.${name} is not described`);
    }
  };
  for (const { name, description, inputSchema } of (await client(this).listTools()).tools) {
    assert.ok(description?.endsWith('.'), `${name} is not described`);
    check(inputSchema as Record<string, unknown>, name);
  }
});

async function refusedCall(world: ArchitectWorld, name: string, input: object): Promise<void> {
  world.state['refused'] = await client(world)
    .callTool({ name, arguments: { ...input } })
    .then(
      () => assert.fail('the call was not refused'),
      (error: unknown) => error,
    );
}

When(/^it calls "([a-z_]+)" with the arguments (.+)$/, async function (name: string, input: string) {
  await refusedCall(this, name, JSON.parse(input) as object);
});

When('it answers a question with the choices {string} and {int}', async function (one: string, two: number) {
  const given = { run_id: 'r', action_sha256: 'a'.repeat(64), selected: [one, two], freeform: '' };
  await refusedCall(this, 'plan_resume', { worktree: '/w', answer: given });
});

Then('the call is refused with the code {int} and {string}', function (code: number, reason: string) {
  const error = stored<{ code: number; message: string }>(this, 'refused');
  assert.equal(error.code, code);
  assert.ok(error.message.includes(reason), error.message);
});

Then('the engine was not called', function () {
  assert.deepEqual(engineCalls(this), []);
});

// The messages themselves, over the two streams, with tools of the scenario: what the official client never sends.
interface Wire {
  readonly input: PassThrough;
  readonly lines: string[];
  readonly ended: Promise<void>;
  readonly next: (count: number) => Promise<void>;
}

type Call = Parameters<Awaited<ReturnType<typeof pluginModule<'mcp'>>>['serve']>[0]['call'];

async function wire(call: Call, every?: number): Promise<Wire> {
  const { serve } = await pluginModule('mcp');
  const input = new PassThrough();
  const output = new PassThrough({ encoding: 'utf8' });
  const lines: string[] = [];
  let heard = () => {};
  output.on('data', (text: string) => {
    lines.push(...text.trim().split('\n'));
    heard();
  });
  const next = async (count: number) => {
    while (lines.length < count) await new Promise<void>((resolve) => (heard = resolve));
  };
  const tool = {
    name: 'work',
    description: 'Works.',
    inputSchema: { type: 'object', properties: {}, required: [] },
  };
  const server = { serverInfo: { name: 'scenario', version: '1' }, instructions: '' };
  const ended = serve({ input, output, server, tools: [tool], call, ...(every ? { every } : {}) });
  return { input, lines, ended, next };
}

const send = ({ input }: Wire, message: object) =>
  input.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const idle: Call = () => Promise.resolve({ status: 0, stdout: 'done', stderr: '' });

When('a client asks the server for the revision {string}', async function (protocolVersion: string) {
  const open = await wire(idle);
  const params = { protocolVersion, capabilities: {}, clientInfo: { name: 'c', version: '1' } };
  send(open, { id: 1, method: 'initialize', params });
  await open.next(1);
  open.input.end();
  await open.ended;
  this.state['initialized'] = JSON.parse(open.lines[0]!);
});

Then('the server answers with the revision {string}', function (protocolVersion: string) {
  assert.deepEqual(stored<object>(this, 'initialized'), {
    jsonrpc: '2.0',
    id: 1,
    result: {
      protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'scenario', version: '1' },
      instructions: '',
    },
  });
});

When(/^a client sends the server the line (.+)$/, async function (line: string) {
  const open = await wire(idle);
  open.input.write(`\n${line}\n`);
  send(open, { id: 'after', method: 'ping' });
  while (!open.lines.at(-1)?.includes('"after"')) await open.next(open.lines.length + 1);
  open.input.end();
  await open.ended;
  this.state['lines'] = open.lines;
});

Then(/^the server answers (nothing|\{.+\})$/, function (expected: string) {
  const answers = stored<string[]>(this, 'lines').slice(0, -1);
  assert.deepEqual(answers, expected === 'nothing' ? [] : [expected]);
});

Then('it still answers a ping', function () {
  assert.equal(stored<string[]>(this, 'lines').at(-1), '{"jsonrpc":"2.0","id":"after","result":{}}');
});

const WORK = ['request', 'plan_start', 'plan_summary', 'plan_materialize', 'admit', 'run_step', 'deliver'];

async function work(world: ArchitectWorld, last = 'deliver'): Promise<Record<string, Answer>> {
  const { worktree, target } = fixture(world);
  const answers: Record<string, Answer> = {};
  for (const name of WORK.slice(0, WORK.indexOf(last) + 1)) {
    const more = name === 'request' ? requestInput(fixture(world)) : name === 'admit' ? { target } : {};
    const input = name === 'deliver' ? { until_ci: true } : more;
    answers[name] = await call(world, name, { worktree, ...input });
    if (name !== last) assert.equal(answers[name].isError, false, `${name}: ${answers[name].text}`);
  }
  return answers;
}

When('it calls the tools of the whole work for one worktree', async function () {
  this.state['work'] = await work(this);
});

When('it calls the tools of the whole work until {string}', async function (last: string) {
  await work(this, last);
});

/** The directory the tools keep the only Step of the scenario in, and what they wrote of it. */
function keptStep({ data }: PluginFixture): { folder: string; state: Record<string, unknown> } {
  const [name, ...others] = readdirSync(join(data, 'steps'));
  assert.deepEqual(others, []);
  assert.match(name!, /^add-widget-[0-9a-f]{64}$/);
  const folder = join(data, 'steps', name!);
  return { folder, state: JSON.parse(readFileSync(join(folder, 'state.json'), 'utf8')) };
}

Then('the engine received the commands of the work in order, on the files the tools kept', function () {
  const made = fixture(this);
  const { folder, state } = keptStep(made);
  const attempt = join(folder, 'attempt-1');
  const [request, policy, step] = ['request.json', 'policy.json', 'add-widget'].map((f) => join(attempt, f));
  const reviewed = ['/tmp/d.json', '/tmp/p.json', policy];
  const calls = engineCalls(this);
  assert.deepEqual(calls[0]!.rest.slice(0, 4), ['feature-request', 'normal', request, policy]);
  const descriptor = JSON.parse(calls[0]!.rest.at(-1)!) as Record<string, unknown>;
  assert.equal(descriptor['target'], made.target);
  assert.equal(descriptor['worktree'], made.worktree);
  const { plan_step, request_size, feature_description } = descriptor['input'] as Record<string, unknown>;
  assert.deepEqual(
    [plan_step, request_size, feature_description],
    ['add-widget', 'standard', 'Add widget support'],
  );
  assert.deepEqual(
    calls.slice(1).map(({ script, rest, cwd, receipt }) => [script, rest, cwd, receipt]),
    [
      [
        'plan:spec',
        ['start', state['session'], join(made.engine, '.spec-producer'), request],
        made.worktree,
        null,
      ],
      ['plan', ['summary', ...reviewed], made.engine, null],
      ['plan', ['materialize', ...reviewed, step], made.engine, null],
      ['admit', ['auto', ...reviewed, step, made.worktree, made.target], made.engine, null],
      ['step', [step], made.worktree, '/tmp/issued-receipt.json'],
      ['deliver', ['add-widget', '--until', 'ci'], made.worktree, null],
    ],
  );
  assert.ok(stored<Record<string, Answer>>(this, 'work')['deliver']!.text.includes('pull/42'));
});

Then('everything the tools kept is private and outside the project', function () {
  const made = fixture(this);
  const modes = (path: string): number[] =>
    statSync(path).isDirectory()
      ? [statSync(path).mode, ...readdirSync(path).flatMap((name) => modes(join(path, name)))]
      : [];
  const { folder } = keptStep(made);
  assert.ok(modes(folder).every((mode) => (mode & 0o077) === 0));
  assert.equal(statSync(join(folder, 'state.json')).mode & 0o777, 0o600);
  assert.ok(relative(join(made.root, 'project'), folder).startsWith('..'));
  assert.deepEqual(readdirSync(join(made.root, 'project')), ['.claude']);
});

/** The words of a command line of the shell, read by the shell itself. */
const quoted = (word: string) => (/^[\w./:@%+=-]+$/.test(word) ? word : `'${word}'`);

Then('the answer of plan_summary is the Plan, then the command the person runs to approve it', function () {
  const made = fixture(this);
  const { text } = stored<Record<string, Answer>>(this, 'work')['plan_summary']!;
  const policy = join(keptStep(made).folder, 'attempt-1', 'policy.json');
  const words = [join(PLUGIN, 'cli/architect-os-deliver'), 'plan-approve', '--launcher', made.engine].concat([
    '--define',
    '/tmp/d.json',
    '--plan',
    '/tmp/p.json',
    '--policy',
    policy,
  ]);
  assert.equal(
    text,
    '# Plan Summary\n\nHuman readable summary.\n\n\nTo approve this Plan, the person runs this in their own ' +
      'terminal, reads it there and types approve:\n' +
      `ARCHITECT_OS_RUNTIME_ROOT=${made.runtime} ${words.map(quoted).join(' ')}\n`,
  );
});

When('it has requested a planning', async function () {
  const { isError, text } = await call(this, 'request', requestInput(fixture(this)));
  assert.equal(isError, false, text);
});

When('it requests a planning again', async function () {
  await call(this, 'plan_start', { worktree: fixture(this).worktree });
  await call(this, 'request', requestInput(fixture(this)));
});

When('it starts the planning and gives the answer of the person', async function () {
  const { worktree } = fixture(this);
  this.state['question'] = await call(this, 'plan_start', { worktree });
  const { run_id, action_sha256 } = JSON.parse(answer(this).text.split('\n')[0]!) as Record<string, string>;
  const given = { run_id, action_sha256, selected: ['Keep "it"'], freeform: 'Because.' };
  this.state['given'] = given;
  await call(this, 'plan_resume', { worktree, answer: given });
});

Then('the question was given back as a result with the line about its cost', function () {
  const { text, isError } = stored<Answer>(this, 'question');
  assert.equal(isError, false);
  assert.ok(text.startsWith('{"status":"question"'), text);
  assert.ok(text.endsWith('architect-os plan:spec: this command 0.10 USD\n'), text);
});

Then('the engine received the answer in a private file', function () {
  const { folder, state } = keptStep(fixture(this));
  const file = join(folder, 'attempt-1', 'answer-1.json');
  const { rest } = engineCalls(this).at(-1)!;
  assert.deepEqual([rest[0], rest[1], rest[4]], ['resume', state['session'], file]);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), stored(this, 'given'));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(answer(this).isError, false);
  assert.equal(state['reviewed_plan'], '/tmp/p.json');
});

When('it calls {string} for the worktree', async function (name: string) {
  const { worktree, target } = fixture(this);
  await call(this, name, name === 'admit' ? { worktree, target } : { worktree });
});

When('it calls {string} for the directory {string}', async function (name: string, directory: string) {
  const { root } = fixture(this);
  if (directory !== 'missing') mkdirSync(join(root, directory));
  await call(this, name, { worktree: directory === 'relative' ? directory : join(root, directory) });
});

Then('the answer is a refusal that says {string}', function (words: string) {
  const { isError, text } = answer(this);
  assert.equal(isError, true, text);
  assert.ok(text.includes(words), text);
});

Then(/^the last answer is a (refusal|result) that says "(.+)"$/, function (kind: string, words: string) {
  const { isError, text } = answer(this);
  assert.equal(isError, kind === 'refusal', text);
  assert.ok(text.includes(words), text);
});

Then('it gives the command of the person, which starts the same planning', function () {
  const made = fixture(this);
  const { folder, state } = keptStep(made);
  const words = [join(PLUGIN, 'cli/architect-os-deliver'), 'plan-start', '--launcher', made.engine].concat(
    ['--worktree', made.worktree, '--session', String(state['session'])],
    ['--request', join(folder, 'attempt-1', 'request.json')],
  );
  const command = `ARCHITECT_OS_RUNTIME_ROOT=${made.runtime} ${words.map(quoted).join(' ')}`;
  assert.ok(answer(this).text.includes(`\n${command}\nThen call plan_resume.\n`), answer(this).text);
});

Then('the two attempts are both kept, under two sessions', function () {
  const { folder, state } = keptStep(fixture(this));
  assert.deepEqual(readdirSync(folder).sort(), ['attempt-1', 'attempt-2', 'state.json']);
  for (const attempt of ['attempt-1', 'attempt-2'])
    assert.ok(existsSync(join(folder, attempt, 'request.json')));
  const started = engineCalls(this).find(({ script }) => script === 'plan:spec')!.rest[1]!;
  assert.match(started, /-1$/);
  assert.equal(state['session'], started.replace(/-1$/, '-2'));
});

Then('{string} waits for {string} again', async function (name: string, first: string) {
  const { isError, text } = await call(this, name, { worktree: fixture(this).worktree });
  assert.deepEqual([isError, text], [true, `STEP_NOT_READY: call ${first} first`]);
});

Given('its {string} is gone', function (part: string) {
  const { engine, data, runtime } = fixture(this);
  const spec = join(engine, '.spec-producer', 'mcp-server', 'index.js');
  const codebase = join(engine, '.codebase-producer', CODEBASE_DIGEST, 'ai-architect-mcp-codebase');
  const places: Record<string, string[]> = {
    dependencies: [join(engine, 'node_modules')],
    'runtime root': [runtime],
    record: [join(data, 'engine')],
    'Spec server': [spec],
    'Codebase binary': [codebase],
  };
  if (part === 'servers') for (const file of [spec, codebase]) writeFileSync(file, 'other bytes');
  else for (const path of places[part]!) rmSync(path, { recursive: true });
});

Then(
  '{string} names what is missing and {string} as what comes next',
  async function (name: string, next: string) {
    const refusal = answer(this).text;
    const said = JSON.parse((await call(this, name, {})).text) as { missing: string[]; next: string };
    assert.equal(said.next, next);
    assert.equal(refusal, `ENGINE_NOT_READY: call setup first (missing: ${said.missing.join(', ')})`);
  },
);

When('it starts {string}, which does not end', async function (name: string) {
  const made = fixture(this);
  const { worktree } = made;
  await work(this, 'admit');
  const heard: string[] = [];
  const cancel = new AbortController();
  this.state['cancel'] = cancel;
  this.state['heard'] = heard;
  let started = () => {};
  const session = new Promise<void>((resolve) => (started = resolve));
  const onprogress = ({ message }: { message?: string }) => {
    heard.push(message!);
    started();
  };
  this.state['pending'] = client(this)
    .callTool({ name, arguments: { worktree } }, undefined, { onprogress, signal: cancel.signal })
    .catch((error: unknown) => error);
  await session;
  this.state['session'] = Number(readFileSync(join(worktree, 'session.pid'), 'utf8'));
});

Then('the client hears {string} while the call runs', function (line: string) {
  assert.deepEqual(stored<string[]>(this, 'heard'), [line]);
  stored<AbortController>(this, 'cancel').abort();
});

When('the client cancels it', function () {
  stored<AbortController>(this, 'cancel').abort('not needed any more');
});

When('the client goes away', async function () {
  await client(this).close();
});

When('the server is asked to stop', function () {
  process.kill(stored<number>(this, 'server'), 'SIGTERM');
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    // A process that ended and that nobody waited for still answers: its state says so (proc(5)).
    return process.platform !== 'linux' || !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'));
  } catch {
    return false;
  }
};

Then('no process of the engine is left', { timeout: 20_000 }, async function () {
  // The scenario fails by its own time limit when the process stays.
  while (alive(stored<number>(this, 'session'))) await wait(20);
  await stored<Promise<unknown>>(this, 'pending');
});

When('a tool of the server says nothing for three periods', async function () {
  let finish = () => {};
  const silent = new Promise<void>((resolve) => (finish = resolve));
  const open = await wire(async () => {
    await silent;
    return { status: 0, stdout: 'done', stderr: '' };
  }, 5);
  send(open, { id: 1, method: 'tools/call', params: { name: 'work', _meta: { progressToken: 'p' } } });
  await open.next(3);
  finish();
  open.input.end();
  await open.ended;
  this.state['lines'] = open.lines;
});

Then('the client was told three times that the call goes on, with the time since its start', function () {
  const lines = stored<string[]>(this, 'lines').map((line) => JSON.parse(line) as Record<string, unknown>);
  const told = lines.slice(0, 3).map(({ method, params }) => {
    assert.equal(method, 'notifications/progress');
    return params as { progressToken: string; progress: number; message: string };
  });
  assert.ok(told.every(({ progressToken, message }) => progressToken === 'p' && message === 'work'));
  const [one, two, three] = told.map(({ progress }) => progress);
  assert.ok(0 < one! && one! < two! && two! < three! && three! < 30, `${one} ${two} ${three}`);
  assert.deepEqual(lines.at(-1), {
    jsonrpc: '2.0',
    id: 1,
    result: { content: [{ type: 'text', text: 'done' }], isError: false },
  });
});

When('a tool says a line to a client that asked for no progress', async function () {
  const open = await wire(async (_tool, _input, { say }) => {
    say('one line');
    return { status: null, stdout: '', stderr: '' };
  });
  send(open, { id: 1, method: 'tools/call', params: { name: 'work' } });
  await open.next(1);
  open.input.end();
  await open.ended;
  this.state['lines'] = open.lines;
});

Then('the client receives the answer alone', function () {
  assert.deepEqual(stored<string[]>(this, 'lines'), [
    '{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"exit null"}],"isError":true}}',
  ]);
});

/** An operator's engine next to the plugin, as the row of the scenario describes it. */
function namedEngine({ root, engine }: PluginFixture, name: string): string {
  const directory = join(root, 'named');
  if (name === 'a relative engine named') return 'named';
  mkdirSync(directory);
  const aos = join(directory, 'aos');
  if (name.endsWith('is a link')) symlinkSync(join(ROOT, 'aos'), aos);
  else if (!name.endsWith('has no aos'))
    writeFileSync(aos, '', { mode: name.endsWith('no program') ? 0o600 : 0o700 });
  assert.notEqual(directory, engine);
  return directory;
}

Given(/^a plugin that is (.+)$/, async function (described: string) {
  let made = keep(this, installedPlugin());
  const env: NodeJS.ProcessEnv = { ...made.env };
  if (described === 'added from a checkout') {
    const checkout = join(made.root, 'checkout');
    cpSync(made.plugin, join(checkout, 'plugins', 'architect-os'), { recursive: true });
    writeFileSync(join(checkout, 'aos'), '');
    chmodSync(join(checkout, 'aos'), 0o700);
    made = { ...made, plugin: join(checkout, 'plugins', 'architect-os') };
  }
  if (described === 'in a directory that names no commit') made = renamePlugin(made, 'architect-os');
  const [, named] = /, with (?:an )?(.+)$/.exec(described) ?? [];
  if (named !== undefined) env['ARCHITECT_OS_LAUNCHER'] = namedEngine(made, named);
  this.state['plugin'] = made;
  const { engineOf } = await pluginModule('engine');
  try {
    this.state['engine'] = engineOf({ pluginRoot: made.plugin, dataRoot: made.data, env });
  } catch (error) {
    this.state['engine'] = error;
  }
});

Then(/^its engine is (.+)$/, function (expected: string) {
  const made = fixture(this);
  const found = stored<Error | { kind: string; directory: string; repository: string }>(this, 'engine');
  if (expected.startsWith('refused: ')) {
    assert.ok(found instanceof Error);
    assert.equal(`refused: ${found.message}`, expected);
    return;
  }
  assert.ok(!(found instanceof Error), String(found));
  const places: Record<string, [string, string]> = {
    'that checkout': ['checkout', dirname(dirname(made.plugin))],
    'its own commit, in the data directory': ['installed', made.engine],
    'the one the operator named': ['named', join(made.root, 'named')],
  };
  assert.deepEqual([found.kind, found.directory], places[expected]);
  assert.equal(found.repository, join(made.root, 'origin.git'));
});
