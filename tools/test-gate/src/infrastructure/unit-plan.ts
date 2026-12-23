import { z } from 'zod';
import type { Remainder } from '../domain/work.js';
import type { Known } from './first-run.js';
import { mutantsOf, type PlannedMutant } from './gate-plan.js';
import { parseJson } from './json.js';
import { sha256 } from './replay.js';

type Units = readonly (readonly Remainder<PlannedMutant>[])[];

/** The units as the job that cuts them hands them to the others: a scenario is its place in the plan. */
export function unitsText(
  { plan, hash }: Known,
  units: Units,
): { readonly text: string; readonly hash: string } {
  const place = new Map(plan.scenarios.map((scenario, index) => [scenario, index]));
  const text =
    JSON.stringify({
      plan: hash,
      units: units.map((pieces) =>
        pieces.map(({ mutant, scenarios }) => ({
          mutant: mutant.key,
          scenarios: scenarios.map((scenario) => place.get(scenario)),
        })),
      ),
    }) + '\n';
  return { text, hash: sha256(text) };
}

/** The units of `text`, refused when they are those of another plan. */
export function parseUnits(
  { plan, hash }: Known,
  text: string,
): { readonly units: Units; readonly hash: string } {
  const piece = z.strictObject({
    mutant: z.string(),
    scenarios: z.array(z.number().int().nonnegative()).min(1),
  });
  const read = parseJson(z.strictObject({ plan: z.string(), units: z.array(z.array(piece).min(1)) }), text);
  if ('failure' in read) throw new Error('restes ' + read.failure);
  if (read.plan !== hash) throw new Error('restes d’un autre plan');
  const mutants = new Map(mutantsOf(plan, false).map((planned) => [planned.key, planned]));
  const units = read.units.map((pieces) =>
    pieces.map(({ mutant, scenarios }) => {
      const planned = mutants.get(mutant);
      const chosen = scenarios.map((index) => plan.scenarios[index]);
      if (planned === undefined || chosen.includes(undefined))
        throw new Error('restes : mutant ou scénario hors du plan ' + mutant);
      return { mutant: planned, scenarios: chosen as string[] };
    }),
  );
  return { units, hash: sha256(text) };
}
