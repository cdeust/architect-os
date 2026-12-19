import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  bodyFits,
  inert,
  pullRequestBody,
  pullRequestTitle,
  stepCheckCommands,
  type Delivered,
  type StepRecordView,
} from '../../src/domain/pull-request.js';
import type { Target } from '../../src/domain/target.js';
import { stepRecord } from './record-fixture.js';
import { Given, Then, When, type DeliverWorld } from './support.js';

// The title and the body of the pull request (body.feature): pure, over the domain view of the record, so that a
// scenario can give values the schema of the record would refuse.

interface Scene {
  record: StepRecordView;
  /** What the delivery required, when the scenario says it; `REQUIRED` otherwise. */
  requires?: Target['requires'];
  appendOnly?: readonly string[];
  targetDigests?: Delivered['targetDigests'];
  checkCommands?: Delivered['checkCommands'];
  stepFiles?: readonly string[];
  body?: string;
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
  'steps/step/step.json',
];

const scene = (world: DeliverWorld): Scene => world.state['pullBody'] as Scene;

/**
 * Characters a cell of a table cannot show, by name: `{zw}` the zero-width space, `{lf}` a line break, `{rlo}` the
 * right-to-left override, `{wj}` the word joiner, `{bom}` the zero-width no-break space, `{vs}` and `{vs17}` the variation selectors U+FE0F and U+E0100, `{filler}`
 * the Hangul filler, `{braille}` the blank Braille pattern, `{fffd}` the replacement
 * character.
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

Given('the record of a step refused by one of its two reviews, with two checks', function () {
  const record = stepRecord();
  this.state['pullBody'] = {
    record: {
      ...record,
      outcome: 'refused',
      checks: [
        { name: 'types-deliver', passed: true, stopped: false, durationSeconds: 3 },
        { name: 'format', passed: false, stopped: true, durationSeconds: 12 },
      ],
      reviews: [
        {
          name: 'correctness',
          verdict: 'request_changes',
          findings: 2,
          criteria: [
            { id: 'AC-1', status: 'unmet' },
            { id: 'AC-2', status: 'not_established' },
          ],
        },
        { name: 'security', verdict: 'accept', findings: 0 },
      ],
    },
  } satisfies Scene;
});

Given('the record of a step with no review, no check, no input and no file of the launcher', function () {
  this.state['pullBody'] = {
    record: {
      ...stepRecord(),
      admission_sha256: undefined,
      sessions: [],
      reviews: [],
      checks: [],
      inputs: {},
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
      inputs: { [hostile]: hostile },
      admission_sha256: hostile,
      launcher: { [hostile]: hostile },
      sessions: [
        { role: hostile, name: hostile, model: hostile, effort: hostile, durationSeconds: 1, costUsd: 0.1 },
      ],
      checks: [{ name: hostile, passed: false, stopped: false, durationSeconds: 1 }],
      freshInputs: {
        runnerChanged: false,
        received: true,
        reasons: [hostile],
        inputs: [{ id: hostile, outcome: hostile, durationSeconds: 1 }],
      },
      reviews: [
        { name: hostile, verdict: hostile, findings: 1, criteria: [{ id: hostile, status: hostile }] },
      ],
      outcome: hostile,
    },
    appendOnly: [hostile],
    targetDigests: { admittedSha256: `${hostile}-1`, appliedSha256: `${hostile}-2` },
    checkCommands: { [hostile]: [hostile] },
    stepFiles: [hostile],
  } satisfies Scene;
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

Given('the commit has a verified step.json with check commands {string}', function (commands: string) {
  scene(this).checkCommands = JSON.parse(commands) as Record<string, readonly string[]>;
});

Given('the record has invented inputs {string}', function (raw: string) {
  scene(this).record = {
    ...scene(this).record,
    freshInputs: JSON.parse(raw) as StepRecordView['freshInputs'],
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
    state.body = pullRequestBody(state.record, {
      repository,
      hash: HASH,
      name: given(name),
      requires: state.requires ?? REQUIRED,
      appendOnly: state.appendOnly ?? [],
      targetDigests: state.targetDigests ?? DEFAULT_TARGET_DIGESTS,
      checkCommands: state.checkCommands,
      stepFiles: state.stepFiles ?? DEFAULT_STEP_FILES,
    });
  },
);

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
  assert.equal(body.match(/:\/\//g)?.length, 2);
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
  const found = /\]\((\S+)\) of this commit/.exec(scene(this).body as string)?.[1];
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

Given(
  'the record of a step whose build declared the departures {string}, judged by {string} as {string} and by {string} as {string}',
  function (ids: string, first: string, firstStatuses: string, second: string, secondStatuses: string) {
    this.state['pullBody'] = {
      record: withClaims(ids, [
        [first, firstStatuses],
        [second, secondStatuses],
      ]),
    } satisfies Scene;
  },
);

Given(
  'the record of a step whose build declared the departures {string}, judged by {string} as {string}',
  function (ids: string, review: string, statuses: string) {
    this.state['pullBody'] = { record: withClaims(ids, [[review, statuses]]) } satisfies Scene;
  },
);

Given('the record of a step whose declared departures the host refused', function () {
  this.state['pullBody'] = {
    record: { ...stepRecord(), claims: { valid: false, given: [] } },
  } satisfies Scene;
});

/** The record whose build declared `ids` (each line hashed 4…, 5…), and each review with its statuses, in order. */
function withClaims(ids: string, reviews: readonly (readonly [string, string])[]): StepRecordView {
  const declared = ids === '' ? [] : ids.split(', ');
  const base = stepRecord();
  return {
    ...base,
    claims: { valid: true, given: declared.map((id, i) => ({ id, sha256: String(4 + i).repeat(64) })) },
    reviews: reviews.map(([name, statuses], i) => ({
      ...(i === 0 ? base.reviews[0] : { verdict: 'accept', findings: 0 }),
      name,
      ...(statuses === ''
        ? {}
        : { claims: statuses.split(', ').map((status, j) => ({ id: declared[j] as string, status })) }),
    })) as StepRecordView['reviews'],
  };
}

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

Then(
  'extracting check commands from {string} with {word} digest gives {string}',
  function (raw: string, digestMode: string, expected: string) {
    let bytes: Uint8Array | undefined;
    if (raw === '<absent>') {
      bytes = undefined;
    } else if (raw === '<invalid-utf8>') {
      bytes = Buffer.concat([
        Buffer.from('{"checks":[{"name":"a","command":["'),
        Buffer.from([0xff]),
        Buffer.from('"]}]}'),
      ]);
    } else {
      bytes = Buffer.from(raw, 'utf8');
    }
    let digest: string | undefined;
    if (digestMode === 'absent') {
      digest = undefined;
    } else if (digestMode === 'wrong') {
      digest = '0'.repeat(64);
    } else if (digestMode === 'matching') {
      digest = bytes === undefined ? '0'.repeat(64) : createHash('sha256').update(bytes).digest('hex');
    } else {
      throw new Error(`unknown digest mode: ${digestMode}`);
    }
    const actual = stepCheckCommands(bytes, digest);
    if (expected === 'undefined') {
      assert.equal(actual, undefined);
    } else {
      assert.deepEqual(actual, JSON.parse(expected));
    }
  },
);
