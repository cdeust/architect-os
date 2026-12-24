import assert from 'node:assert/strict';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { filePassJournals, waitingPass } from '../../src/pass-journal-file.js';
import {
  InMemoryPassJournals,
  once,
  passIdentity,
  type PassJournal,
  type PassJournals,
  type Pause,
} from '../../src/paused-pass.js';
import { buildBrief } from '../../src/step-tool.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';

interface Journals {
  open: PassJournals;
  /** The state of the runs, on the adapter of the files. */
  states: string;
  journal?: PassJournal;
  played: number;
  value?: unknown;
}
const journals = (world: SandboxWorld) => stored<Journals>(world, 'passJournals');
const opened = (world: SandboxWorld): PassJournal =>
  journals(world).journal ?? assert.fail('no journal is open');

Given('the pass journals {string}', function (adapter: string) {
  assert.ok(adapter === 'in memory' || adapter === 'files', adapter);
  const states = mkdtempSync(join(tmpdir(), 'aos-journal-'));
  this.cleanups.push(() => rmSync(states, { recursive: true, force: true }));
  if (adapter === 'in memory') {
    this.state['passJournals'] = {
      open: new InMemoryPassJournals().open,
      states,
      played: 0,
    } satisfies Journals;
    return;
  }
  let runs = 0;
  // Each journal is opened by a run of its own, which has just reserved the folder of the step.
  const open: PassJournals = (step, identity, work) => {
    const retained = join(states, String(++runs), step);
    mkdirSync(retained, { recursive: true });
    return filePassJournals(states, (of) => {
      assert.equal(of, step);
      return retained;
    })(step, identity, work);
  };
  this.state['passJournals'] = { open, states, played: 0 } satisfies Journals;
});

const commitOf = (letter: string): string => letter.repeat(40);
const cutSessions = (count: number): Pause['cut'] =>
  Array.from({ length: count }, () => ({
    role: 'review' as const,
    name: 'quality',
    model: 'claude-opus-5-5',
    effort: 'high',
    completed: false,
    exitCode: 1,
    stopped: false,
    durationSeconds: 1,
    costUsd: 0,
    costByModel: {},
    cut: 'STEP_MODEL_UNAVAILABLE' as const,
  }));
const pauseOf = (work: string | undefined, count: number): Pause => ({
  code: 'STEP_MODEL_UNAVAILABLE',
  startedAt: '2026-11-18T09:30:00.000Z',
  ...(work === undefined ? {} : { work: commitOf(work) }),
  cut: cutSessions(count),
});

When(
  'the journal of {string} is opened for the identity {string}',
  function (step: string, identity: string) {
    const j = journals(this);
    j.journal = j.open(step, identity, undefined);
  },
);
When(
  'the journal of {string} is opened for the identity {string} and the work {string}',
  function (step: string, identity: string, work: string) {
    const j = journals(this);
    j.journal = j.open(step, identity, commitOf(work));
  },
);
When('it keeps the effect {string} as {string}', function (effect: string, value: string) {
  opened(this).keep(effect, { given: 'a', value });
});
When('it waits with the work {string} and {int} cut session', function (work: string, count: number) {
  opened(this).pause(pauseOf(work, count));
});
When('it waits with no work and {int} cut session', function (count: number) {
  opened(this).pause(pauseOf(undefined, count));
});
When('it is closed', function () {
  opened(this).close();
});

const holds = (world: SandboxWorld, effect: string, value: string): void =>
  assert.deepEqual(opened(world).read(effect), { given: 'a', value });

Then('it has no earlier pause, and holds no effect {string}', function (effect: string) {
  const { earlier, read } = opened(this);
  assert.deepEqual([earlier, read(effect)], [undefined, undefined]);
});
Then('its earlier pause has the work {string} and {int} cut session', function (work: string, count: number) {
  assert.deepEqual(opened(this).earlier, pauseOf(work, count));
});
Then('its earlier pause has no work and {int} cut sessions', function (count: number) {
  assert.deepEqual(opened(this).earlier, pauseOf(undefined, count));
});
Then('it holds the effect {string} as {string}', function (effect: string, value: string) {
  holds(this, effect, value);
});
Then('it has an earlier pause, and holds only {string}', function (effect: string) {
  const journal = opened(this);
  assert.deepEqual(journal.earlier, pauseOf(undefined, 0));
  assert.equal(journal.read('build'), undefined);
  holds(this, effect, 'found');
});

const folderOf = (world: SandboxWorld, run: number): string =>
  join(journals(world).states, String(run), 'demo', 'journal');

Then(
  'the journal folder of the run {int} is private and holds {string}',
  function (run: number, files: string) {
    const folder = folderOf(this, run);
    assert.deepEqual(readdirSync(folder).sort(), files.split(' '));
    const mode = (path: string): number => statSync(path).mode & 0o777;
    assert.equal(mode(folder), 0o700);
    for (const file of readdirSync(folder)) assert.equal(mode(join(folder, file)), 0o600);
  },
);
Then(
  'the state of the run {int} waits with the work {string} and {int} cut session',
  function (run: number, work: string, count: number) {
    const folder = folderOf(this, run);
    assert.deepEqual(waitingPass(dirname(folder)), { folder, pause: pauseOf(work, count) });
  },
);
Then('the state of the run {int} waits for nothing', function (run: number) {
  assert.equal(waitingPass(dirname(folderOf(this, run))), undefined);
});
Then('the run {int} has no journal folder', function (run: number) {
  assert.equal(existsSync(folderOf(this, run)), false);
});

Given('a process whose umask hides nothing', function () {
  const before = process.umask(0);
  this.cleanups.push(() => void process.umask(before));
});

const rewrite = (path: string, change: (text: string) => string): void =>
  writeFileSync(path, change(readFileSync(path, 'utf8')));

When(
  'the files of the run {int} are copied to the run {int}, with {int} cut sessions',
  function (run: number, other: number, count: number) {
    const folder = folderOf(this, other);
    cpSync(folderOf(this, run), folder, { recursive: true });
    rewrite(join(folder, 'pause.json'), (text) =>
      JSON.stringify({ ...(JSON.parse(text) as object), pause: pauseOf(undefined, count) }),
    );
  },
);
When('the pause of the run {int} names a commit {word} another word', function (run: number, where: string) {
  const [before, after] = where === 'after' ? ['HEAD ', ''] : ['', ' HEAD'];
  rewrite(join(folderOf(this, run), 'pause.json'), (text) =>
    text.replace(commitOf('a'), `${before}${commitOf('a')}${after}`),
  );
});
When('the file {string} of the run {int} is cut in its middle', function (file: string, run: number) {
  rewrite(join(folderOf(this, run), file), (text) => text.slice(0, text.length / 2));
});
When('the file {string} of the run {int} is open to other accounts', function (file: string, run: number) {
  chmodSync(join(folderOf(this, run), file), 0o644);
});
When('the file {string} of the run {int} is of another form', function (file: string, run: number) {
  rewrite(join(folderOf(this, run), file), (text) =>
    JSON.stringify({ ...(JSON.parse(text) as object), more: true }),
  );
});

// --- an effect ---------------------------------------------------------------------------------------------------

/** Ask for the effect "build" as a step does; `schema` is what the caller reads its value with. */
async function ask(
  world: SandboxWorld,
  input: unknown,
  value: unknown,
  schema = (): z.ZodType => z.unknown(),
) {
  const j = journals(world);
  j.value = await once(opened(world), 'build', input, schema, async () => {
    j.played++;
    return value;
  });
}

/** `{credential}` is a key of the Console, composed at run time. */
const valueOf = (text: string): string =>
  text === '{credential}' ? ['sk', 'ant', 'api03', 'a'.repeat(40)].join('-') : text;

When(
  'the effect "build" is asked with the input {string} and gives {string}',
  async function (input: string, value: string) {
    const j = journals(this);
    j.journal = j.open('demo', 'one', undefined);
    await ask(this, input, valueOf(value));
    assert.equal(j.value, valueOf(value));
  },
);
When('it is asked again with the same input', async function () {
  await ask(this, 'a', 'again');
});
When('it is asked again with another input', async function () {
  await ask(this, 'b', 'again');
});
When('it is asked again with a form that no longer fits', async function () {
  await ask(this, 'a', 'again', () => z.literal('again'));
});
Then('it was played {int} time(s)', function (count: number) {
  const j = journals(this);
  assert.equal(j.played, count);
  assert.equal(j.value, count === 1 ? 'done' : 'again');
});

const COSTS = '{"__proto__":1,"a":2}';
When(
  'an effect gives the costs of the models "__proto__" and "a", and its pass is taken up',
  async function () {
    const j = journals(this);
    const costs = () => z.record(z.string(), z.number());
    j.journal = j.open('demo', 'one', undefined);
    await ask(this, 'a', JSON.parse(COSTS), costs);
    j.journal.pause(pauseOf(undefined, 0));
    j.journal = j.open('demo', 'one', undefined);
    await ask(this, 'a', {}, costs);
  },
);
Then('the effect has the same costs, and was played {int} time(s)', function (count: number) {
  const j = journals(this);
  assert.deepEqual([JSON.stringify(j.value), j.played], [COSTS, count]);
});

// --- the identity of a pass --------------------------------------------------------------------------------------

type Identified = Parameters<typeof passIdentity>[0];
const pass = (): Identified => ({
  step: 'demo',
  start: { commit: commitOf('a'), tree: commitOf('b') },
  inputs: { 'brief.md': 'brief', 'step.json': 'step' },
  launcher: { 'code.json': 'code', 'prompts/build.md': 'prompt' },
});
const CHANGES: Readonly<Record<string, (one: Identified) => Identified>> = {
  'its step': (one) => ({ ...one, step: 'other' }),
  'its commit': (one) => ({ ...one, start: { ...one.start, commit: commitOf('c') } }),
  'its tree': (one) => ({ ...one, start: { ...one.start, tree: commitOf('c') } }),
  'an input': (one) => ({ ...one, inputs: { ...one.inputs, 'brief.md': 'other' } }),
  'a launcher file': (one) => ({ ...one, launcher: { ...one.launcher, 'code.json': 'other' } }),
  "an input's name": (one) => ({ ...one, inputs: { 'brief.md': 'brief', 'plan.md': 'step' } }),
};

for (const [what, change] of Object.entries(CHANGES))
  Then(`the identity of a pass changes with ${what}`, function () {
    assert.notEqual(passIdentity(change(pass())), passIdentity(pass()));
  });
Then('the identity of a pass is the same whatever the order of its files', function () {
  const { inputs, launcher, ...rest } = pass();
  const reversed = (files: Readonly<Record<string, string>>) =>
    Object.fromEntries(Object.entries(files).reverse());
  const other = { ...rest, inputs: reversed(inputs), launcher: reversed(launcher) };
  assert.equal(passIdentity(other), passIdentity(pass()));
  assert.match(passIdentity(other), /^[0-9a-f]{64}$/);
});

Then(
  'the brief {string} of a build whose earlier session was cut is:',
  function (brief: string, text: string) {
    const given = buildBrief(brief.replaceAll('\\n', '\n'), [], undefined, 'none', [], true);
    assert.equal(given, `${text}\n`);
  },
);
