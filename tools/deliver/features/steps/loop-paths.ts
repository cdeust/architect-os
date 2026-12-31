import assert from 'node:assert/strict';
import type { DataTable } from '@cucumber/cucumber';
import { loopPathOf, loopPaths } from '../../src/domain/loop-paths.js';
import { Then } from './support.js';

Then('the loop owns, in a target, exactly:', function (table: DataTable) {
  assert.deepEqual(loopPaths(), table.raw().flat());
});

Then('the path {string} is held by the entry {string} of the loop', function (path: string, entry: string) {
  assert.equal(loopPathOf(path), entry);
});

Then("the path {string} is the project's", function (path: string) {
  assert.equal(loopPathOf(path), undefined);
});
