import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { codeSpan, commandLine } from '@architect-os/contracts';
import {
  bodyFits,
  committedReport,
  inert,
  pullRequestBody,
  pullRequestTitle,
  type Delivered,
  type StepRecordView,
} from '../../src/domain/pull-request.js';
import type { Target } from '../../src/domain/target.js';
import { STEP_REPORT, stepRecord } from './record-fixture.js';
import { Given, Then, When, type DeliverWorld } from './support.js';

// The title and the body of the pull request (body.feature): pure, over the domain view of the record, so that a
// scenario can give values the schema of the record would refuse.

interface Scene {
  record: StepRecordView;
  /** What the delivery required, when the scenario says it; `REQUIRED` otherwise. */
  requires?: Target['requires'];
  appendOnly?: readonly string[];
  targetDigests?: Delivered['targetDigests'];
  stepFiles?: readonly string[];
  /** The files the pass changed outside its folder, when the scenario says it. */
  changedFiles?: readonly string[];
  hosted?: Delivered['hosted'];
  report?: string;
  body?: string;
  /** The line of the host a scenario put a value of the step in. */
  value?: string;
}

/** What the delivery of a scenario required unless it says otherwise: no check of the step, a gate and a workflow. */
const REQUIRED: Target['requires'] = {
  step: { outcome: 'passed', checks: 'none' },
  gate: { command: ['npm', 'run', 'gate'] },
  ci: { workflow: 'gate', jobs: ['gate-linux', 'gate-macos'], attempts: 6, polls: 90 },
  identity: 'operator',
};

const SAME_TARGET_DIGEST = '6'.repeat(64);
const DEFAULT_TARGET_DIGESTS: Delivered['targetDigests'] = {
  admittedSha256: SAME_TARGET_DIGEST,
  appliedSha256: SAME_TARGET_DIGEST,
};
const DEFAULT_STEP_FILES: readonly string[] = [
  'steps/step/brief.md',
  'steps/step/record.json',
  'steps/step/report.md',
  'steps/step/step.json',
];

const scene = (world: DeliverWorld): Scene => world.state['pullBody'] as Scene;

/**
 * Characters a cell of a table cannot show, by name: `{zw}` the zero-width space, `{lf}` a line break, `{rlo}` the
 * right-to-left override, `{wj}` the word joiner, `{bom}` the zero-width no-break space, `{vs}` and `{vs17}` the variation selectors U+FE0F and U+E0100, `{filler}`
 * the Hangul filler, `{braille}` the blank Braille pattern, `{fffd}` the replacement
 * character, `{acute}` the combining acute accent U+0301, which a cell would show on the character before it.
 */
const NAMED: readonly (readonly [string, string])[] = [
  ['{zw}', '\u200b'],
  ['{lf}', '\n'],
  ['{rlo}', '\u202e'],
  ['{wj}', '\u2060'],
  ['{bom}', '\ufeff'],
  ['{vs}', '\ufe0f'],
  ['{vs17}', '\u{e0100}'],
  ['{filler}', '\u3164'],
  ['{braille}', '\u2800'],
  ['{fffd}', '\ufffd'],
  ['{acute}', '\u0301'],
];
const shown = (text: string): string =>
  NAMED.reduce((out, [name, char]) => (name === '{lf}' ? out : out.replaceAll(char, name)), text);
const given = (text: string): string => NAMED.reduce((out, [name, char]) => out.replaceAll(name, char), text);

const HASH = '1'.repeat(40);

Given(
  'the record of a step that passed, with one check and one review that accepted its criterion',
  function () {
    this.state['pullBody'] = { record: stepRecord() } satisfies Scene;
  },
);

Given('the record of a refused step with no session, no file of the launcher and no step file', function () {
  this.state['pullBody'] = {
    record: {
      ...stepRecord(),
      outcome: 'refused',
      sessions: [],
      checks: [],
      launcher: {},
    },
    stepFiles: [],
  } satisfies Scene;
});

Given('the record of a step whose every value is {string}', function (value: string) {
  const hostile = given(value);
  this.state['pullBody'] = {
    record: {
      step: hostile,
      tree: { commit: hostile, tree: hostile, clean: false },
      admission_sha256: hostile,
      report_sha256: hostile,
      launcher: { [hostile]: hostile },
      sessions: [
        { role: hostile, name: hostile, model: hostile, effort: hostile, durationSeconds: 1, costUsd: 0.1 },
      ],
      checks: [{ name: hostile, passed: false, stopped: false, durationSeconds: 1 }],
      outcome: hostile,
    },
    appendOnly: [hostile],
    targetDigests: { admittedSha256: `${hostile}-1`, appliedSha256: `${hostile}-2` },
    stepFiles: [hostile],
  } satisfies Scene;
});

Given('the pass changed the files {string} outside its folder', function (files: string) {
  scene(this).changedFiles = files.split(', ').map(given);
});

Given('a hosted Build that refused the passes {string} delivers that step', function (passes: string) {
  const state = scene(this);
  state.hosted = { run: 45, attempt: 2, start: '2'.repeat(40) };
  const refused = passes === '' ? [] : passes.split(', ');
  state.changedFiles = [
    'src/a.ts',
    'steps/_review/record.json.ts',
    'docs/steps/example/record.json',
    ...refused.flatMap((name) =>
      ['brief.md', 'record.json', 'report.md'].map((file) => `steps/${name}/${file}`),
    ),
  ];
});

Given('the delivery of that step required {string}', function (requires: string) {
  scene(this).requires = JSON.parse(requires) as Target['requires'];
});

Given('the delivery of that step had append-only paths {string}', function (paths: string) {
  scene(this).appendOnly = paths === '' ? [] : paths.split(', ');
});

Given(
  'the target description changed after admission from {string} to {string}',
  function (admitted: string, applied: string) {
    scene(this).targetDigests = { admittedSha256: admitted, appliedSha256: applied };
  },
);

Given('the record has sessions:', function (table: { hashes(): Record<string, string>[] }) {
  scene(this).record = {
    ...scene(this).record,
    sessions: table.hashes().map((row) => ({
      role: row['role'] as string,
      ...(row['name'] ? { name: row['name'] } : {}),
      model: row['model'] as string,
      effort: row['effort'] as string,
      durationSeconds: Number(row['seconds']),
      costUsd: row['cost'] === 'null' ? null : Number(row['cost']),
    })),
  };
});

Given('the commit has files under the step folder {string}', function (files: string) {
  scene(this).stepFiles = files === '' ? [] : files.split(', ');
});

Then('the body of the pull request ends with:', function (expected: string) {
  const body = scene(this).body as string;
  assert.ok(body.endsWith(`\n${expected}\n`), body);
});

/** What the delivery of a scenario knows, for the step `step` of this repository unless the scenario says another. */
const deliveredOf = (state: Scene): Delivered => ({
  repository: 'cdeust/architect-os',
  hash: HASH,
  name: 'step',
  requires: state.requires ?? REQUIRED,
  appendOnly: state.appendOnly ?? [],
  targetDigests: state.targetDigests ?? DEFAULT_TARGET_DIGESTS,
  stepFiles: state.stepFiles ?? DEFAULT_STEP_FILES,
  ...(state.changedFiles === undefined ? {} : { changedFiles: state.changedFiles }),
  hosted: state.hosted,
});

When(
  'the body of its pull request is rendered for the step {string} of {string}',
  function (name: string, repository: string) {
    const state = scene(this);
    const delivered = { ...deliveredOf(state), repository, name: given(name) };
    state.body = pullRequestBody(state.report ?? STEP_REPORT, state.record, delivered);
  },
);

Given('the report of the step is as long as a body of {int} characters leaves', function (length: number) {
  const state = scene(this);
  const rendered = (report: string): string => pullRequestBody(report, state.record, deliveredOf(state));
  state.report = 'x'.repeat(length - rendered('').length);
});

Given(
  'the pass changed {int} file outside its folder, with {int} characters of names',
  function (files: number, length: number) {
    // Every name but the last is one character long.
    scene(this).changedFiles = Array.from({ length: files }, (_, index) =>
      'a'.repeat(index < files - 1 ? 1 : length - files + 1),
    );
  },
);

Given('the report of the step has {int} empty lines', function (count: number) {
  scene(this).report = '\n'.repeat(count - 1);
});

Given('the report of the step has {int} lines that say {string}', function (count: number, text: string) {
  scene(this).report = Array.from({ length: count }, (_, i) => `${text} ${i + 1}`).join('\n');
});

Given(
  'the step has {int} sessions, {int} files of the launcher, {int} files in its folder and {int} outside',
  function (sessions: number, launcher: number, inside: number, outside: number) {
    const state = scene(this);
    const names = (count: number, folder: string): string[] =>
      Array.from({ length: count }, (_, i) => `${folder}/${'a'.repeat(60)}-${i}`);
    state.record = {
      ...state.record,
      sessions: names(sessions, 'review').map((name) => ({
        role: 'review',
        name,
        model: 'm',
        effort: 'high',
        durationSeconds: 1,
        costUsd: 0.5,
      })),
      launcher: Object.fromEntries(names(launcher, 'prompts').map((name) => [name, '3'.repeat(64)])),
    };
    state.stepFiles = names(inside, 'steps/step');
    state.changedFiles = names(outside, 'src');
  },
);

Then('the body opens with the whole report, then its delivery part', function () {
  const { report } = scene(this);
  const body = scene(this).body as string;
  assert.ok(body.startsWith((report ?? STEP_REPORT) + '\n## Delivery\n\n'), body);
});

Then('the body of the pull request is {int} characters long', function (length: number) {
  assert.equal(scene(this).body?.length, length);
});

Then('the forge takes the body', function () {
  assert.equal(bodyFits(scene(this).body as string), true);
});

Then(
  'every line of the body before its cut is a line of the report, in order, and one more would not fit',
  function () {
    const body = scene(this).body as string;
    const lines = (scene(this).report as string).split('\n').map(spaced);
    const kept = body.slice(0, body.indexOf('\n\n**The report stops here**')).split('\n');
    assert.deepEqual(kept, lines.slice(0, kept.length));
    assert.ok(body.length <= 65_536, String(body.length));
    assert.ok(body.length + lines[kept.length]!.length + 1 > 65_536, String(body.length));
  },
);

Then('the body of the pull request holds the paragraph {string}', function (expected: string) {
  const body = scene(this).body as string;
  assert.ok(body.includes(`\n\n${expected}\n\n`), body);
});

Then('the body of the pull request holds {string}', function (expected: string) {
  const body = scene(this).body as string;
  assert.ok(body.includes(expected.replaceAll('\\n', '\n')), body);
});

Given('the report of the step quotes {string} in a block', function (quoted: string) {
  scene(this).report = STEP_REPORT + '\n    ' + given(quoted) + '\n';
});

Then(
  'the body opens with the report, its quoted line now {string}, then its delivery part',
  function (shown: string) {
    const body = scene(this).body as string;
    const report = STEP_REPORT + '\n    ' + given(shown) + '\n';
    assert.ok(body.startsWith(report + '\n## Delivery\n\n'), body);
  },
);

Given(
  'the report of the step holds the host line {string} and quotes {string} in a block',
  function (line: string, quoted: string) {
    scene(this).report = STEP_REPORT + '\n' + line + '\n\n    ' + quoted + '\n';
  },
);

Then(
  'the body opens with the report, its host line now {string} and its quoted line now {string}',
  function (line: string, shown: string) {
    const body = scene(this).body as string;
    const zw = (text: string) => text.replaceAll('{zw}', '\u200b');
    const report = STEP_REPORT + '\n' + zw(line) + '\n\n    ' + zw(shown) + '\n';
    assert.ok(body.startsWith(report + '\n## Delivery\n\n'), body);
  },
);

/** A line of the host for each place the layout writes a value of the step, as the layout of the report writes it. */
const VALUE_LINES: Readonly<Record<string, (value: string) => string>> = {
  'command argument': (value) =>
    '- `check`: runs ' + commandLine(['npm', 'test', '--', value]) + ', for at most 1 minute: passed.',
  path: (value) => 'The text of each criterion is in ' + codeSpan(value) + ', next to this page.',
};

for (const [point, line] of Object.entries(VALUE_LINES))
  Given(
    `the report of the step holds a line of the host with the ${point} {string}`,
    function (value: string) {
      scene(this).value = line(given(value));
      scene(this).report = STEP_REPORT + '\n' + line(given(value)) + '\n';
    },
  );

/** The words by which GitHub ends an issue (« Linking a pull request to an issue »), written apart from the code. */
const KEYWORDS = ['close', 'closes', 'closed', 'fix', 'fixes', 'fixed', 'resolve', 'resolves', 'resolved'];

/**
 * Whether a word reads as one of them once folded: compatibility form in lower case, then without its marks; or one of
 * the words that form holds, when a character of it decomposes to a space and an accent (`´`, U+00B4).
 */
const endsIssue = (word: string) => {
  const lower = word.normalize('NFKC').toLowerCase().normalize('NFKC');
  const bare = lower.normalize('NFKD').replace(/\p{M}/gu, '');
  return [lower, bare, ...bare.split(/[^\p{L}\p{N}_]+/u)].some((form) => KEYWORDS.includes(form));
};

/** A closing word as an ASCII `\b` bounds it, which a letter outside ASCII ends. */
const ASCII_WORD = /\b(?:close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)\b/gi;

/**
 * A text cut into runs, each a word or what stands between two: a character is of a word when its compatibility form
 * holds a letter, a mark, a digit or `_`, whatever its own category (`ⓕ` and `🄵` are symbols that read as letters).
 */
const runs = (text: string): { word: boolean; text: string }[] =>
  [...text].reduce<{ word: boolean; text: string }[]>((cut, character) => {
    const word = /[\p{L}\p{M}\p{N}_]/u.test(character.normalize('NFKC'));
    const last = cut.at(-1);
    if (last?.word === word) last.text += character;
    else cut.push({ word, text: character });
    return cut;
  }, []);

/** A word, a zero-width space after its first character whose compatibility form holds a letter or a digit. */
const afterLetter = (run: string) => {
  const characters = [...run];
  const at = characters.findIndex((character) => /[\p{L}\p{N}]/u.test(character.normalize('NFKC'))) + 1;
  return characters.slice(0, at).join('') + '\u200b' + characters.slice(at).join('');
};

/** A text, each closing word of it, in either reading, with a zero-width space after its first letter. */
const spaced = (text: string) =>
  runs(text.replace(ASCII_WORD, (word) => word[0] + '\u200b' + word.slice(1)))
    .map(({ word, text: run }) => (word && endsIssue(run) ? afterLetter(run) : run))
    .join('');

/** The closing words of a text in either reading: as an ASCII `\b` bounds them, and each word that folds to one. */
const closingWords = (text: string) => [
  ...(text.match(ASCII_WORD) ?? []),
  ...runs(text)
    .filter(({ word, text: run }) => word && endsIssue(run))
    .map(({ text: run }) => run),
];

Then(
  'the body holds the value as given, a zero-width space after the first letter of each word that ends an issue',
  function () {
    const { body, value } = scene(this);
    assert.ok((body as string).split('\n').includes(spaced(value!)), body as string);
  },
);

Then(
  'the title of the template {string} for the name {string} ends no issue',
  function (template: string, name: string) {
    assert.deepEqual(closingWords(pullRequestTitle(template, given(name))), []);
  },
);

Then('no word of the body ends an issue', function () {
  assert.deepEqual(closingWords(scene(this).body as string), []);
});

Then('the body of the pull request is:', function (expected: string) {
  assert.equal(scene(this).body, `${expected}\n`);
});

Then('the body of the pull request mentions no one, names no issue and closes none', function () {
  const body = scene(this).body as string;
  // Mentions and references: `@` or `#` before a word; a keyword followed by anything; an address but the two GitHub links.
  assert.doesNotMatch(body, /@[A-Za-z0-9]/);
  assert.doesNotMatch(body, /#[A-Za-z0-9]/);
  // The addresses of the record and brief are percent-encoded: a space or a `#` cannot follow a keyword in them.
  const text = body.replace(/\]\(https:\/\/\S+\)/g, ']');
  assert.doesNotMatch(text, /\b(close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)\b/i);
  assert.equal(body.match(/:\/\//g)?.length, 3);
  for (const line of body.split('\n')) assert.equal((line.match(/`/g)?.length ?? 0) % 2, 0, line);
});

Then('every row of the tables of the body has as many cells as its header', function () {
  let width: number | undefined;
  for (const line of (scene(this).body as string).split('\n')) {
    if (!line.startsWith('|')) {
      width = undefined;
      continue;
    }
    const cells = line.split(/(?<!\\)\|/).length;
    width ??= cells;
    assert.equal(cells, width, line);
  }
});

Then('the address of the record in the body is {string}', function (address: string) {
  const found = /at the SHA-256 that \[[^\]]+\]\((\S+)\) binds/.exec(scene(this).body as string)?.[1];
  assert.equal(found, address);
});

Then('the address of the brief in the body is {string}', function (address: string) {
  const found = /Brief of this step: \[[^\]]+\]\((\S+)\)\./.exec(scene(this).body as string)?.[1];
  assert.equal(found, address);
});

Then('{string} made inert is {string}', function (value: string, expected: string) {
  assert.equal(shown(inert(given(value))), expected);
});

Then(
  'the title of the template {string} for the name {string} is {string}',
  function (template: string, name: string, expected: string) {
    assert.equal(shown(pullRequestTitle(template, name)), expected);
  },
);

Then('the body of the pull request holds:', function (expected: string) {
  const body = scene(this).body as string;
  assert.ok(body.includes(`${expected}\n`), body);
});

Then('the body of the pull request does not hold {string}', function (unexpected: string) {
  const body = scene(this).body as string;
  assert.ok(!body.includes(unexpected), body);
});

Then('a body of {int} characters fits the forge: {word}', function (length: number, fits: string) {
  assert.equal(bodyFits('x'.repeat(length)), fits === 'yes');
});

/** The bytes a scenario names: a text as UTF-8, or `<absent>`, or `<invalid-utf8>`, two bytes that are not UTF-8. */
const bytesOf = (raw: string): Uint8Array | undefined =>
  raw === '<absent>'
    ? undefined
    : raw === '<invalid-utf8>'
      ? Buffer.from([0x23, 0xff])
      : Buffer.from(raw, 'utf8');

Then(
  'the committed report {string} at the digest {word} gives {string}',
  function (raw: string, digest: string, expected: string) {
    const bytes = bytesOf(given(raw));
    const digests: Readonly<Record<string, string | undefined>> = {
      absent: undefined,
      wrong: '0'.repeat(64),
      matching: bytes === undefined ? '0'.repeat(64) : createHash('sha256').update(bytes).digest('hex'),
    };
    assert.ok(digest in digests, digest);
    const read = committedReport(bytes, digests[digest]);
    assert.equal('report' in read ? read.report : read.reason, given(expected));
  },
);
