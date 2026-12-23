// What a Step says of its progress (features/step-progress.feature): the lines of the passes of `paused-pass.ts`, and
// the function that tells them.
import { strict as assert } from 'node:assert';
import { PassThrough } from 'node:stream';
import type { CodeProcess } from '../../src/code-tool.js';
import { StepPaused } from '../../src/paused-pass.js';
import { tellParts } from '../../src/step-progress.js';
import { stepDependencies } from '../../src/step-tool.js';
import { paused } from './paused-pass.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';

const PREFIX = 'architect-os step: ';
const saidBy = (lines: readonly string[]): string[] =>
  lines.map((line) => {
    assert.ok(line.startsWith(PREFIX) && line.endsWith('\n'), line);
    return line.slice(PREFIX.length, -1);
  });
const said = (world: SandboxWorld): string[] => saidBy(paused(world).ended!.progress);

Given('{string} takes {int} seconds', function (name: string, seconds: number) {
  paused(this).seconds.set(name, seconds);
});
Given('{string} fails', function (name: string) {
  paused(this).failing.add(name);
});
Given('each session writes the words {string} wherever its form lets it', function (words: string) {
  const { gives } = paused(this);
  gives.set('scout.map', { facts: [], open: [words] });
  gives.set('review.quality', verdict('accept', words));
  gives.set('fresh', {
    inputs: ['one', 'two'].map((title) => ({
      target: 'src/done.ts',
      input: { title: `${title} ${words}`, steps: [{ keyword: 'Given', text: `${title} ${words}` }] },
      expected: words,
    })),
    open: [words],
  });
  this.state['words'] = words;
});
const verdict = (answer: 'accept' | 'request_changes', words: string) => ({
  verdict: answer,
  findings: [],
  not_checked: [words],
  criteria: [],
  claims: [],
});
Given('the session {string} refuses the work', function (name: string) {
  paused(this).gives.set(name, verdict('request_changes', stored<string>(this, 'words')));
});
Given('the session {string} gives an answer of another form', function (name: string) {
  paused(this).gives.set(name, { another: 'form' });
});

Then('it says, in this order:', function (text: string) {
  assert.deepEqual(said(this), text.split('\n'));
});
Then('its last lines are:', function (text: string) {
  const expected = text.split('\n');
  assert.deepEqual(said(this).slice(-expected.length), expected);
});
Then('one line is {string}', function (line: string) {
  assert.deepEqual(
    said(this).filter((one) => one === line),
    [line],
  );
});
Then('no line holds {string}', function (words: string) {
  assert.deepEqual(
    said(this).filter((line) => line.includes(words)),
    [],
  );
});
Then('the last line was {string} when {string} began', function (line: string, name: string) {
  assert.equal(paused(this).heard.get(name), `${PREFIX}${line}\n`);
});

interface Told {
  lines: string[];
  thrown?: unknown;
  error?: Error;
}
const told = (world: SandboxWorld) => stored<Told>(world, 'toldPart');

When(
  'a part starts, starts again after 1 second, and ends "done" after 2.5 seconds',
  async function (this: SandboxWorld) {
    const lines: string[] = [];
    let clock = 70_000;
    const part = tellParts(
      (line) => void lines.push(line),
      () => clock,
    );
    const value = await part(
      'part',
      async (start) => {
        start();
        clock += 1000;
        start();
        clock += 1500;
        return 'its value';
      },
      () => 'done',
    );
    assert.equal(value, 'its value');
    this.state['toldPart'] = { lines } satisfies Told;
  },
);
When(/^a part (fails|pauses) (once|before) it started$/, async function (how: string, when: string) {
  const error = how === 'pauses' ? new StepPaused('STEP_TIME_SPENT') : new Error('a fault');
  const lines: string[] = [];
  const world: Told = { lines, error };
  const part = tellParts(
    (line) => void lines.push(line),
    () => 0,
  );
  await part(
    'part',
    async (start) => {
      if (when === 'once') start();
      throw error;
    },
    () => 'done',
  ).catch((thrown: unknown) => (world.thrown = thrown));
  this.state['toldPart'] = world;
});
Then('the part said {string} then {string}', function (first: string, second: string) {
  assert.deepEqual(saidBy(told(this).lines), [first, second]);
});
Then('the part said {string}', function (all: string) {
  assert.deepEqual(saidBy(told(this).lines), all === 'nothing' ? [] : all.split(', then '));
});
Then('its error is the one the part had', function () {
  assert.equal(told(this).thrown, told(this).error);
});

interface Streams {
  stderr: PassThrough;
  progress?: PassThrough;
}
Given(/^a process (without a stream of its own|with a stream for its progress)$/, function (which: string) {
  const stderr = new PassThrough();
  this.state['progressStreams'] = (
    which.startsWith('without') ? { stderr } : { stderr, progress: new PassThrough() }
  ) satisfies Streams;
});
When('its step says a line', function () {
  const proc = { argv: [], env: {}, cwd: () => '/elsewhere', stdout: new PassThrough() };
  const streams = stored<Streams>(this, 'progressStreams');
  stepDependencies({ ...proc, ...streams } as unknown as CodeProcess).progress('one line\n');
});
Then(/^the line is on its (standard error|progress stream) alone$/, function (where: string) {
  const { stderr, progress } = stored<Streams>(this, 'progressStreams');
  const read = (stream: PassThrough | undefined) => String(stream?.read() ?? '');
  const onProgress = where === 'progress stream';
  assert.deepEqual([read(stderr), read(progress)], onProgress ? ['', 'one line\n'] : ['one line\n', '']);
});
