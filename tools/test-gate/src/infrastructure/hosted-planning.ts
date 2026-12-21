import {
  HOSTED_COSTS,
  HOSTED_LANES,
  parseLanePolicy,
  parseMutationCosts,
  planHostedSlices,
  type HostedSlice,
} from './hosted-lots.js';
import { ANNOUNCEMENT, MANIFEST, PLAN, type Derivation } from './hosted-job.js';
import { jsonText } from './json.js';
import type { Lot } from './mutation-lot-proof.js';

/** The lanes of a change, from the measured costs of its mutants and the lane policy of the gate. */
function changeSlices(derivation: Derivation, lots: readonly Lot[]): HostedSlice[] {
  const { read } = derivation;
  const costs = parseMutationCosts(read(HOSTED_COSTS));
  if ('failure' in costs) throw new Error(HOSTED_COSTS + ' : ' + costs.failure);
  const policy = parseLanePolicy(read(HOSTED_LANES));
  if ('failure' in policy) throw new Error(HOSTED_LANES + ' : ' + policy.failure);
  return planHostedSlices({
    lots,
    canary: derivation.canary.file,
    read,
    costs,
    policy,
    root: derivation.job.root,
  });
}

/**
 * `lanes` (`planning`) or `inventory` of lane `lane`: the one derivation of the whole plan in a job, the inventory of
 * the perimeter, then its lanes.
 */
export async function planCommand(derivation: Derivation, planning: boolean, lane: number): Promise<number> {
  const { job, canary } = derivation;
  const full = await job.inventory(job.root, derivation.perimeter, canary.file, derivation.readSource);
  const slices = changeSlices(derivation, full);
  if (planning) announce(derivation, full, slices);
  else writeManifest(derivation, slices, lane);
  return 0;
}

/** The plan, for the judge of this job alone: `collect` reads it, bound to this checkout, and derives none. */
function announce(derivation: Derivation, full: readonly Lot[], slices: readonly HostedSlice[]): void {
  const { workspace, out } = derivation.job;
  workspace.write(PLAN, jsonText({ ...derivation.binding, full, slices }));
  workspace.write(ANNOUNCEMENT, `[${slices.map((_, index) => index + 1).join(',')}]\n`);
  out.write(`plan hébergé : ${slices.length} lot(s) -> ${ANNOUNCEMENT}\n`);
}

/** The manifest of lane `lane`, from the plan this job derived. */
function writeManifest(derivation: Derivation, slices: readonly HostedSlice[], lane: number): void {
  const slice = slices[lane - 1];
  if (slice === undefined) throw new Error(`lot ${lane} hors du plan re-dérivé (${slices.length} lot(s))`);
  derivation.job.workspace.write('reports/' + MANIFEST, derivation.manifestText(lane, slice));
  derivation.job.out.write(
    `lot ${lane} : ${slice.lots.length} fichier(s), ${slice.patterns.length} plage(s)\n`,
  );
}
