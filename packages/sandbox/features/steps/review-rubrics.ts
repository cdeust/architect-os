import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseRubric,
  renderRubric,
  rubricDimension,
  rubricDimensions,
  rubricFile,
  type Rubric,
  type RubricDimension,
} from '../../src/review-rubric.js';
import { PKG, Then, When, stored } from './helpers.js';

const committed = (dimension: RubricDimension): string =>
  readFileSync(join(PKG, rubricFile(dimension)), 'utf8');

type Json = Record<string, any>;
const DEFECTS: Record<string, (rubric: Json) => unknown> = {
  'another dimension': (r) => (r['dimension'] = r['dimension'] === 'security' ? 'conformity' : 'security'),
  'a dimension that does not exist': (r) => (r['dimension'] = 'style'),
  'no question': (r) => (r['questions'] = []),
  'a question twice': (r) => r['questions'].push(r['questions'][0]),
  'twenty-one questions': (r) => (r['questions'] = Array.from({ length: 21 }, (_, i) => `Question ${i}?`)),
  'a question on two lines': (r) => (r['questions'][0] = 'One?\nTwo?'),
  'a question of 401 characters': (r) => (r['questions'][0] = 'q'.repeat(401)),
  'a question that starts with a blank': (r) => (r['questions'][0] = ' Why?'),
  'a question that ends with a blank': (r) => (r['questions'][0] = 'Why? '),
  'an empty title': (r) => (r['title'] = ''),
  'a title of 81 characters': (r) => (r['title'] = 't'.repeat(81)),
  'a purpose with a carriage return': (r) => (r['purpose'] = 'One.\rTwo.'),
  'no level': (r) => (r['levels'] = []),
  'a level that does not exist': (r) => r['levels'].push('nit'),
  'a level twice': (r) => r['levels'].push(r['levels'][0]),
  'an extra key': (r) => (r['severity'] = 'high'),
  'no out_of_scope': (r) => delete r['out_of_scope'],
  'twenty-one lines out of scope': (r) =>
    (r['out_of_scope'] = Array.from({ length: 21 }, (_, i) => `Line ${i}.`)),
};

When('I read the committed rubric of each dimension', function () {
  this.state['rubrics'] = new Map(rubricDimensions().map((d) => [d, committed(d)]));
});

Then('every rubric of a dimension is accepted, and the folder holds those three files only', function () {
  const rubrics = stored<Map<RubricDimension, string>>(this, 'rubrics');
  for (const [dimension, text] of rubrics) assert.equal(parseRubric(text, dimension).dimension, dimension);
  assert.deepEqual(readdirSync(join(PKG, 'rubrics')).sort(), [
    'conformity.json',
    'correctness.json',
    'security.json',
  ]);
});

Then('the rubric {string} admits the levels {string}', function (dimension: string, levels: string) {
  const text = stored<Map<RubricDimension, string>>(this, 'rubrics').get(dimension as RubricDimension)!;
  assert.deepEqual(parseRubric(text, dimension as RubricDimension).levels, levels.split(' '));
});

When('I break a copy of the committed rubric {string} with {}', function (dimension: string, defect: string) {
  if (defect === 'text that is not JSON') {
    this.state['broken'] = '{"dimension":';
    return;
  }
  const breakIt = DEFECTS[defect];
  assert.ok(breakIt, `no defect named "${defect}"`);
  const rubric = JSON.parse(committed(dimension as RubricDimension)) as Json;
  breakIt(rubric);
  this.state['broken'] = JSON.stringify(rubric);
});

Then('that copy of the rubric {string} is refused', function (dimension: string) {
  // The committed file parses: the refusal is the defect's, not the file's.
  assert.doesNotThrow(() =>
    parseRubric(committed(dimension as RubricDimension), dimension as RubricDimension),
  );
  assert.throws(() => parseRubric(stored<string>(this, 'broken'), dimension as RubricDimension));
});

const sample = (questions: string[], outOfScope: string[]): Rubric => ({
  dimension: 'security',
  title: 'Security',
  purpose: 'Find what crosses a boundary.',
  questions,
  levels: ['correctness', 'rule'],
  out_of_scope: outOfScope,
});

Then('a rubric on its boundaries is accepted', function () {
  const rubric = {
    ...sample(
      Array.from({ length: 20 }, (_, i) => `${i}`.padEnd(400, 'q')),
      [],
    ),
    title: 't'.repeat(80),
    purpose: 'p'.repeat(400),
  };
  assert.deepEqual(parseRubric(JSON.stringify(rubric), 'security'), rubric);
  // One character is a line: the first character of a line is also its last.
  const short = { ...sample(['?'], ['.']), title: 'T', purpose: 'P' };
  assert.deepEqual(parseRubric(JSON.stringify(short), 'security'), short);
});

Then('the block of a rubric with the question {string} is:', function (question: string, block: string) {
  assert.equal(renderRubric(sample([JSON.parse(`"${question}"`) as string], ['Style.'])), `${block}\n`);
});

Then('the block of a rubric with nothing out of scope ends with its levels', function () {
  assert.ok(
    renderRubric(sample(['Why?'], [])).endsWith(
      '- "Why?"\n\nThe host refuses a finding of another level than `correctness`, `rule`.\n',
    ),
  );
});

Then(
  'the review dimension {string} has the rubric file {string}',
  function (dimension: string, file: string) {
    const rubric = rubricDimension(
      dimension === 'absent' ? undefined : (dimension as RubricDimension | 'general'),
    );
    assert.equal(rubric === undefined ? 'none' : rubricFile(rubric), file);
  },
);

Then(
  'that copy of the rubric {string} is refused, saying {string}',
  function (dimension: string, cause: string) {
    assert.throws(
      () => parseRubric(stored<string>(this, 'broken'), dimension as RubricDimension),
      (error: unknown) => error instanceof Error && error.message.includes(cause),
    );
  },
);
