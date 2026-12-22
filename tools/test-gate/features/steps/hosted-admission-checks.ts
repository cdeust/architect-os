import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { HOSTED_COSTS } from '../../src/infrastructure/hosted-lots.js';
import type { GateRepository } from './repository.js';

// The checks of the admission of the commands of a lane (hosted.feature), one named check per property.

const MANIFEST = 'reports/mutation-inventory.json';
const SELECTED = 'reports/replay-shards/1/replay.json';
const OTHER = 'reports/replay-shards/2/replay.json';
const USAGE =
  'porte de test hébergée : usage : hosted-gate lanes | inventory|verify|replay <lot> | collect <plan annoncé>\n';
/** Every malformed command line of the hosted gate: each is refused by its usage. */
const MALFORMED = [
  [],
  ['verify'],
  ['replay', '0'],
  ['inventory', '01'],
  ['inventory', '-1'],
  ['inventory', ' 1'],
  ['inventory', '3junk'],
  ['inventory', '1.0'],
  ['inventory', '1e1'],
  ['inventory', '1000'],
  ['inventory', '1', 'extra'],
  ['collect'],
  ['collect', '[1]', 'extra'],
  ['lanes', '1'],
  ['refused'],
  ['refused', '1'],
  ['unknown', '1'],
];

type Invoke = (...args: string[]) => Promise<{ status: number; output: string }>;

/** The receipt and the journal of timings an earlier replay of `lane` left. */
export const timingsOf = (lane: number) => [
  `reports/replay-shards/${lane}/timings.json`,
  `reports/replay-shards/${lane}/timings.ndjson`,
];

/** The receipts and timings of an earlier replay of lanes 1 and 2. */
export function earlierReceipts(repo: GateRepository): void {
  repo.write(SELECTED, 'receipt for lane 1');
  repo.write(OTHER, 'receipt for lane 2');
  for (const path of [...timingsOf(1), ...timingsOf(2)]) repo.write(path, 'earlier timings');
}

/** Each malformed command line is refused by its usage, and a lane outside the plan by its number. */
export async function assertMalformedRefused(repo: GateRepository, invoke: Invoke): Promise<void> {
  for (const args of MALFORMED) {
    const bad = await invoke(...args);
    assert.equal(bad.status, 1, JSON.stringify(args));
    assert.equal(bad.output, USAGE, JSON.stringify(args));
  }
  assert.equal(repo.read(SELECTED), 'receipt for lane 1');
  // The highest number a matrix can hold is still read as a lane, and refused for the plan.
  for (const outside of ['2', '256', '999']) {
    const unplanned = await invoke('inventory', outside);
    assert.equal(unplanned.status, 1, unplanned.output);
    assert.equal(
      unplanned.output,
      'porte de test hébergée : lot ' + outside + ' hors du plan re-dérivé (1 lot(s))\n',
    );
  }
}

/** A verification without its manifest is refused, an inventory of bytes not UTF-8 leaves none, a valid one does. */
export async function assertInventoryAdmitted(repo: GateRepository, invoke: Invoke): Promise<void> {
  // The verification of a lane derives no plan: it reads the manifest the inventory of its job wrote, or refuses.
  const unproduced = await invoke('verify', '1');
  assert.equal(unproduced.status, 1, unproduced.output);
  assert.equal(unproduced.output, 'porte de test hébergée : reports/mutation-inventory.json absent\n');
  const cost = repo.read(HOSTED_COSTS);
  writeFileSync(
    repo.path(HOSTED_COSTS),
    Buffer.concat([
      Buffer.from('{"fallback":1,"files":{},"reference":"'),
      Buffer.from([255]),
      Buffer.from('"}'),
    ]),
  );
  const invalidEncoding = await invoke('inventory', '1');
  assert.equal(invalidEncoding.status, 1, invalidEncoding.output);
  assert.match(invalidEncoding.output, /utf-8/i);
  assert.equal(repo.exists(MANIFEST), false);
  repo.write(HOSTED_COSTS, cost);
  const valid = await invoke('inventory', '1');
  assert.equal(valid.status, 0, valid.output);
  assert.equal(JSON.parse(repo.read(MANIFEST)).lane, 1);
}

/** The manifest of lane 1 is refused for lane 2 by its binding; nothing but a replay touches the timings. */
export async function assertOtherLaneRefused(repo: GateRepository, invoke: Invoke): Promise<void> {
  const otherLane = await invoke('verify', '2');
  assert.equal(otherLane.status, 1, otherLane.output);
  assert.equal(
    otherLane.output,
    'porte de test hébergée : inventaire différent du périmètre courant pour le lot 2\n',
  );
  assert.equal(repo.read(SELECTED), 'receipt for lane 1');
  assert.equal(repo.read(OTHER), 'receipt for lane 2');
  // Only the replay of a lane discards its timings: its inventory and its verification keep them.
  assert.deepEqual(
    timingsOf(1).map((path) => repo.read(path)),
    ['earlier timings', 'earlier timings'],
  );
}

/** A replay without the manifest its producer uploaded is refused, with its own receipt and timings discarded alone. */
export async function assertReplayDiscardsItsOwn(repo: GateRepository, invoke: Invoke): Promise<void> {
  // The replay of a lane reads the manifest its producer uploaded, never the plan: none was downloaded.
  const replayed = await invoke('replay', '1');
  assert.equal(replayed.status, 1, replayed.output);
  assert.equal(
    replayed.output,
    'porte de test hébergée : reports/mutation-shards/1/mutation-inventory.json absent\n',
  );
  assert.equal(repo.exists(SELECTED), false);
  assert.equal(repo.read(OTHER), 'receipt for lane 2');
  // Refused before it opens its journal, the replay of lane 1 leaves no timings of an earlier one, and those of lane 2.
  assert.deepEqual(
    timingsOf(1).map((path) => repo.exists(path)),
    [false, false],
  );
  assert.deepEqual(
    timingsOf(2).map((path) => repo.read(path)),
    ['earlier timings', 'earlier timings'],
  );
}

/** The receipt of lane 2, untouched by a new plan. */
export const otherReceipt = (repo: GateRepository) => repo.read(OTHER);
