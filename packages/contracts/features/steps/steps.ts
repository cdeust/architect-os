import assert from 'node:assert/strict';
import { Then } from '@cucumber/cucumber';
import { passStepName, StepNameSchema } from '../../src/steps.js';

Then(
  'the pass {int} of the Step {string} is named {string}',
  function (pass: number, base: string, name: string) {
    assert.equal(passStepName(base, pass), name);
    assert.ok(StepNameSchema.safeParse(name).success);
  },
);

Then('no later pass of the Step {string} has a name', function (base: string) {
  assert.throws(() => passStepName(base, 2));
});
