import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  planHostedSlices,
  type ChangePlan,
  type HostedSlice,
  type MutationCosts,
} from '../../src/infrastructure/hosted-lots.js';
import type { Lot } from '../../src/infrastructure/mutation-lot-proof.js';

// The checks of the planning of the lanes of a change (hosted.feature), one named check per property.

const CANARY = 'zz/probe.mjs';
type Mutant = Lot['mutants'][number];

/** A lot of `file` holding `mutants`, whole, on the lines the fixture reads. */
function lotOf(file: string, mutants: Lot['mutants'], digest: string, lines: number[]): Lot {
  return { file, mutants, sourceSha256: digest, whole: true, lines, nativeMutants: mutants.length };
}

/** The plan of `plan.lots` under a policy that lets each mutant of one millisecond open a lane, up to `maxLanes`. */
function planned(
  plan: Omit<ChangePlan, 'canary' | 'policy' | 'root'>,
  maxLanes: number,
  loadTimeMutantMs: number,
) {
  const policy = { loadTimeMutantMs, laneTargetMs: 1, maxLanes };
  return planHostedSlices({ ...plan, canary: CANARY, policy, root: process.cwd() });
}

/** The slices `operation` plans, which a valid hierarchy must produce whole. */
function admitted(operation: () => HostedSlice[]): HostedSlice[] {
  let result: HostedSlice[] | undefined;
  assert.doesNotThrow(() => {
    result = operation();
  }, 'a valid hierarchy must produce its complete native slices');
  assert.ok(result);
  return result;
}

/** Peers of one span, a span inside it, one deeper, and one apart, in a file, with the canary. */
function nestedFixture() {
  const candidate = (line: number, end: number, replacement: string): Mutant => ({
    start: { line, column: 2 },
    end: { line: end, column: 3 },
    mutatorName: 'fixture',
    replacement,
    ignored: null,
  });
  const innermost = candidate(4, 4, 'd');
  const mutants = [
    innermost,
    candidate(2, 5, 'c'),
    candidate(1, 1, 'e'),
    candidate(2, 6, 'a'),
    candidate(2, 6, 'b'),
  ];
  const lot = (file: string, held: Lot['mutants']) =>
    lotOf(file, held, 'unused source digest in planning', [1, 2, 3, 4, 5, 6]);
  const file = 'src/fixture.mjs';
  const input = [lot(file, mutants), lot(CANARY, [innermost])];
  const plan = { costs: { files: {}, fallback: 1 }, read: () => '#!\n(() =>\n () =>\n  true\n )\n);\n' };
  return { file, input, lot, innermost, plan };
}

/** The peers stay in one lane, each nested span in another, and a lane without the canary is refused. */
export function assertPeersTogether(): void {
  const { file, input, plan } = nestedFixture();
  // Five mutants worth one lane each: the plan opens as many lanes as it is allowed.
  assert.throws(() => planned({ ...plan, lots: input.slice(0, 1) }, 3, 1), /canari absent/);
  const slices = admitted(() => planned({ ...plan, lots: input }, 3, 1));
  assert.equal(slices.length, 3);
  assert.ok(slices.every((slice) => slice.lots.some(({ file: held }) => held === CANARY)));
  assert.deepEqual(
    slices.flatMap(({ patterns }) => patterns.filter((pattern) => pattern !== CANARY)).sort(),
    [file + ':1:1-1:2', file + ':2:1-5:2', file + ':2:1-6:2', file + ':4:1-4:2'],
  );
  const lots = slices.map(({ lots: held }) => held.find((lot) => lot.file === file));
  assert.ok(lots.every((lot) => lot?.whole === false));
  const spans = lots.map((lot) => new Set(lot?.mutants.map(({ replacement }) => replacement)));
  assert.ok(spans.some((bucket) => bucket.has('a') && bucket.has('b')));
  assert.equal(spans.filter((bucket) => ['a', 'c', 'd'].some((id) => bucket.has(id))).length, 3);
}

/** Nested deeper than the lanes allowed, the file stays whole in one, apart from an unrelated file. */
export function assertDeepFileWhole(): void {
  const { file, input, lot, innermost, plan } = nestedFixture();
  const fallback = admitted(() => planned({ ...plan, lots: input }, 2, 1));
  // Nested deeper than the two lanes allowed, the file stays whole in one, and the other is not opened.
  assert.equal(fallback.length, 1);
  assert.equal(fallback.flatMap(({ lots }) => lots.filter((held) => held.file === file)).length, 1);
  assert.deepEqual(fallback[0]?.patterns, [file, CANARY]);
  assert.equal(fallback[0]?.lots[0], input[0]);
  const sibling = 'src/unrelated.mjs';
  const loaded = admitted(() => planned({ ...plan, lots: [...input, lot(sibling, [innermost])] }, 2, 1));
  const holds = (slice: HostedSlice, name: string) => slice.lots.some((entry) => entry.file === name);
  assert.equal(loaded.length, 2);
  assert.ok(loaded.some((slice) => holds(slice, file)));
  assert.ok(loaded.some((slice) => holds(slice, sibling)));
  assert.ok(!loaded.some((slice) => holds(slice, file) && holds(slice, sibling)));
}

/** The mutant of the balancing fixtures: each spans a body of its own, none is taken to run when the module loads. */
const MUTANT: Mutant = {
  start: { line: 2, column: 2 },
  end: { line: 2, column: 8 },
  mutatorName: 'ArrowFunction',
  replacement: 'next',
  ignored: null,
};
const MEASURED = 'src/measured.mjs';
const FILE_FALLBACK = 'src/file-fallback.mjs';
const GLOBAL_FALLBACK = 'src/global-fallback.mjs';
const TIMING = 'src/timing.mjs';
const READ = () => 'preceding line\n target;\n';
const WEIGHTED_READ = () => 'preceding line\n target;\n latest;\n';

const balanced = (file: string, variants: Lot['mutants'] = [MUTANT]) => lotOf(file, variants, file, [2]);
const fingerprintOf = (fragment: string, replacement: string) =>
  createHash('sha256')
    .update(JSON.stringify([fragment, MUTANT.mutatorName, replacement]))
    .digest('hex')
    .slice(0, 16);
const filesOf = (slices: HostedSlice[]) => slices.map(({ lots }) => lots.map(({ file }) => file));
const held = (slice: HostedSlice | undefined, file: string) => slice?.lots.find((item) => item.file === file);

/** The costs of the balancing fixtures: a measured sample, a fallback of its file, the global one, and one ignored. */
function measuredCosts(): MutationCosts {
  return {
    fallback: 1,
    files: {
      [MEASURED]: { fallback: 2, samples: { [fingerprintOf('target', MUTANT.replacement)]: 80 } },
      [FILE_FALLBACK]: { fallback: 30, samples: {} },
      ['src/ignored.mjs']: { fallback: 100, samples: {} },
    },
  };
}

/** A measured sample weighs over the fallback of its file, which weighs over the global one; an ignored mutant nothing. */
export function assertMeasuredBalance(): void {
  const ignored = 'src/ignored.mjs';
  const input = [
    balanced(FILE_FALLBACK),
    balanced(GLOBAL_FALLBACK),
    balanced(MEASURED),
    balanced(ignored, [{ ...MUTANT, ignored: 'a native reason' }]),
    balanced(CANARY),
  ];
  const files = (count: number) =>
    filesOf(planned({ lots: input, read: READ, costs: measuredCosts() }, count, 1000)).map((lane) =>
      lane.filter((file) => file !== CANARY),
    );
  assert.deepEqual(files(2), [[MEASURED], [FILE_FALLBACK, GLOBAL_FALLBACK, ignored]]);
  assert.deepEqual(files(1), [[MEASURED, FILE_FALLBACK, GLOBAL_FALLBACK, ignored]]);
}

/** A sample is found by the text it mutates, wherever it moved; nested spans of one file go to two lanes. */
export function assertSamplesFollowText(): void {
  const first = { ...MUTANT, replacement: 'first' };
  const later = {
    ...MUTANT,
    start: { line: 3, column: 2 },
    end: { line: 3, column: 8 },
    replacement: 'later',
  };
  const reverse = {
    fallback: 1,
    files: { [TIMING]: { fallback: 1, samples: { [fingerprintOf('latest', 'later')]: 80 } } },
  };
  const rearranged = planned(
    { lots: [balanced(TIMING, [first, later]), balanced(CANARY)], read: WEIGHTED_READ, costs: reverse },
    1,
    1000,
  );
  assert.deepEqual(
    held(rearranged[0], TIMING)?.mutants.map(({ replacement }) => replacement),
    ['later', 'first'],
  );
  const outer = { ...first, end: { line: 3, column: 9 } };
  const lots = [
    balanced(TIMING, [outer, { ...later, end: outer.end }]),
    balanced(MEASURED),
    balanced(CANARY),
  ];
  const nesting = planned({ lots, read: WEIGHTED_READ, costs: { ...measuredCosts(), fallback: 2 } }, 2, 1000);
  assert.equal(nesting.filter((slice) => held(slice, TIMING) !== undefined).length, 2);
  const withMeasured = nesting.find((slice) => held(slice, MEASURED) !== undefined);
  assert.equal(held(withMeasured, TIMING)?.mutants[0]?.replacement, 'later');
}

/** Lanes are filled lightest first, ties in the order of the files, and a file without mutants goes whole. */
export function assertLightestFirst(): void {
  const mid = { ...measuredCosts().files[FILE_FALLBACK], fallback: 7 } as MutationCosts['files'][string];
  const costs = { fallback: 6, files: { [MEASURED]: { fallback: 8, samples: {} }, [FILE_FALLBACK]: mid } };
  const lots = [balanced(MEASURED), balanced(FILE_FALLBACK), balanced(GLOBAL_FALLBACK), balanced(CANARY)];
  const flipped = planned({ lots, read: READ, costs }, 2, 1000);
  assert.deepEqual(
    flipped[0]?.lots.map(({ file }) => file),
    [CANARY, FILE_FALLBACK, GLOBAL_FALLBACK],
  );
  const pair = [balanced(MEASURED), balanced(FILE_FALLBACK), balanced(CANARY)];
  const equal = planned({ lots: pair, read: READ, costs: { fallback: 1, files: {} } }, 2, 1000);
  assert.deepEqual(filesOf(equal), [
    [CANARY, MEASURED],
    [CANARY, FILE_FALLBACK],
  ]);
  const empty = planned(
    { lots: [balanced(TIMING, []), balanced(CANARY)], read: READ, costs: measuredCosts() },
    2,
    1000,
  );
  assert.equal(empty.length, 1);
  assert.deepEqual(empty[0]?.patterns, [TIMING, CANARY]);
  assert.equal(empty[0]?.lots[0]?.whole, true);
}
