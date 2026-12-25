import { z } from 'zod';
import { componentOf, jobsFor, type Division, type WorkPolicy } from '../domain/work.js';
import type { Judged } from './gate-context.js';
import { jsonText, parseJson } from './json.js';
import type { Lot } from './mutation-lot-proof.js';
import { sha256 } from './replay.js';

/**
 * What a run of the gate is about to judge: the commit and its parents, the inventory of the mutants of its change with
 * the canary, the scenarios that may see them, and how many jobs hold the work. Every job of a run works from the
 * plan of the plan job, and says which by the SHA-256 of its text; the judge derives its own from its checkout and
 * reads nothing said of another.
 */
export interface GatePlan extends Judged {
  readonly canary: string;
  readonly lots: readonly Lot[];
  /** How many scenarios the functional suite holds. */
  readonly suite: number;
  /** `<feature>:<line>` of the scenarios of the first run, in the order of the suite. */
  readonly scenarios: readonly string[];
  readonly jobs: {
    /** The jobs of the functional suite, of the first run, and of the first look at the mutants. */
    readonly suite: number;
    readonly first: number;
    readonly lanes: number;
  };
}

type LotMutant = Lot['mutants'][number];

/** A mutant of the plan. Its key names it in every file of the run: its file, then its place in the inventory. */
export interface PlannedMutant {
  readonly key: string;
  readonly file: string;
  /** The SHA-256 of the text of the file that the inventory was made from: the positions of the mutant are those of it. */
  readonly sourceSha256: string;
  readonly mutant: LotMutant;
}

/** The mutants of the plan, in order: those of the canary, or those of the change. */
export function mutantsOf(plan: Pick<GatePlan, 'lots' | 'canary'>, canary: boolean): PlannedMutant[] {
  return plan.lots
    .filter(({ file }) => (file === plan.canary) === canary)
    .flatMap(({ file, sourceSha256, mutants }) =>
      mutants.map((mutant, index) => ({ key: `${file}#${index + 1}`, file, sourceSha256, mutant })),
    );
}

/** The mutants of the change to run: all but those set aside as equivalent, which the whole suite answers for. */
export function activeOf(plan: Pick<GatePlan, 'lots' | 'canary'>): PlannedMutant[] {
  return mutantsOf(plan, false).filter(({ mutant }) => mutant.ignored === null);
}

/**
 * The scenarios of the first run: the whole suite when the change holds a mutant. The canary alone needs those of its
 * component only: nothing of the change is read from them.
 */
function scenariosFor(plan: Pick<GatePlan, 'lots' | 'canary'>, suite: readonly string[]): readonly string[] {
  const component = componentOf(plan.canary);
  if (mutantsOf(plan, false).length > 0 || component === null) return suite;
  return suite.filter((scenario) => scenario.startsWith(component));
}

/** What the jobs of a plan have to do: the suite and its first run start together, and the looks wait for them. */
export function workOf(
  { suite, scenarios, ...inventory }: Omit<GatePlan, keyof Judged | 'jobs'>,
  { scenarioMs, mutantMs }: WorkPolicy,
): Record<keyof GatePlan['jobs'], Division> {
  const stageMs = (suite + scenarios.length) * scenarioMs;
  const looks = activeOf(inventory).length * mutantMs;
  return {
    suite: { workMs: suite * scenarioMs, stageMs },
    first: { workMs: scenarios.length * scenarioMs, stageMs },
    lanes: { workMs: looks, stageMs: looks },
  };
}

/** The plan of `lots`: `suite` counts the scenarios of the functional suite, `scenarios` lists those of the mutants. */
export function planOf(
  judged: Judged,
  inventory: Pick<GatePlan, 'lots' | 'canary'>,
  suite: number,
  scenarios: readonly string[],
  policy: WorkPolicy,
): GatePlan {
  const asked = { ...inventory, suite, scenarios: scenariosFor(inventory, scenarios) };
  const work = workOf(asked, policy);
  return {
    head: judged.head,
    firstParent: judged.firstParent,
    destination: judged.destination,
    ...asked,
    jobs: {
      suite: jobsFor(work.suite, policy),
      first: jobsFor(work.first, policy),
      lanes: jobsFor(work.lanes, policy),
    },
  };
}

/** A plan with the SHA-256 of its text, by which the files of a run name it. */
export interface NamedPlan {
  readonly plan: GatePlan;
  readonly hash: string;
}

export function named(text: string): NamedPlan {
  const count = z.number().int().positive();
  const read = parseJson(
    z.looseObject({
      canary: z.string(),
      lots: z.array(z.looseObject({ file: z.string(), mutants: z.array(z.unknown()) })),
      suite: count,
      scenarios: z.array(z.string()).min(1),
      jobs: z.strictObject({ suite: count, first: count, lanes: count }),
    }),
    text,
  );
  if ('failure' in read) throw new Error('plan de la porte ' + read.failure);
  return { plan: read as unknown as GatePlan, hash: sha256(text) };
}

export const planText = (plan: GatePlan) => jsonText(plan);
