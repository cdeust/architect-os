import assert from 'node:assert/strict';
import { Then } from '@cucumber/cucumber';
import { LONGEST_TIMER_MS, LONGEST_TIMER_SECONDS, UNTIL_ANSWERED } from '@architect-os/contracts';

Then(
  'the longest timer is {int} milliseconds and {int} whole seconds',
  function (milliseconds: number, seconds: number) {
    assert.equal(LONGEST_TIMER_MS, milliseconds);
    assert.equal(LONGEST_TIMER_SECONDS, seconds);
  },
);

Then('a request that waits for its answer names {int} milliseconds', function (milliseconds: number) {
  assert.deepEqual(UNTIL_ANSWERED, { timeout: milliseconds });
});

/** The warning Node emits when it replaces a delay it cannot hold, none when it keeps the delay. */
async function warningOf(seconds: number): Promise<string | undefined> {
  let name: string | undefined;
  const heard = (warning: Error): void => {
    name = warning.name;
  };
  process.on('warning', heard);
  const timer = setTimeout(() => {}, seconds * 1000);
  clearTimeout(timer);
  await new Promise((settled) => setImmediate(settled));
  process.off('warning', heard);
  return name;
}

Then(
  'Node arms {int} seconds as they are, and {int} seconds as 1 millisecond',
  async function (kept: number, replaced: number) {
    assert.equal(await warningOf(kept), undefined);
    assert.equal(await warningOf(replaced), 'TimeoutOverflowWarning');
  },
);
