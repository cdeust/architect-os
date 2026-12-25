import { z } from 'zod';
import { partOf, type Coverage, type Durations, type WorkPolicy } from '../domain/work.js';
import type { GatePlan, NamedPlan } from './gate-plan.js';
import { jsonText, parseJson } from './json.js';
import { verifyMutationLots, type Lot } from './mutation-lot-proof.js';
import { requireNativeMutationReport } from './mutation-report.js';
import { byFeature } from './replay-cucumber.js';
import { detectLimit, sha256 } from './replay.js';
import { literalStrykerPattern } from './stryker-pattern.js';

// The first run of the suite on the original code, the one thing the gate asks of Stryker beside its instrumenter:
// which scenarios run which mutant. It is divided by scenarios among jobs, each run instruments the same files
// whole, and the parts are joined here. No mutant is run by Stryker: its answer for each is dropped (first-run-plugin.ts).

/** What first-run.config.mjs and the plugin read of one part. */
export const FIRST_RUN = 'reports/first-run/part.json';
/** What the plugin writes of it: how long it took, and each of its scenarios. */
export const FIRST_RUN_TIMES = 'reports/first-run/times.json';
/** The JSON report of Stryker for it. */
export const FIRST_RUN_NATIVE = 'reports/first-run/native.json';

/**
 * The part `part` of the first run: its scenarios as Cucumber takes them, the files to instrument, and when to stop it.
 * The limit is that of the longest part a job is given (`jobMs`), and more for a part that is longer. A shorter part has
 * no shorter one: `scenarioMs` is the mean of the whole suite, and the scenarios of the canary's component, all that a
 * change without a mutant plays, last much longer than it.
 */
export function firstRunText(plan: GatePlan, part: number, policy: WorkPolicy): string {
  const scenarios = partOf(plan.scenarios, part, plan.jobs.first);
  return jsonText({
    lots: plan.lots,
    features: byFeature(scenarios),
    limitMs: detectLimit(Math.max(policy.jobMs, scenarios.length * policy.scenarioMs)),
  });
}

/** What the two files of a part hold, as text. */
export interface FirstRunFiles {
  readonly native: string;
  readonly times: string;
}

/** The first run, whole: what each scenario of the plan cost, in its order, and which of them ran each mutant. */
export interface Evidence {
  /** The SHA-256 of the plan. */
  readonly plan: string;
  readonly costs: readonly number[];
  /** By key of mutant (gate-plan.ts); a scenario is its place in the plan. */
  readonly coverage: Readonly<Record<string, { readonly atLoad: boolean; readonly scenarios: number[] }>>;
}

type Placed = {
  readonly start: { readonly line: number; readonly column: number };
  readonly end: { readonly line: number; readonly column: number };
  readonly mutatorName: string;
  readonly replacement: string;
};

const identityOf = ({ start, end, mutatorName, replacement }: Placed) =>
  JSON.stringify([start.line, start.column, end.line, end.column, mutatorName, replacement]);

/** The keys of the active mutants of a file, by what Stryker says of each: two alike are one mutant, run once each. */
function keysOf(lot: Lot): Map<string, string[]> {
  const keys = new Map<string, string[]>();
  lot.mutants.forEach((mutant, index) => {
    if (mutant.ignored !== null) return;
    const identity = identityOf(mutant);
    keys.set(identity, [...(keys.get(identity) ?? []), `${lot.file}#${index + 1}`]);
  });
  return keys;
}

/**
 * What each scenario of a part cost: what it took, and its even share of what the run took around them, the
 * assembling of the steps, which grows with the scenarios.
 */
function costsOf(scenarios: readonly string[], text: string): Map<string, number> {
  const duration = z.number().nonnegative();
  const times = parseJson(
    z.strictObject({ elapsedMs: duration, scenarios: z.record(z.string(), duration) }),
    text,
  );
  if ('failure' in times) throw new Error(FIRST_RUN_TIMES + ' : ' + times.failure);
  const ran = Object.keys(times.scenarios);
  const other = scenarios.find((scenario) => times.scenarios[scenario] === undefined);
  if (other !== undefined || ran.length !== scenarios.length)
    throw new Error('premier run : scénarios chronométrés différents de ceux de son lot');
  const alone = ran.reduce((sum, scenario) => sum + (times.scenarios[scenario] as number), 0);
  const shared = Math.max(0, times.elapsedMs - alone) / scenarios.length;
  return new Map(
    ran.map((scenario) => [scenario, Math.ceil((times.scenarios[scenario] as number) + shared)]),
  );
}

/**
 * The first run joined from its parts, in order. Each part ran exactly its scenarios and instrumented exactly the files
 * of the plan, with every mutant of the inventory: a report of another tree, or one that lacks a mutant, is refused.
 */
export function joinFirstRun(
  root: string,
  { plan, hash }: NamedPlan,
  parts: readonly FirstRunFiles[],
): Evidence {
  if (parts.length !== plan.jobs.first)
    throw new Error(`premier run : ${parts.length} lot(s) sur ${plan.jobs.first}`);
  const place = new Map(plan.scenarios.map((scenario, index) => [scenario, index]));
  const costs = new Map<string, number>();
  const patterns = plan.lots.map(({ file }) => literalStrykerPattern(root, file));
  const keys = new Map(plan.lots.map((lot) => [lot.file, keysOf(lot)]));
  const coverage = new Map(
    [...keys.values()].flatMap((own) =>
      [...own.values()].flat().map((key) => [key, { atLoad: false, scenarios: new Set<number>() }]),
    ),
  );
  parts.forEach(({ native, times }, index) => {
    const scenarios = partOf(plan.scenarios, index + 1, parts.length);
    for (const [scenario, cost] of costsOf(scenarios, times)) costs.set(scenario, cost);
    const report = requireNativeMutationReport(native);
    const ran = new Set(report.tests.values());
    if (ran.size !== scenarios.length || scenarios.some((scenario) => !ran.has(scenario)))
      throw new Error(`premier run : le lot ${index + 1} n'a pas joué ses scénarios`);
    const mismatch = verifyMutationLots(plan.lots, report, () => {}, patterns);
    if (mismatch !== null) throw new Error(mismatch.failure);
    for (const [file, { mutants }] of report.files) {
      for (const mutant of mutants) {
        if (mutant.status === 'Ignored') continue;
        const identity = identityOf({
          start: { line: mutant.startLine, column: mutant.startColumn },
          end: { line: mutant.endLine, column: mutant.endColumn },
          mutatorName: mutant.mutatorName,
          replacement: mutant.replacement,
        });
        for (const key of keys.get(file)?.get(identity) as string[]) {
          const seen = coverage.get(key) as { atLoad: boolean; scenarios: Set<number> };
          seen.atLoad ||= mutant.static;
          for (const id of mutant.coveredBy)
            seen.scenarios.add(place.get(report.tests.get(id) as string) as number);
        }
      }
    }
  });
  return {
    plan: hash,
    costs: plan.scenarios.map((scenario) => costs.get(scenario) as number),
    coverage: Object.fromEntries(
      [...coverage].map(([key, { atLoad, scenarios }]) => [
        key,
        { atLoad, scenarios: [...scenarios].sort((a, b) => a - b) },
      ]),
    ),
  };
}

/** The first run as the jobs that judge the mutants use it, with the SHA-256 of its text. */
export interface Known extends NamedPlan {
  readonly evidence: string;
  readonly durations: Durations;
  /** By key of mutant. A mutant set aside as equivalent has none: the whole suite answers for it. */
  readonly coverage: ReadonlyMap<string, Coverage>;
  /** The scenarios that ran a file at all, by file. */
  readonly near: ReadonlyMap<string, ReadonlySet<string>>;
}

export const evidenceText = (evidence: Evidence) => JSON.stringify(evidence);

/** The evidence of `text`, refused when it is that of another plan. */
export function knownFrom(named: NamedPlan, text: string): Known {
  const count = z.number().int().nonnegative();
  const read = parseJson(
    z.strictObject({
      plan: z.string(),
      costs: z.array(count),
      coverage: z.record(z.string(), z.strictObject({ atLoad: z.boolean(), scenarios: z.array(count) })),
    }),
    text,
  );
  if ('failure' in read) throw new Error('premier run ' + read.failure);
  const { plan, hash } = named;
  if (read.plan !== hash || read.costs.length !== plan.scenarios.length)
    throw new Error('premier run d’un autre plan');
  const coverage = new Map(
    Object.entries(read.coverage).map(([key, { atLoad, scenarios }]) => [
      key,
      { atLoad, scenarios: new Set(scenarios.map((index) => plan.scenarios[index] as string)) },
    ]),
  );
  const near = new Map(plan.lots.map(({ file }) => [file, new Set<string>()]));
  for (const [key, { scenarios }] of coverage) {
    const own = near.get(key.slice(0, key.lastIndexOf('#'))) as Set<string>;
    for (const scenario of scenarios) own.add(scenario);
  }
  return {
    plan,
    hash,
    evidence: sha256(text),
    durations: new Map(plan.scenarios.map((scenario, index) => [scenario, read.costs[index] as number])),
    coverage,
    near,
  };
}
