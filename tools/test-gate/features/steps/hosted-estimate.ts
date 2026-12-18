import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { defineParameterType } from '@cucumber/cucumber';
import { lanesWorth } from '../../src/domain/hosted-lanes.js';
import { planHostedSlices, type MutationCosts } from '../../src/infrastructure/hosted-lots.js';
import type { Lot } from '../../src/infrastructure/mutation-lot-proof.js';
import { CANARY, canaryLot, lot, mutant, point, sourceOf, type Mutant } from './hosted-plan.js';
import { Then } from './repository.js';

// What the hosted planner estimates a lot costs, and how many lanes that estimate opens: a mutant at load time, in a
// function body, measured or ignored, and lots whose order or nesting decides which of their mutants loads.

/** `count` files, each with one mutant that is its own body: none is taken to run at module load. */
const separate = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    lot(`src/separate-${String(index).padStart(2, '0')}.mjs`, [
      mutant('ArrowFunction', point(1, 1), point(1, 9)),
    ]),
  );

/** "N to M": every count from N to M, both included. */
defineParameterType({
  name: 'counts',
  regexp: /(\d+) to (\d+)/,
  transformer: (from: string, to: string) => ({ from: Number(from), to: Number(to) }),
  useForSnippets: false,
});
/** "a lane worth T and at most L lanes": the lane target and the most lanes of a hosted policy. */
defineParameterType({
  name: 'lanePolicy',
  regexp: /a lane worth (\d+) and at most (\d+) lanes/,
  transformer: (target: string, most: string) => ({ laneTargetMs: Number(target), maxLanes: Number(most) }),
  useForSnippets: false,
});

Then(
  '{counts} separate mutants worth {int} each, for {lanePolicy}, open {string} lanes',
  function (
    counts: { from: number; to: number },
    cost: number,
    lane: { laneTargetMs: number; maxLanes: number },
    list: string,
  ) {
    const { laneTargetMs, maxLanes } = lane;
    const opened: number[] = [];
    for (let count = counts.from; count <= counts.to; count++) {
      const slices = planHostedSlices({
        lots: [...separate(count), canaryLot()],
        canary: CANARY,
        read: sourceOf,
        costs: { fallback: cost, files: {} },
        policy: { loadTimeMutantMs: 1, laneTargetMs, maxLanes },
        root: process.cwd(),
      });
      opened.push(slices.length);
      assert.ok(slices.every(({ lots }) => lots.some(({ file }) => file !== CANARY)));
    }
    assert.deepEqual(opened, list.split(', ').map(Number));
  },
);

const SOURCE =
  'const loaded = "text";\nfunction body() {\n  return "inner";\n}\nconst arrow = () => "arrow";\n';
const fingerprint = (fragment: string, { mutatorName, replacement }: Mutant) =>
  createHash('sha256')
    .update(JSON.stringify([fragment, mutatorName, replacement]))
    .digest('hex')
    .slice(0, 16);
const loadedMutant = mutant('StringLiteral', point(1, 16), point(1, 22));
const bodyMutant = mutant('BlockStatement', point(2, 17), point(4, 2));
const innerMutant = mutant('StringLiteral', point(3, 10), point(3, 17));
const arrowMutant = mutant('ArrowFunction', point(5, 15), point(5, 28));
const arrowInner = mutant('StringLiteral', point(5, 21), point(5, 28));

/**
 * The estimated cost of the lots is exactly `expected` (an even number): two lanes open when a lane is worth half of
 * it, and one when a lane is worth one more than that.
 */
function assertEstimate(lots: Lot[], costs: MutationCosts, loadTimeMutantMs: number, expected: number): void {
  const lanes = (laneTargetMs: number) =>
    planHostedSlices({
      lots: [...lots, canaryLot()],
      canary: CANARY,
      read: () => SOURCE,
      costs,
      policy: {
        loadTimeMutantMs,
        laneTargetMs,
        maxLanes: 2,
      },
      root: process.cwd(),
    }).length;
  assert.equal(expected % 2, 0);
  assert.equal(lanes(expected / 2), 2, 'the estimate is below ' + expected);
  assert.equal(lanes(expected / 2 + 1), 1, 'the estimate is above ' + expected);
}

Then(
  'one mutant measured at {int}, for a lane worth {int} and at most {int} lanes, opens a single lane that holds it',
  function (cost: number, laneTargetMs: number, maxLanes: number) {
    const file = 'src/heavy.mjs';
    const costs = {
      fallback: 1,
      files: { [file]: { fallback: 1, samples: { [fingerprint('"text"', loadedMutant)]: cost } } },
    };
    const policy = { loadTimeMutantMs: 1, laneTargetMs, maxLanes };
    assert.equal(lanesWorth(cost, policy), maxLanes);
    const slices = planHostedSlices({
      lots: [lot(file, [loadedMutant]), canaryLot()],
      canary: CANARY,
      read: () => SOURCE,
      costs,
      policy,
      root: process.cwd(),
    });
    assert.equal(slices.length, 1);
    assert.deepEqual(slices[0]?.lots.find((entry) => entry.file === file)?.mutants, [loadedMutant]);
  },
);

Then('a mutant no function body encloses is estimated at the cost of a load-time mutant', function () {
  const lots = [lot('src/a.mjs', [loadedMutant]), lot('src/b.mjs', [loadedMutant])];
  assertEstimate(lots, { fallback: 1, files: { 'src/a.mjs': { fallback: 5, samples: {} } } }, 300, 600);
});

Then('a mutant inside a block body or an arrow body keeps the fallback of its file', function () {
  const lots = [lot('src/a.mjs', [bodyMutant, innerMutant]), lot('src/b.mjs', [arrowMutant, arrowInner])];
  // Two mutants at the fallback of their file, 50, and two at the global one, 7.
  assertEstimate(lots, { fallback: 7, files: { 'src/a.mjs': { fallback: 50, samples: {} } } }, 1000, 114);
});

Then('a measured sample is taken before either estimate', function () {
  const file = 'src/a.mjs';
  const samples = {
    [fingerprint('"text"', loadedMutant)]: 40,
    [fingerprint('"inner"', innerMutant)]: 60,
  };
  // The body itself has no sample: the fallback of its file, 10.
  assertEstimate(
    [lot(file, [loadedMutant, bodyMutant, innerMutant])],
    { fallback: 1, files: { [file]: { fallback: 10, samples } } },
    1000,
    110,
  );
});

Then('an ignored mutant costs nothing wherever it is', function () {
  const ignored = (m: Mutant, replacement: string): Mutant => ({
    ...m,
    replacement,
    ignored: 'a native reason',
  });
  const samples = { [fingerprint('"inner"', ignored(innerMutant, 'ignored'))]: 999 };
  assertEstimate(
    [
      lot('src/a.mjs', [loadedMutant, ignored(loadedMutant, 'ignored')]),
      lot('src/b.mjs', [bodyMutant, ignored(innerMutant, 'ignored')]),
    ],
    { fallback: 10, files: { 'src/b.mjs': { fallback: 10, samples } } },
    300,
    310,
  );
});

// Lots whose order or nesting decides which of their mutants runs when the module loads (hosted-lots.ts,
// `loadsWithModule`): a body, a span of a function body, holds a mutant when it starts at or before it and ends at or
// after it, whatever the order in which the lot gives them.
const body = (start: Mutant['start'], end: Mutant['end']) => mutant('BlockStatement', start, end);
const plain = (start: Mutant['start'], end: Mutant['end']) => mutant('StringLiteral', start, end);
const ORDERED_LOTS: Record<string, Mutant[]> = {
  'a mutant before a body, given after it': [body(point(2, 1), point(4, 2)), plain(point(1, 1), point(1, 5))],
  'two bodies given the last first and a mutant inside the first': [
    body(point(6, 1), point(8, 2)),
    body(point(2, 1), point(4, 2)),
    plain(point(3, 1), point(3, 5)),
  ],
  'a mutant inside an outer body after the body nested in it': [
    body(point(1, 1), point(9, 2)),
    body(point(2, 1), point(3, 2)),
    plain(point(5, 1), point(5, 5)),
  ],
  'a body that starts where the one before it ends and a mutant inside it': [
    mutant('ArrowFunction', point(1, 1), point(1, 10)),
    mutant('ArrowFunction', point(1, 10), point(1, 20)),
    plain(point(1, 12), point(1, 15)),
  ],
  'two bodies of one start given the smaller first and a mutant after the smaller': [
    body(point(1, 1), point(3, 2)),
    body(point(1, 1), point(9, 2)),
    plain(point(5, 1), point(5, 5)),
  ],
  'a mutant after every body': [body(point(1, 1), point(3, 2)), plain(point(5, 1), point(5, 5))],
};

Then(
  'the lot with {} is estimated at {int}, a load-time mutant at 1000 and any other at 10',
  function (name: string, expected: number) {
    const mutants = ORDERED_LOTS[name];
    assert.ok(mutants, 'no lot named ' + name);
    assertEstimate([lot('src/a.mjs', mutants)], { fallback: 10, files: {} }, 1000, expected);
  },
);
