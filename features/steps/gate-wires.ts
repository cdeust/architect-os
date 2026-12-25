import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { misgiven, type Workflows } from '../support/workflow-wires.js';
import { ROOT, Then } from './helpers.js';

// Steps of features/repository/gate-wires.feature: the committed workflows of the gate, and copies with one fault.

const FOLDER = '.github/workflows/';
const committed = (path: string) => readFileSync(join(ROOT, path), 'utf8');

/** What is wrong in the jobs of `name`, where each workflow it calls is read after `change`. */
function wrongIn(name: string, change: (text: string) => string): string[] {
  const read = (path: string) => parse(change(committed(path))) as ReturnType<Workflows>;
  try {
    return misgiven(read, committed, FOLDER + name);
  } catch (error) {
    if (error instanceof assert.AssertionError) return [error.message];
    throw error;
  }
}

Then('every value of the jobs of {string} is one that its reader takes', function (name: string) {
  assert.deepEqual(
    wrongIn(name, (text) => text),
    [],
  );
});

Then(
  'with {string} given {string} in {string}, the place {string} is refused: it is given {string}',
  function (variable: string, other: string, name: string, place: string, shape: string) {
    const line = new RegExp(`^( +${variable}: )\\$\\{\\{.*$`, 'gm');
    const wrong = wrongIn(name, (text) =>
      text.replace(line, (_, start: string) => `${start}\${{ ${other} }}`),
    );
    assert.ok(wrong.includes(`${place}: ${variable} is given ${shape}`), wrong.join('\n'));
  },
);

Then(
  'a copy of {string} where {string} becomes {string} is refused with {string}',
  function (name: string, written: string, other: string, reason: string) {
    assert.ok(committed(FOLDER + name).includes(written), 'the text is not there');
    const wrong = wrongIn(name, (text) => text.replace(written, () => other));
    assert.ok(wrong.includes(reason), wrong.join('\n'));
  },
);
