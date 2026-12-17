import { createHash } from 'node:crypto';
import { z } from 'zod';
import { laneCount, laneJobs, type ShardLoad, type Suite, type Throughput } from '../domain/full-pass.js';
import { lanesForFiles, type LanePolicy } from '../domain/hosted-lanes.js';
import type { ReadFailure } from '../domain/violation.js';
import { parseJson } from './json.js';
import { literalStrykerPattern } from './stryker-pattern.js';
import type { Lot } from './mutation-lot-proof.js';

/** What each mutant was measured to cost on the hosted runners, by file and by fingerprint. */
export const HOSTED_COSTS = 'tools/test-gate/hosted-mutation-cost.json';
/** What a lane is worth and how many may open (domain/hosted-lanes.ts), with the runs the numbers come from. */
export const HOSTED_LANES = 'tools/test-gate/hosted-lanes.json';
/** What the full pass was measured to cost, by which its lanes are counted and its plan admitted (journal §272). */
export const FULL_THROUGHPUT = 'tools/test-gate/full-pass-throughput.json';

export interface MutationCosts {
  readonly fallback: number;
  readonly files: Readonly<
    Record<string, { readonly fallback: number; readonly samples: Readonly<Record<string, number>> }>
  >;
}

// The schemas are built when a file is read, inside functions: a schema at module level is evaluated once, when the
// file is loaded, and the mutation run would replay the whole suite for each of its mutants.

/** Schema of tools/test-gate/hosted-mutation-cost.json: a cost is a duration, never negative. */
export function parseMutationCosts(text: string): MutationCosts | ReadFailure {
  const cost = z.number().nonnegative();
  const note = z.string().optional();
  return parseJson(
    z.strictObject({
      reference: note,
      checkout: note,
      earlierNativeReference: note,
      previousReference: note,
      unit: note,
      observations: note,
      fallback: cost,
      files: z.record(z.string(), z.strictObject({ fallback: cost, samples: z.record(z.string(), cost) })),
    }),
    text,
  );
}

/** Schema of tools/test-gate/hosted-lanes.json. A matrix holds at most 256 jobs. */
export function parseLanePolicy(text: string): LanePolicy | ReadFailure {
  const said = z.string().min(1);
  const duration = z.number().int().positive();
  return parseJson(
    z.strictObject({
      description: said,
      unit: z.literal('milliseconds'),
      loadTimeMutantMs: duration,
      laneTargetMs: duration,
      maxLanes: z.number().int().min(1).max(256),
      provenance: z.strictObject({
        runs: z.array(z.string().startsWith('https://github.com/')).min(1),
        dryRun: said,
        loadTime: said,
        rule: said,
        bound: said,
      }),
    }),
    text,
  );
}

/**
 * Schema of tools/test-gate/full-pass-throughput.json: every term a positive integer with the measurement it comes
 * from, every share a count of the static mutants observed, at least one job left to the pass, and a lower bound named
 * only among the terms.
 */
export function parseThroughput(text: string): Throughput | ReadFailure {
  const said = z.string().min(1);
  const term = z.number().int().positive();
  const share = z
    .strictObject({ count: z.number().int().nonnegative(), observed: term })
    .refine(({ count, observed }) => count <= observed, 'une part compte au plus ce qui a été observé');
  const terms = {
    concurrentJobs: term,
    reservedForGates: term,
    workersPerRunner: term,
    replayProcesses: term,
    planPickupMs: term,
    lanePickupMs: term,
    replayPickupMs: term,
    judgePickupMs: term,
    planMs: term,
    laneSetupMs: term,
    dryRunMs: term,
    dryRunScenarios: term,
    coveredMs: term,
    staticMs: term,
    staticWholeSuite: share,
    replaySetupMs: term,
    replayVerdictMs: term,
    replayStaticKilledMs: term,
    replayStaticWholeSuite: share,
    judgeMs: term,
  };
  const names = Object.keys(terms) as (keyof typeof terms)[];
  return parseJson(
    z
      .strictObject({
        description: said,
        unit: z.literal('milliseconds'),
        ...terms,
        lowerBounds: z.array(z.enum(names)),
        provenance: z.strictObject({
          runs: z.array(z.string().startsWith('https://github.com/')).min(1),
          ...(Object.fromEntries(names.map((name) => [name, said])) as Record<
            keyof typeof terms,
            typeof said
          >),
        }),
      })
      .refine(
        ({ concurrentJobs, reservedForGates }) => reservedForGates < concurrentJobs,
        'reservedForGates laisse au moins un job au passage complet',
      )
      // A lane per free job at most, and a matrix of GitHub Actions holds at most 256 jobs.
      .refine(
        ({ concurrentJobs, reservedForGates }) => concurrentJobs - reservedForGates <= 256,
        'concurrentJobs moins reservedForGates : 256 lots au plus dans une matrice',
      ),
    text,
  );
}

type Mutant = Lot['mutants'][number];
type Point = Mutant['start'];
type Group = {
  readonly lot: Lot;
  readonly mutants: readonly Mutant[];
  readonly cost: number;
  readonly depth: number;
};
type Bucket = { groups: Group[]; cost: number; whole: Lot[] };

export interface HostedSlice {
  readonly lots: readonly Lot[];
  readonly patterns: readonly string[];
}

const compare = (a: Point, b: Point) => a.line - b.line || a.column - b.column;
const span = (m: Mutant) => JSON.stringify([m.start.line, m.start.column, m.end.line, m.end.column]);
const contains = (outer: Mutant, inner: Mutant) =>
  compare(outer.start, inner.start) <= 0 && compare(inner.end, outer.end) <= 0;

/**
 * A measured sample first. Without one, a mutant that no function body of its lot encloses is taken to run when the
 * module loads: Stryker then replays the suite for it (`static`) until a scenario fails, which the fallback of a file
 * does not say; `loadTimeMutantMs` is what such a mutant was measured to cost on average, and one that survives costs
 * a whole run of the suite. An estimate either way: it decides which lane holds the mutant, never whether the mutant
 * is judged.
 */
function estimate(lot: Lot, source: string, costs: MutationCosts, policy: LanePolicy) {
  const observed = costs.files[lot.file];
  const atLoad = loadsWithModule(lot);
  const fingerprint = fingerprints(source);
  return (mutant: Mutant) => {
    if (mutant.ignored !== null) return 0;
    const measured = observed?.samples[fingerprint(mutant)];
    if (measured !== undefined) return measured;
    if (atLoad(mutant)) return policy.loadTimeMutantMs;
    return observed?.fallback ?? costs.fallback;
  };
}

/** The key of a measured sample in a source: the mutated text, the mutator and its replacement. */
function fingerprints(source: string): (mutant: Mutant) => string {
  const offsets = [0];
  let offset = 0;
  for (const line of source.split('\n')) {
    offset += line.length + 1;
    offsets.push(offset);
  }
  const index = ({ line, column }: Point) => (offsets[line - 1] as number) + column - 1;
  return (mutant) =>
    createHash('sha256')
      .update(
        JSON.stringify([
          source.slice(index(mutant.start), index(mutant.end)),
          mutant.mutatorName,
          mutant.replacement,
        ]),
      )
      .digest('hex')
      .slice(0, 16);
}

/**
 * Whether a mutant of the lot runs when its module loads: no function body of the lot encloses it. Nothing inside a
 * body runs at load; Stryker then runs the whole suite for such a mutant (`static`), and a static mutant that survives
 * costs a whole run of the suite.
 */
function loadsWithModule(lot: Lot): (mutant: Mutant) => boolean {
  const bodies = lot.mutants.filter(
    ({ mutatorName }) => mutatorName === 'BlockStatement' || mutatorName === 'ArrowFunction',
  );
  return (mutant) => !bodies.some((body) => contains(body, mutant));
}

function groupsOf(lot: Lot, costOf: (mutant: Mutant) => number): Group[] {
  const sameSpan = new Map<string, Mutant[]>();
  for (const mutant of lot.mutants) {
    const key = span(mutant);
    const peers = sameSpan.get(key) ?? [];
    peers.push(mutant);
    sameSpan.set(key, peers);
  }
  const sorted = [...sameSpan.values()].sort(([left], [right]) => {
    const a = left as Mutant;
    const b = right as Mutant;
    return compare(a.start, b.start) || compare(b.end, a.end);
  });
  const groups: Group[] = [];
  for (const mutants of sorted) {
    const representative = mutants[0] as Mutant;
    const depth = groups.reduce(
      (level, group) =>
        contains(group.mutants[0] as Mutant, representative) ? Math.max(level, group.depth + 1) : level,
      0,
    );
    groups.push({ lot, mutants, depth, cost: mutants.reduce((sum, m) => sum + costOf(m), 0) });
  }
  return groups;
}

function range(file: string, { start, end }: Mutant): string {
  // Stryker's config takes one-based lines and zero-based columns.
  return `${file}:${start.line}:${start.column - 1}-${end.line}:${end.column - 1}`;
}

type Production = readonly { readonly lot: Lot; readonly own: readonly Group[] }[];

const costOf = (own: readonly Group[]) => own.reduce((sum, group) => sum + group.cost, 0);

/** The canary's lot, and every other lot with its groups of mutants, each group costed by `costs` of its lot. */
function split(lots: readonly Lot[], canary: string, costs: (lot: Lot) => (mutant: Mutant) => number) {
  const proof = lots.find(({ file }) => file === canary);
  if (proof === undefined) throw new Error('canari absent de l’inventaire natif');
  const production: Production = lots
    .filter((lot) => lot !== proof)
    .map((lot) => ({ lot, own: groupsOf(lot, costs(lot)) }));
  return { proof, production };
}

/**
 * The slices of the hosted lanes of a change, the heaviest first: as many as the estimated cost of the inventory is
 * worth (`lanesWorth`), fewer when a lane would hold no production mutant, one for an inventory that is the canary
 * alone.
 */
export function planHostedSlices(
  lots: readonly Lot[],
  canary: string,
  read: (file: string) => string,
  costs: MutationCosts,
  policy: LanePolicy,
  root = process.cwd(),
): HostedSlice[] {
  const { proof, production } = split(lots, canary, (lot) => estimate(lot, read(lot.file), costs, policy));
  const count = lanesForFiles(
    production.map(({ own }) => ({
      cost: costOf(own),
      maxDepth: own.reduce((max, { depth }) => Math.max(max, depth), 0),
    })),
    policy,
  );
  return fill(proof, production, count, root);
}

/**
 * The slices of the full pass and what each holds (domain/full-pass.ts). A mutant weighs what the estimate of the pass
 * charges its class, natively on the workers of a runner and in replay on its processes, so that the lanes are
 * balanced on the cost by which their plan is admitted; their count is `laneCount`. The caller admits the plan.
 */
export function planFullSlices(
  lots: readonly Lot[],
  canary: string,
  throughput: Throughput,
  suite: Suite,
  root = process.cwd(),
): { readonly slices: HostedSlice[]; readonly loads: ShardLoad[] } {
  const kinds = new Map<Mutant, keyof ShardLoad>();
  for (const lot of lots) {
    const atLoad = loadsWithModule(lot);
    for (const mutant of lot.mutants)
      kinds.set(mutant, mutant.ignored !== null ? 'ignored' : atLoad(mutant) ? 'statics' : 'covered');
  }
  // One mutant of each class alone in a lane, less what the lane pays whatever it holds.
  const empty = laneJobs(throughput, suite, { covered: 0, statics: 0, ignored: 0 });
  const weightOf = (load: ShardLoad) => {
    const { mutation, replay } = laneJobs(throughput, suite, load);
    return mutation - empty.mutation + replay - empty.replay;
  };
  const weight = {
    covered: weightOf({ covered: 1, statics: 0, ignored: 0 }),
    statics: weightOf({ covered: 0, statics: 1, ignored: 0 }),
    ignored: weightOf({ covered: 0, statics: 0, ignored: 1 }),
  };
  const loadOf = (held: readonly Lot[]) => {
    const load = { covered: 0, statics: 0, ignored: 0 };
    for (const { mutants } of held)
      for (const mutant of mutants) load[kinds.get(mutant) as keyof ShardLoad]++;
    return load;
  };
  const { proof, production } = split(
    lots,
    canary,
    () => (mutant) => weight[kinds.get(mutant) as keyof ShardLoad],
  );
  const groups = production.reduce((sum, { own }) => sum + own.length, 0);
  const count = laneCount(throughput, suite, loadOf(lots), groups, (n) =>
    fill(proof, production, n, root).map(({ lots: held }) => loadOf(held)),
  );
  const slices = fill(proof, production, count, root);
  return { slices, loads: slices.map(({ lots: held }) => loadOf(held)) };
}

/**
 * `count` slices, the heaviest first, fewer when a slice would hold no production mutant. Every slice mutates the
 * canary: rule 7 proves each run of the mutation tool. The same lots, sources and costs give the same slices: the
 * lots come in the lexical order of their files, the sorts are stable, and nothing here reads a clock or the
 * environment.
 *
 * Each slice is an antichain of spans per file. Stryker's ranges restrict the node being mutated, while its
 * ignorer keeps ancestors traversable. If a whole selected ancestor and one of its children sat in the same
 * slice, an intermediate node could become active even though that identity belongs to another slice.
 */
function fill(proof: Lot, production: Production, count: number, root: string): HostedSlice[] {
  const buckets: Bucket[] = Array.from({ length: count }, () => ({ groups: [], cost: 0, whole: [] }));
  const groups: Group[] = [];
  const lightest = (pool: readonly Bucket[]) =>
    pool.reduce((best, item) => (item.cost < best.cost ? item : best));
  for (const { lot, own } of production) {
    if (own.length === 0 || own.some(({ depth }) => depth >= count)) {
      // A file nested deeper than the lanes that open still receives its complete existing scope.
      const bucket = lightest(buckets);
      bucket.whole.push(lot);
      bucket.cost += costOf(own);
    } else groups.push(...own);
  }
  for (const group of groups.sort((a, b) => a.depth - b.depth || b.cost - a.cost)) {
    const eligible = buckets.filter(({ groups: assigned }) =>
      assigned.every(
        (other) =>
          other.lot !== group.lot || !contains(other.mutants[0] as Mutant, group.mutants[0] as Mutant),
      ),
    );
    const bucket = lightest(eligible);
    bucket.groups.push(group);
    bucket.cost += group.cost;
  }
  // A lane that received nothing would only replay the suite for the canary another lane already proves.
  const held = buckets.filter(({ groups: assigned, whole }) => assigned.length + whole.length > 0);
  // With nothing assigned there were no production lots, so their cost was zero and lanesWorth opened one bucket.
  const open = held.length === 0 ? buckets : held;
  // Number the heaviest planned lots first. GitHub controls the order in which its runners start them.
  return open
    .sort((a, b) => b.cost - a.cost)
    .map(({ groups: assigned, whole }) => {
      const scoped = new Map<Lot, Mutant[]>();
      for (const group of assigned) {
        const seen = scoped.get(group.lot) ?? [];
        seen.push(...group.mutants);
        scoped.set(group.lot, seen);
      }
      return {
        lots: [...whole, proof, ...[...scoped].map(([lot, mutants]) => ({ ...lot, whole: false, mutants }))],
        patterns: [...whole, proof]
          .map(({ file }) => literalStrykerPattern(root, file))
          .concat(
            assigned.map(({ lot, mutants }) =>
              range(literalStrykerPattern(root, lot.file), mutants[0] as Mutant),
            ),
          ),
      };
    });
}
