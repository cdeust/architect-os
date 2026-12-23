import assert from 'node:assert/strict';
import { observe, type Observation } from '../../src/domain/space.js';
import { kept, Then, When } from './support.js';

const DEVICE = 41n;

When(
  'a runtime space sample of {string} blocks of {string} bytes is observed',
  function (blocks: string, unit: string) {
    this.state['observation'] =
      observe({ device: DEVICE, inode: 3n, availableBlocks: BigInt(blocks), blockSize: BigInt(unit) }) ??
      'none';
  },
);

Then('the runtime space observation holds {string} available bytes on its device', function (bytes: string) {
  assert.deepEqual(kept<Observation>(this, 'observation'), { device: DEVICE, availableBytes: BigInt(bytes) });
});

Then('the runtime space observation is none', function () {
  assert.equal(kept(this, 'observation'), 'none');
});
