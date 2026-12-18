import assert from 'node:assert/strict';
import { parseThroughput } from '../../src/infrastructure/full-throughput.js';
import { planFullSlices, planHostedSlices, type HostedSlice } from '../../src/infrastructure/hosted-lots.js';
import { lanesForFiles } from '../../src/domain/hosted-lanes.js';
import type { Lot } from '../../src/infrastructure/mutation-lot-proof.js';
import { literalStrykerPattern } from '../../src/infrastructure/stryker-pattern.js';
import { fixtureThroughput } from './full-throughput-fixture.js';
import { fixturePolicy } from './hosted-plan.js';
import { Then, When, type GateWorld } from './repository.js';

// The placement of tools/test-gate/src/infrastructure/hosted-lots.ts, counted by the probe it takes: each comparison
// of the span of a group with the span of another, and the file of each.

type Mutant = Lot['mutants'][number];
type Placement = {
  readonly lots: readonly Lot[];
  readonly visits: readonly (readonly [string, string])[];
  readonly slices: readonly HostedSlice[];
  readonly policy: ReturnType<typeof fixturePolicy>;
};

const CANARY = 'zz/probe.mjs';
const SOURCE = Array.from({ length: 10 }, (_, line) => `line ${line + 1};`).join('\n') + '\n';
const COSTS = { fallback: 1, files: {} };
const placement = (world: GateWorld) => world.state['placement'] as Placement;

/** A mutant over the span `line:column-line:column`, as the planner names it. */
const mutant = (span: string, mutatorName: string, replacement: string): Mutant => {
  const [start, end] = span.split('-').map((point) => {
    const [line, column] = point.split(':').map(Number);
    return { line: line as number, column: column as number };
  });
  return {
    start: start as Mutant['start'],
    end: end as Mutant['end'],
    mutatorName,
    replacement,
    ignored: null,
  };
};
const lot = (file: string, mutants: Mutant[]): Lot => ({
  file,
  mutants,
  sourceSha256: 'unused source digest in planning',
  whole: true,
  lines: [1, 2, 3, 4, 5, 6, 7, 8, 9],
  nativeMutants: mutants.length,
});

/**
 * `groups` groups, four to a file: an outer span of two mutants (one group, the same span), a span inside it, a span
 * inside that one, and a span beside the second, inside the first. In every other file the outer span is a function
 * body, so its mutants are covered; elsewhere every mutant runs when its module loads.
 */
function fourToAFile(groups: number): Lot[] {
  const files = Array.from({ length: groups / 4 }, (_, index) => {
    const outer = index % 2 === 0 ? 'BlockStatement' : 'fixture';
    return lot(`src/file-${String(index).padStart(5, '0')}.mjs`, [
      mutant('1:1-9:2', outer, 'a'),
      mutant('1:1-9:2', 'fixture', 'b'),
      mutant('2:1-4:2', 'fixture', 'c'),
      mutant('3:1-3:2', 'fixture', 'd'),
      mutant('5:1-6:2', 'fixture', 'e'),
    ]);
  });
  return [...files, lot(CANARY, [mutant('1:1-1:2', 'fixture', 'probe')])];
}

function placeHosted(world: GateWorld, lots: Lot[]) {
  const visits: [string, string][] = [];
  const policy = fixturePolicy(12, 1, 3);
  const slices = planHostedSlices({
    lots,
    canary: CANARY,
    read: () => SOURCE,
    costs: COSTS,
    policy,
    root: process.cwd(),
    visit: (file, other) => visits.push([file, other]),
  });
  world.state['placement'] = { lots, visits, slices, policy } satisfies Placement;
}

When(
  'the hosted planner places {int} groups, four to a file: an outer span of two mutants, a span inside it, a span inside that one and a span beside the second',
  function (groups: number) {
    placeHosted(this, fourToAFile(groups));
  },
);

When(
  'the full planner places {int} groups, four to a file, with twelve free jobs',
  function (groups: number) {
    const lots = fourToAFile(groups);
    const throughput = parseThroughput(JSON.stringify(fixtureThroughput(12, 300)));
    assert.ok(!('failure' in throughput), JSON.stringify(throughput));
    const visits: [string, string][] = [];
    const { slices } = planFullSlices({
      lots,
      canary: CANARY,
      throughput,
      scenarios: 1,
      root: process.cwd(),
      visit: (file, other) => visits.push([file, other]),
    });
    this.state['placement'] = { lots, visits, slices, policy: fixturePolicy(12) } satisfies Placement;
  },
);

When('the hosted planner places a file whose spans 2:1-6:2 and 4:1-8:2 cross', function () {
  try {
    placeHosted(this, [
      lot('src/crossed.mjs', [mutant('2:1-6:2', 'fixture', 'a'), mutant('4:1-8:2', 'fixture', 'b')]),
      lot(CANARY, [mutant('1:1-1:2', 'fixture', 'probe')]),
    ]);
    this.state['refusal'] = null;
  } catch (error) {
    this.state['refusal'] = (error as Error).message;
  }
});

When('the hosted planner places a file whose spans 2:1-4:1 and 4:1-6:2 touch', function () {
  placeHosted(this, [
    lot('src/touching.mjs', [mutant('2:1-4:1', 'fixture', 'a'), mutant('4:1-6:2', 'fixture', 'b')]),
    lot(CANARY, [mutant('1:1-1:2', 'fixture', 'probe')]),
  ]);
});

Then('the planner refuses the crossing spans of that file', function () {
  assert.equal(this.state['refusal'], 'plages croisées dans src/crossed.mjs : 2:1-6:2 et 4:1-8:2');
});

Then('no span of another file is visited', function () {
  const across = placement(this).visits.filter(([file, other]) => file !== other);
  assert.equal(
    across.length,
    0,
    `${across.length} visit(s) across files, first ${JSON.stringify(across[0])}`,
  );
});

Then('the spans are visited {int} times', function (count: number) {
  assert.equal(placement(this).visits.length, count);
});

Then('every mutant is placed once and every lane mutates the canary', function () {
  const { lots, slices } = placement(this);
  const key = (file: string, m: Mutant) =>
    JSON.stringify([file, m.start, m.end, m.mutatorName, m.replacement]);
  const placed = slices.flatMap(({ lots: held }) =>
    held
      .filter(({ file }) => file !== CANARY)
      .flatMap(({ file, mutants }) => mutants.map((m) => key(file, m))),
  );
  const expected = lots
    .filter(({ file }) => file !== CANARY)
    .flatMap(({ file, mutants }) => mutants.map((m) => key(file, m)));
  assert.deepEqual([...placed].sort(), [...expected].sort());
  assert.ok(slices.every(({ lots: held }) => held.some(({ file }) => file === CANARY)));
});

Then(
  'the lanes are those of the planner that compares each group with every group placed before it',
  function () {
    const { lots, slices, policy } = placement(this);
    assert.deepEqual(slices, everyPairPlanner(lots, policy));
  },
);

// The planner as it was before journal 272 indexed its conflicts: each group compared with every group placed before
// it, the depth of a group with every group of its file before it, a load-time mutant with every function body of its
// file. The fixture has no measured sample: a mutant costs its load-time estimate or the fallback.
type Group = { lot: Lot; mutants: Mutant[]; cost: number; depth: number };
type Bucket = { groups: Group[]; cost: number; whole: Lot[] };
type Policy = ReturnType<typeof fixturePolicy>;
const compare = (a: Mutant['start'], b: Mutant['start']) => a.line - b.line || a.column - b.column;
const contains = (outer: Mutant, inner: Mutant) =>
  compare(outer.start, inner.start) <= 0 && compare(inner.end, outer.end) <= 0;
const total = (own: readonly Group[]) => own.reduce((sum, { cost }) => sum + cost, 0);
const lightest = (pool: readonly Bucket[]) =>
  pool.reduce((best, item) => (item.cost < best.cost ? item : best));

/** The groups of a lot, one per span, each with its depth among every group of its file before it. */
function everyPairGroups(entry: Lot, policy: Policy): Group[] {
  const bodies = entry.mutants.filter(({ mutatorName }) =>
    ['BlockStatement', 'ArrowFunction'].includes(mutatorName),
  );
  const costOf = (m: Mutant) =>
    m.ignored !== null
      ? 0
      : bodies.some((body) => contains(body, m))
        ? COSTS.fallback
        : policy.loadTimeMutantMs;
  const sameSpan = new Map<string, Mutant[]>();
  for (const m of entry.mutants) {
    const key = JSON.stringify([m.start, m.end]);
    sameSpan.set(key, [...(sameSpan.get(key) ?? []), m]);
  }
  const sorted = [...sameSpan.values()].sort(
    ([a], [b]) =>
      compare((a as Mutant).start, (b as Mutant).start) || compare((b as Mutant).end, (a as Mutant).end),
  );
  const own: Group[] = [];
  for (const mutants of sorted) {
    const depth = own.reduce(
      (level, group) =>
        contains(group.mutants[0] as Mutant, mutants[0] as Mutant) ? Math.max(level, group.depth + 1) : level,
      0,
    );
    own.push({ lot: entry, mutants, depth, cost: mutants.reduce((sum, m) => sum + costOf(m), 0) });
  }
  return own;
}

/** The buckets of `count` lanes, each group in the lightest that holds no group of its file whose span holds its own. */
function everyPairBuckets(production: readonly { lot: Lot; own: Group[] }[], count: number): Bucket[] {
  const buckets: Bucket[] = Array.from({ length: count }, () => ({ groups: [], cost: 0, whole: [] }));
  const groups: Group[] = [];
  for (const { lot: entry, own } of production) {
    if (own.length === 0 || own.some(({ depth }) => depth >= count)) {
      const bucket = lightest(buckets);
      bucket.whole.push(entry);
      bucket.cost += total(own);
    } else groups.push(...own);
  }
  for (const group of groups.sort((a, b) => a.depth - b.depth || b.cost - a.cost)) {
    const bucket = lightest(
      buckets.filter(({ groups: assigned }) =>
        assigned.every(
          (other) =>
            other.lot !== group.lot || !contains(other.mutants[0] as Mutant, group.mutants[0] as Mutant),
        ),
      ),
    );
    bucket.groups.push(group);
    bucket.cost += group.cost;
  }
  return buckets;
}

/** The slice of a bucket: its whole files, the canary, then each lot narrowed to its groups, and their patterns. */
function everyPairSlice({ groups: assigned, whole }: Bucket, proof: Lot): HostedSlice {
  const root = process.cwd();
  const scoped = new Map<Lot, Mutant[]>();
  for (const group of assigned) scoped.set(group.lot, [...(scoped.get(group.lot) ?? []), ...group.mutants]);
  const range = (file: string, { start, end }: Mutant) =>
    `${file}:${start.line}:${start.column - 1}-${end.line}:${end.column - 1}`;
  return {
    lots: [...whole, proof, ...[...scoped].map(([entry, mutants]) => ({ ...entry, whole: false, mutants }))],
    patterns: [...whole, proof]
      .map(({ file }) => literalStrykerPattern(root, file))
      .concat(
        assigned.map(({ lot: entry, mutants }) =>
          range(literalStrykerPattern(root, entry.file), mutants[0] as Mutant),
        ),
      ),
  };
}

function everyPairPlanner(lots: readonly Lot[], policy: Policy): HostedSlice[] {
  const proof = lots.find(({ file }) => file === CANARY) as Lot;
  const production = lots
    .filter((entry) => entry !== proof)
    .map((entry) => ({ lot: entry, own: everyPairGroups(entry, policy) }));
  // The count of lanes is the committed rule (domain/hosted-lanes.ts), which the placement does not change.
  const count = lanesForFiles(
    production.map(({ own }) => ({
      cost: total(own),
      maxDepth: Math.max(0, ...own.map(({ depth }) => depth)),
    })),
    policy,
  );
  const buckets = everyPairBuckets(production, count);
  const held = buckets.filter(({ groups: assigned, whole }) => assigned.length + whole.length > 0);
  return (held.length === 0 ? buckets : held)
    .sort((a, b) => b.cost - a.cost)
    .map((bucket) => everyPairSlice(bucket, proof));
}
