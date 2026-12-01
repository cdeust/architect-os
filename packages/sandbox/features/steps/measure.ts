import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cacheReadShare, measureSession, type SessionMeasure } from '../../src/measure.js';
import { PKG, Then, When, stored } from './helpers.js';

When('I measure the fixture {string}', function (file: string) {
  this.state['measure'] = measureSession(readFileSync(join(PKG, 'fixtures', file), 'utf8'));
});

Then('the measure is', function (expected: string) {
  // The fixture says nothing of structuredOutput unless it carries one: then it is undefined.
  assert.deepEqual(stored<SessionMeasure>(this, 'measure'), {
    structuredOutput: undefined,
    ...(JSON.parse(expected) as object),
  });
});

Then('the measure costs by model', function (expected: string) {
  assert.deepEqual(stored<SessionMeasure>(this, 'measure').costByModel, JSON.parse(expected));
});

Then('the measure is not completed, with no cost by model and no model', function () {
  const measure = stored<SessionMeasure>(this, 'measure');
  assert.equal(measure.completed, false);
  assert.deepEqual(measure.costByModel, {});
  assert.deepEqual(measure.models, []);
});

/** A share written as a number, a fraction `a/b` (computed here as the code computes it) or `null`. */
const share = (text: string): number | null => {
  if (text === 'null') return null;
  const [numerator, denominator] = text.split('/');
  return denominator === undefined ? Number(numerator) : Number(numerator) / Number(denominator);
};

Then('the measure tokens by model are', function (expected: string) {
  assert.deepEqual(stored<SessionMeasure>(this, 'measure').tokensByModel, JSON.parse(expected));
});

Then('the measure is completed', function () {
  assert.equal(stored<SessionMeasure>(this, 'measure').completed, true);
});

Then('the cache read share of the measure is {}', function (expected: string) {
  assert.equal(cacheReadShare(stored<SessionMeasure>(this, 'measure').tokensByModel), share(expected));
});

Then('the measure has no cache read share', function () {
  assert.equal(cacheReadShare(stored<SessionMeasure>(this, 'measure').tokensByModel), null);
});

Then('the cache read share of the tokens {} is {}', function (tokens: string, expected: string) {
  assert.equal(cacheReadShare(JSON.parse(tokens)), share(expected));
});
