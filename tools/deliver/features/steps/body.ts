import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { codeSpan, commandLine } from '@architect-os/contracts';
import {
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
  length?: number;
  report?: string;
  body?: string;
  /** The line of the host a scenario put a value of the step in. */
  value?: string;
}

/** What the delivery of a scenario required unless it says otherwise: no check of the step, a gate and a workflow. */
const REQUIRED: Target['requires'] = {
  step: { outcome: 'passed', checks: 'none' },
  gate: { command: ['npm', 'run', 'gate'] },
  ci: { workflow: 'gate', jobs: ['gate-linux', 'gate-macos'] },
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
  const refused = passes === '' ? [] : passes.split(', ');
  state.hosted = { run: 45, attempt: 2, step: refused[0] ?? 'step', start: '2'.repeat(40) };
  state.changedFiles = [
    'docs/steps/other/record.json',
    'src/a.ts',
    'steps/_review/record.json.ts',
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

When(
  'the body of its pull request is rendered for the step {string} of {string}',
  function (name: string, repository: string) {
    const state = scene(this);
    const delivered: Delivered = {
      repository,
      hash: HASH,
      name: given(name),
      requires: state.requires ?? REQUIRED,
      appendOnly: state.appendOnly ?? [],
      targetDigests: state.targetDigests ?? DEFAULT_TARGET_DIGESTS,
      stepFiles: state.stepFiles ?? DEFAULT_STEP_FILES,
      ...(state.changedFiles === undefined ? {} : { changedFiles: state.changedFiles }),
      hosted: state.hosted,
    };
    const { record, length } = state;
    const rest = pullRequestBody('', record, delivered).length;
    const report = length === undefined ? (state.report ?? STEP_REPORT) : 'x'.repeat(length - rest);
    state.body = pullRequestBody(report, record, delivered);
  },
);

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

Then('the body of the pull request holds {string}', function (expected: string) {
  const body = scene(this).body as string;
  assert.ok(body.includes(expected), body);
});

Then('the body of the pull request does not hold {string}', function (unexpected: string) {
  const body = scene(this).body as string;
  assert.ok(!body.includes(unexpected), body);
});

/** The whole description of the step at that length: the report takes what the rest leaves. */
Given('the whole description of the step is {int} characters long', function (length: number) {
  scene(this).length = length;
});

Given(
  'the target of that step lists {int} checks, {int} required jobs, {int} append-only paths and a gate command of {int} words',
  function (checks: number, jobs: number, paths: number, words: number) {
    const names = (prefix: string, count: number): string[] =>
      Array.from({ length: count }, (_, index) => `${prefix}-${index}`);
    const state = scene(this);
    state.requires = {
      ...REQUIRED,
      step: { ...REQUIRED.step, checks: names('check', checks) },
      gate: { command: names('word', words) },
      ci: { workflow: 'gate-push', jobs: names('job', jobs) },
    };
    state.appendOnly = names('path', paths);
  },
);

Then('the body has fewer than {int} characters', function (length: number) {
  assert.ok((scene(this).body as string).length < length);
});

Then(
  'the body counts {int} checks, {int} jobs and {int} append-only paths, and names the target description for the gate',
  function (checks: number, jobs: number, paths: number) {
    const body = scene(this).body as string;
    const where = `in the target description at the SHA-256 \`${DEFAULT_TARGET_DIGESTS.appliedSha256}\``;
    for (const line of [
      `| Checks of the step, passed | ${checks}, ${where} |`,
      `| Gate of the host, green for this commit | the command ${where} |`,
      `| Continuous integration, green for this commit before the work branch was pushed | workflow \`gate-push\`, jobs ${jobs}, ${where} |`,
      `| Append-only paths | ${paths}, ${where} |`,
    ])
      assert.ok(body.includes(`\n${line}\n`), line);
  },
);

Then('the body is the whole description of {int} characters', function (length: number) {
  const body = scene(this).body as string;
  assert.equal(body.length, length);
  assert.ok(body.startsWith('xx') && body.includes('\n## Delivery\n'));
});

/** The way back to the approvals of a hosted Build, as a person reads it. */
function acceptedPages(step: string): string {
  const start = '2'.repeat(40);
  const page = (file: string): string =>
    `[\`steps/_review/${step}/${file}\`](https://github.com/cdeust/architect-os/blob/${start}/steps/_review/${step}/${file})`;
  return `What a person accepted before the Build: ${page('intent.md')}, then ${page('spec.md')}, then ${page('plan.md')}, each in a pull request of its own. [The commits of that folder](https://github.com/cdeust/architect-os/commits/${start}/steps/_review/${step}) are their merges, and each pull request holds who approved it and at which commit.`;
}

Then('that body leads back to the pages a person accepted for the step {string}', function (step: string) {
  const body = scene(this).body as string;
  assert.ok(body.includes(`/brief.md).\n\n${acceptedPages(step)}\n\n### `), body);
});

Then(
  'the body says where the commit holds each part, and of the refused passes {string}',
  function (passes: string) {
    const body = scene(this).body as string;
    const blob = `https://github.com/cdeust/architect-os/blob/${HASH}/steps/step/`;
    const file = (name: string): string => `[\`steps/step/${name}\`](${blob}${name})`;
    const [parts, required] = body.split('\n\n### What the delivery required\n');
    assert.equal(
      parts,
      [
        '## Delivery',
        '',
        `Architect OS requested a draft for the owner's decision after [hosted Build and Step review](https://github.com/cdeust/architect-os/actions/runs/45/attempts/2) for \`step\` at \`${HASH}\`. Outcome of the step: \`passed\`.`,
        '',
        'The whole description is longer than GitHub takes. This commit holds each part of it:',
        '',
        `- the report of the step: ${file('report.md')}`,
        `- its sessions and their costs, the digests of the launcher and the tree the step saw: ${file('record.json')}, which binds the SHA-256 of the report`,
        `- what was asked: ${file('brief.md')}`,
        `- ${acceptedPages((scene(this).hosted as { step: string }).step)}`,
        '- the files changed: the "Files changed" page of this pull request',
        ...(passes === ''
          ? []
          : [
              `- ${passes} the checks or the reviews refused before this one: the other folders this change adds under \`steps/\`, each with its report and its record`,
            ]),
      ].join('\n'),
    );
    assert.match(
      required ?? '',
      /Outcome of the step \|[^]*### What this does not establish\n[^]*owner approval\.\n$/,
    );
  },
);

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
