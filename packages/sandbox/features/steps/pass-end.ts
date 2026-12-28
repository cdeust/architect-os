// Steps of pass-end.feature: the proved decisions on the end of a pass, asked as the host asks them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  afterPass,
  answerOf,
  checkOutcome,
  exitOf,
  outcomeOf,
  passOutcome,
  type PassOutcome,
} from '../../src/pass-end.js';
import { ROOT, Then } from './helpers.js';

const TREE = '4add7b949f7e3d8aa6393ff26ab035a459efff66';
/** What the outline names in words; any other output is the one the row writes. */
const OUTPUTS: Readonly<Record<string, string>> = {
  nothing: '',
  'the tree it was given': `The change compiles.\n1 files differ, in the tree ${TREE}, which this pass commits.\n`,
  'another tree': `The change compiles.\n1 files differ, in the tree ${'e'.repeat(40)}, which this pass commits.\n`,
};

Then(
  /^the check '(.*)' that ended with "(\d+|none)", (not stopped|stopped at its limit), and printed "(.*)", says of the change "(\w+)"$/,
  function (command: string, code: string, stopped: string, output: string, answer: string) {
    const ended = {
      command: JSON.parse(command) as string[],
      exitCode: code === 'none' ? null : Number(code),
      stopped: stopped === 'stopped at its limit',
      output: OUTPUTS[output] ?? output,
    };
    assert.equal(checkOutcome(ended, TREE), answer);
  },
);

Then(
  /^a pass whose checks say "([\w ]*)", with (nothing|a reason) that refuses it, is "(\w+)" and Step ends with (\d+)$/,
  function (checks: string, reason: string, outcome: string, code: string) {
    const said = checks.split(' ').filter(Boolean) as PassOutcome[];
    const found = passOutcome(said, reason === 'a reason');
    assert.deepEqual([found, exitOf(found)], [outcome, Number(code)]);
  },
);

Then('the exit code {int} of Step names the outcome {string}', function (code: number, outcome: string) {
  assert.equal(outcomeOf(code), outcome);
});

Then('the exit code {int} of Step names no outcome', function (code: number) {
  assert.equal(outcomeOf(code), undefined);
});

Then(
  /^after a pass that is "(\w+)", (every session served|with a session not served), the job does "(\w+)"$/,
  function (outcome: string, served: string, turn: string) {
    const named = outcome === 'none' ? undefined : (outcome as PassOutcome);
    assert.equal(afterPass(named, served === 'with a session not served'), turn);
  },
);

const committed = () => readFileSync(join(ROOT, 'rattle/tables/pass_end.tsv'), 'utf8');
/** The committed table after one replacement, which has to find what it replaces. */
const edited = (from: string, to: string) => {
  assert.ok(committed().includes(from), from);
  return committed().replace(from, to);
};
const refusedPass = (table: string) => answerOf(table, 'outcome', { not_established: false, refused: true });

Then('the committed table answers {string} to the question of a refused pass', function (answer: string) {
  assert.equal(refusedPass(committed()), answer);
});

Then('a table that writes {string} there answers {string}', function (written: string, answer: string) {
  assert.equal(refusedPass(edited('outcome\t0\t1\trefused', `outcome\t0\t1\t${written}`)), answer);
});

const BROKEN: Readonly<Record<string, () => string>> = {
  'its facts in another order': () =>
    edited('outcome\tnot_established\trefused\tanswer', 'outcome\trefused\tnot_established\tanswer'),
  'the title of the decision gone': () => edited('outcome\tnot_established\trefused\tanswer\n', ''),
  'the line of these facts gone': () => edited('outcome\t0\t1\trefused\n', ''),
  'nothing in it': () => '',
};

Then(
  /^a table with (.*) refuses the question of a refused pass with "(.*)"$/,
  function (broken: string, message: string) {
    const table = BROKEN[broken]!();
    assert.throws(() => refusedPass(table), { message });
  },
);
