import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { quoted } from '../../src/quoted.js';
import { Given, Then, type SandboxWorld } from './helpers.js';
import {
  answerSessions,
  freshInput,
  playedStep,
  sessionsOf,
  stepSummary,
  worktreeSource,
} from './step-tool.js';

type Json = Record<string, any>;

const lineOf = (n: number) => `const value${n} = ${n};`;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const fact = (file: string, line: number) => ({ file, line, quote: lineOf(line), note: `value ${line}` });
const facts = (file: string, from: number, to: number) => range(from, to).map((n) => fact(file, n));
const randoms = (count: number) => Array.from({ length: count }, () => randomUUID());

/** A file of the state or of the streams of the step. */
const kept = (world: SandboxWorld, file: string) =>
  readFileSync(join(playedStep(world).retained, file), 'utf8');
const keptJson = (world: SandboxWorld, file: string) => JSON.parse(kept(world, file)) as Json;
const recordOf = (world: SandboxWorld) =>
  JSON.parse(playedStep(world).published.get('demo')!['record.json']!) as Json;
const recorded = (world: SandboxWorld, role: string) =>
  (recordOf(world)['sessions'] as Json[]).filter((session) => session['role'] === role);

Given(
  'the worktree of the step holds the file {string} of {int} lines',
  function (file: string, count: number) {
    worktreeSource(this).set(file, `${range(1, count).map(lineOf).join('\n')}\n`);
  },
);

Given(
  'the scout gives {int} facts of {string}, a page at a time, in {int} second(s) a session',
  function (count: number, file: string, seconds: number) {
    answerSessions(this, 'scout.json', (n) => ({
      output: { facts: facts(file, (n - 1) * 40 + 1, Math.min(n * 40, count)), open: [] },
      seconds,
    }));
  },
);

Given(
  'each session of the scout answers with the lines {int} to {int} of {string}',
  function (from: number, to: number, file: string) {
    answerSessions(this, 'scout.json', () => ({ output: { facts: facts(file, from, to), open: [] } }));
  },
);

Given(
  'each session of the scout answers with {int} random quotations of {string}',
  function (count: number, file: string) {
    answerSessions(this, 'scout.json', () => ({
      output: { facts: randoms(count).map((quote) => ({ file, line: 1, quote, note: '' })), open: [] },
    }));
  },
);

Given(
  'each session of the scout answers with no fact and {int} random sentences in open',
  function (count: number) {
    answerSessions(this, 'scout.json', () => ({ output: { facts: [], open: randoms(count) } }));
  },
);

Given(
  'the scout session {int} answers with the lines {int} to {int} of {string}',
  function (n: number, from: number, to: number, file: string) {
    answerSessions(this, 'scout.json', () => ({ output: { facts: facts(file, from, to), open: [] } }), n);
  },
);

Given(
  'the scout session {int} answers with the lines {int} to {int} of {string} and {int} random sentences in open',
  function (n: number, from: number, to: number, file: string, open: number) {
    const output = { facts: facts(file, from, to), open: randoms(open) };
    answerSessions(this, 'scout.json', () => ({ output }), n);
  },
);

Then(
  'the scout played {int} session(s), each with the time that was left of {int} seconds',
  function (count: number, limit: number) {
    const calls = sessionsOf(this, 'scout.json');
    assert.equal(calls.length, count);
    // The sessions of a scenario all last the same time on the clock of the step.
    const lasted = calls.length > 1 ? limit - calls[1]!.limitSeconds : 0;
    assert.deepEqual(
      calls.map(({ limitSeconds }) => limitSeconds),
      range(0, count - 1).map((n) => limit - n * lasted),
    );
    assert.ok(calls.every(({ limitSeconds }) => limitSeconds > 0));
  },
);

Then(
  'the first session of the scout got its question alone, and each later one the places of the facts before it',
  function () {
    const [first, ...later] = sessionsOf(this, 'scout.json');
    assert.doesNotMatch(first!.brief, /Facts already given/);
    for (const [index, { brief }] of later.entries()) {
      assert.ok(brief.startsWith(first!.brief.trimEnd()));
      assert.match(brief, /\n## Facts already given\n/);
      const places = quoted({ file: 'src/long.ts', lines: range(1, (index + 1) * 40) });
      assert.deepEqual(
        brief.split('\n').filter((line) => line.startsWith('{')),
        [places],
      );
    }
  },
);

Then(
  'the step file {string} holds {int} verified facts in the order of the lines',
  function (file: string, count: number) {
    assert.deepEqual(keptJson(this, file)['verified'], facts('src/long.ts', 1, count));
  },
);

Then('the facts of the scout {string} are incomplete: {string}', function (name: string, why: string) {
  assert.equal(keptJson(this, `scout.${name}.facts.json`)['incomplete'], why);
  assert.equal(stepSummary(this)['scouts'][name].incomplete, why);
});

const missing = /^Facts may be missing: .*$/m;

Then('the build brief holds the {int} facts, and no word of a missing one', function (count: number) {
  const brief = kept(this, 'build.brief.md');
  assert.deepEqual(
    brief.split('\n').filter((line) => line.startsWith('- src/long.ts:')),
    facts('src/long.ts', 1, count).map(
      ({ file, line, quote, note }) => `- ${file}:${line} ${quoted(quote)} (${quoted(note)})`,
    ),
  );
  assert.doesNotMatch(brief, missing);
});

Then('the build brief says that facts may be missing from the scouts {string}', function (names: string) {
  assert.equal(
    missing.exec(kept(this, 'build.brief.md'))?.[0],
    `Facts may be missing: the host stopped these scouts before the end of their answer: ${names}.`,
  );
});

Then(
  'the step summary says of the scout {string} {int} verified facts, complete, and the cost of its {int} sessions',
  function (name: string, verified: number, sessions: number) {
    const costUsd = sessions * 0.5;
    assert.deepEqual(stepSummary(this)['scouts'][name], {
      model: 'claude-haiku-5-5',
      completed: true,
      exitCode: 0,
      verified,
      rejected: 0,
      open: 0,
      costUsd,
      costByModel: { 'claude-opus-5-5': costUsd },
    });
  },
);

Then(
  'the step summary says that the scout {string} did not complete and ended with the exit code {int}',
  function (name: string, code: number) {
    const { completed, exitCode } = stepSummary(this)['scouts'][name] as Json;
    assert.deepEqual({ completed, exitCode }, { completed: false, exitCode: code });
  },
);

Then('the published record has {int} scout sessions named {string}', function (count: number, name: string) {
  assert.deepEqual(
    recorded(this, 'scout').map((session) => session['name']),
    Array.from({ length: count }, () => name),
  );
});

Then('the step file {string} holds the measures of {int} sessions', function (file: string, count: number) {
  const { pages } = keptJson(this, file) as { pages: Json[] };
  assert.deepEqual(
    pages.map(({ turns, exitCode, costUsd }) => [turns, exitCode, costUsd]),
    Array.from({ length: count }, () => [3, 0, 0.5]),
  );
});

Then(
  'the raw streams of the scout {string} are the {int} of its sessions',
  function (name: string, count: number) {
    const folder = join(playedStep(this).retained, '..', 'raw-streams');
    const stream = (n: number) => join(folder, `scout.${name}${n === 1 ? '' : `.${n}`}.stream.jsonl`);
    for (const n of range(1, count)) assert.match(readFileSync(stream(n), 'utf8'), /"structured_output"/);
    assert.equal(existsSync(stream(count + 1)), false);
  },
);

const inputsOf = (target: string, from: number, count: number) =>
  range(from, from + count - 1).map((n) => {
    const one = freshInput(target, `I run the step with the arguments "${n}"`);
    return { ...one, input: { ...one.input, title: `the input ${n}` } };
  });

Given(
  'each fresh session invents all the inputs the host asks it for on {string}',
  function (target: string) {
    answerSessions(this, 'fresh.json', (n) => {
      const { brief } = sessionsOf(this, 'fresh.json')[n - 1]!;
      return { output: { inputs: inputsOf(target, (n - 1) * 16 + 1, askedIn(brief)), open: [] } };
    });
  },
);

Given('the fresh sessions invent {string} inputs on {string}', function (counts: string, target: string) {
  answerSessions(this, 'fresh.json', (n) => {
    const count = Number(counts.split(' ')[n - 1]);
    return { output: { inputs: inputsOf(target, (n - 1) * 16 + 1, count), open: [] } };
  });
});

Given(
  'the fresh sessions invent {string} inputs on {string}, and the session {int} is cut',
  function (counts: string, target: string, last: number) {
    answerSessions(this, 'fresh.json', (n) => ({
      output: { inputs: inputsOf(target, (n - 1) * 16 + 1, Number(counts.split(' ')[n - 1])), open: [] },
      cut: n === last,
    }));
  },
);

Given(
  'each fresh session invents the same {int} inputs on {string}',
  function (count: number, target: string) {
    answerSessions(this, 'fresh.json', () => ({ output: { inputs: inputsOf(target, 1, count), open: [] } }));
  },
);

const askedIn = (brief: string): number => Number(/^Invent at most (\d+) inputs\./m.exec(brief)![1]);

Then(
  'the fresh sessions were asked for {string} inputs, each later one after the inputs of those before it',
  function (asked: string) {
    const briefs = sessionsOf(this, 'fresh.json').map(({ brief }) => brief);
    assert.equal(briefs.map(askedIn).join(' '), asked);
    for (const [index, brief] of briefs.entries()) {
      assert.deepEqual(
        brief.split('\n').filter((line) => line.startsWith('{')),
        inputsOf('src/a.ts', 1, index * 16).map(({ target, input }) =>
          quoted({ target, title: input.title }),
        ),
      );
      assert.equal(brief.includes('Earlier sessions already invented'), index > 0);
    }
  },
);

Then(
  'the host played {int} fresh inputs, named {string} to {string}',
  function (count: number, first: string, last: string) {
    const { inputs, received } = recordOf(this)['freshInputs'] as { inputs: Json[]; received: boolean };
    assert.equal(received, true);
    assert.deepEqual(
      inputs.map(({ id, outcome }) => [id, outcome]),
      range(1, count).map((n) => [`fresh-${n}`, 'passed']),
    );
    assert.deepEqual([inputs[0]!['id'], inputs.at(-1)!['id']], [first, last]);
    assert.equal(keptJson(this, 'fresh.inputs.json')['inputs'].length, count);
  },
);

Then('the host played no fresh input', function () {
  const { inputs, reasons } = recordOf(this)['freshInputs'] as Json;
  assert.deepEqual({ inputs, reasons }, { inputs: [], reasons: ['FRESH_OUTPUT_REFUSED'] });
  assert.equal(
    keptJson(this, 'fresh.inputs.json')['invalid'],
    'inputs: Too big: expected array to have <=16 items',
  );
});

Then('the inputs of the fresh sessions are refused: {string}', function (why: string) {
  assert.equal(keptJson(this, 'fresh.inputs.json')['invalid'], why);
  assert.deepEqual(recordOf(this)['freshInputs']['inputs'], []);
});

Then(
  /^the step summary says that the fresh sessions (completed|did not complete), the last with the exit code (\d+)$/,
  function (ended: string, code: string) {
    const { completed, exitCode } = stepSummary(this)['freshInputs'] as Json;
    assert.deepEqual({ completed, exitCode }, { completed: ended === 'completed', exitCode: Number(code) });
  },
);

Then('the published record has {int} fresh sessions', function (count: number) {
  assert.equal(recorded(this, 'fresh').length, count);
});

Then('the step file {string} is the brief of the first fresh session', function (file: string) {
  assert.equal(kept(this, file), sessionsOf(this, 'fresh.json')[0]!.brief);
});
