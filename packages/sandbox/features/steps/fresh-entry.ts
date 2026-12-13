import assert from 'node:assert/strict';
import { freshToken, runEntry, type EntryRun } from '../fresh-entry.js';
import { Then, When, stored } from './helpers.js';

const CODE = new URL('../../src/code.ts', import.meta.url);
const REFUSED: EntryRun = {
  code: 2,
  err: 'architect-os code: STEP_ADMISSION_REQUIRED. Start the approved Step instead.\n',
};

When('the code entry runs twice in this process through the scenario runner', async function () {
  const before = { argv: process.argv, code: process.exitCode, write: process.stderr.write };
  this.state['entry runs'] = [await runEntry(CODE, ['a']), await runEntry(CODE, ['b'])];
  this.state['entry after'] = { argv: process.argv, code: process.exitCode, write: process.stderr.write };
  this.state['entry before'] = before;
});

When(
  'the code entry runs twice in this process through a runner whose token never changes',
  async function () {
    // The broken copy: one token for both runs, as a plain `await import(entry)` has. It is taken new for this
    // scenario, so that the first run of each run of the scenario still loads an instance of its own.
    const token = `cached-${freshToken()}`;
    this.state['entry runs'] = [await runEntry(CODE, [], () => token), await runEntry(CODE, [], () => token)];
  },
);

Then('both runs set the exit code 2 and wrote the Step diagnostic', function () {
  assert.deepEqual(stored<EntryRun[]>(this, 'entry runs'), [REFUSED, REFUSED]);
});

Then(
  'the arguments, the exit code and the stderr of this process are as they were before the runs',
  function () {
    assert.deepEqual(stored(this, 'entry after'), stored(this, 'entry before'));
  },
);

Then('the first run set the exit code 2 and the second run set no exit code and wrote nothing', function () {
  assert.deepEqual(stored<EntryRun[]>(this, 'entry runs'), [REFUSED, { code: undefined, err: '' }]);
});
