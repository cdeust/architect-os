import { z } from 'zod';
import { canaryViolations, type Canary } from '../domain/canary.js';
import { conclude, leftOf, type Finding } from '../domain/finding.js';
import { mutatedSource } from '../domain/replay.js';
import {
  candidates,
  look,
  partOf,
  recorded,
  units,
  type Look,
  type Remainder,
  type WorkPolicy,
} from '../domain/work.js';
import type { Known } from './first-run.js';
import { activeOf, mutantsOf, type PlannedMutant } from './gate-plan.js';
import { parseJson } from './json.js';
import type { MutantJudge } from './mutant-judge.js';
import { mutantReport } from './mutant-report.js';

// How the mutants of a plan are judged: a first look at each active one, then what the looks leave, cut into units.
// The same division is derived again wherever it is needed, from the plan, the first run and the findings of the lanes:
// a lane, the job that plans the units, and the judge all read it here.

/** What a job of the gate found, by key of mutant. */
export type Findings = ReadonlyMap<string, Finding>;

/** A mutant set aside as equivalent claims that no scenario can see it: the whole suite answers for it. */
const NOWHERE = { atLoad: true, scenarios: new Set<string>() };

/** The scenarios that answer for a mutant, and how the first look divides them. */
function lookAt(known: Known, { key, file, mutant }: PlannedMutant, policy: WorkPolicy): Look {
  if (mutant.ignored !== null) return { first: [], rest: candidates(NOWHERE, known.durations) };
  const coverage = known.coverage.get(key);
  if (coverage === undefined) throw new Error('premier run sans le mutant ' + key);
  return look(file, coverage, known.near.get(file) as ReadonlySet<string>, known.durations, policy);
}

/** The mutants of lane `lane`: the active ones of the change, dealt in turn, so that a file is shared among lanes. */
export function laneMutants({ plan }: Known, lane: number): PlannedMutant[] {
  return partOf(activeOf(plan), lane, plan.jobs.lanes);
}

/**
 * What the first looks leave to run, cut into units: every scenario of a mutant set aside as equivalent or that no lane
 * reached, and those a look did not hold of a mutant that passed it. A mutant detected, or that nothing proves, needs
 * no more; one that no scenario runs has none.
 */
export function unitsAfter(known: Known, found: Findings, policy: WorkPolicy): Remainder<PlannedMutant>[][] {
  const left = mutantsOf(known.plan, false).map((planned): Remainder<PlannedMutant> => {
    const { first, rest } = lookAt(known, planned, policy);
    const finding = found.get(planned.key);
    const left = leftOf({ looked: finding !== undefined, passed: finding?.outcome === 'passes' });
    const scenarios = { all: () => inOrder(known, [...first, ...rest]), rest: () => rest, none: () => [] };
    return { mutant: planned, scenarios: scenarios[left]() };
  });
  return units(left, known.durations, policy);
}

/** Scenarios in the order of the suite. */
function inOrder({ durations }: Known, scenarios: readonly string[]): string[] {
  const chosen = new Set(scenarios);
  return [...durations.keys()].filter((scenario) => chosen.has(scenario));
}

/** Judges mutants of a plan in this checkout. */
export class MutantWork {
  constructor(
    private readonly known: Known,
    private readonly policy: WorkPolicy,
    private readonly judge: MutantJudge,
    private readonly read: (file: string) => string,
  ) {}

  private trial({ file, mutant }: PlannedMutant, scenarios: readonly string[]): Promise<Finding> {
    const source = this.read(file);
    return this.judge.judge({
      file,
      source,
      mutated: mutatedSource(source, mutant),
      scenarios,
      recordedMs: recorded(scenarios, this.known.durations),
    });
  }

  /**
   * The canary, every scenario of it, before anything else of a job is judged: the machine and the runner prove
   * themselves on answers that are known, or the job ends there (rule 7).
   */
  async canary(canary: Canary): Promise<Findings> {
    const found = new Map<string, Finding>();
    for (const planned of mutantsOf(this.known.plan, true)) {
      const { first, rest } = lookAt(this.known, planned, this.policy);
      const scenarios = inOrder(this.known, [...first, ...rest]);
      if (scenarios.length > 0) found.set(planned.key, await this.trial(planned, scenarios));
    }
    requireCanary(this.known, canary, found, this.read);
    return found;
  }

  /**
   * The first look at each of `mutants`, in order, until `limitMs` have passed. A mutant it does not reach has no finding and
   * goes whole to the units: a lane slower than its estimate leaves work, it does not grow.
   */
  async looks(mutants: readonly PlannedMutant[], limitMs: number): Promise<Findings> {
    const found = new Map<string, Finding>();
    const started = performance.now();
    for (const planned of mutants) {
      if (performance.now() - started >= limitMs) break;
      const { first } = lookAt(this.known, planned, this.policy);
      if (first.length > 0) found.set(planned.key, await this.trial(planned, first));
    }
    return found;
  }

  /** The finding of each piece of a unit, in its order. */
  async unit(pieces: readonly Remainder<PlannedMutant>[]): Promise<Finding[]> {
    const found: Finding[] = [];
    for (const { mutant, scenarios } of pieces) found.push(await this.trial(mutant, scenarios));
    return found;
  }
}

/** Refuses the findings of a job whose canary does not have the statuses the configuration states. */
export function requireCanary(
  known: Known,
  canary: Canary,
  found: Findings,
  read: (file: string) => string,
): void {
  const own = { ...known.plan, lots: known.plan.lots.filter(({ file }) => file === canary.file) };
  const violations = canaryViolations(canary, mutantReport({ ...known, plan: own }, found, read).report);
  if (violations.length > 0)
    throw new Error('canari refusé :\n' + violations.map(({ text }) => '- ' + text).join('\n'));
}

/**
 * The finding of each mutant of the change, once every unit is judged: that of its look with those of its pieces.
 * `judged` are the findings of the units, piece by piece.
 */
export function concluded(
  known: Known,
  looked: Findings,
  planned: readonly (readonly Remainder<PlannedMutant>[])[],
  judged: readonly (readonly Finding[])[],
): Findings {
  const parts = new Map<string, Finding[]>([...looked].map(([key, finding]) => [key, [finding]]));
  planned.forEach((pieces, unit) => {
    if (judged[unit]?.length !== pieces.length)
      throw new Error(
        `lot de reste ${unit + 1} : ${judged[unit]?.length ?? 0} réponse(s) sur ${pieces.length}`,
      );
    pieces.forEach(({ mutant: { key } }, piece) => {
      parts.set(key, [...(parts.get(key) ?? []), (judged[unit] as Finding[])[piece] as Finding]);
    });
  });
  return new Map([...parts].map(([key, findings]) => [key, conclude(findings)]));
}

/** Schema of a finding in the file a job leaves. */
export function findingSchema(): z.ZodType<Finding> {
  return z.discriminatedUnion('outcome', [
    z.strictObject({ outcome: z.literal('passes') }),
    z.strictObject({
      outcome: z.literal('detected'),
      how: z.enum(['Killed', 'Timeout', 'RuntimeError']),
      by: z.array(z.string()),
    }),
    z.strictObject({ outcome: z.literal('unproven'), why: z.string().min(1) }),
  ]);
}

/** What a lane or a unit leaves: the plan and the first run it worked from, its canary, and what it found. */
export interface Receipt {
  readonly plan: string;
  readonly evidence: string;
  /** Of a unit, the SHA-256 of the units it is one of. */
  readonly units?: string | undefined;
  readonly canary: readonly (readonly [string, Finding])[];
  readonly found: readonly (readonly [string, Finding])[];
}

export function parseReceipt(text: string, of: string): Receipt {
  const list = z.array(z.tuple([z.string(), findingSchema()]));
  const read = parseJson(
    z.strictObject({
      plan: z.string(),
      evidence: z.string(),
      units: z.string().optional(),
      canary: list,
      found: list,
    }),
    text,
  );
  if ('failure' in read) throw new Error(`${of} ${read.failure}`);
  return read;
}
