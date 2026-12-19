import { admitFullPass, type Refusal } from '../domain/full-pass.js';
import {
  FULL_THROUGHPUT,
  HOSTED_COSTS,
  HOSTED_LANES,
  parseLanePolicy,
  parseMutationCosts,
} from './hosted-lots.js';
import { planFullSlices, planHostedSlices, type HostedSlice } from './hosted-lots.js';
import { parseThroughput } from './full-throughput.js';
import { ANNOUNCEMENT, MANIFEST, PLAN, type Derivation } from './hosted-job.js';
import { leaveRefusal } from './hosted-refusal.js';
import { jsonText } from './json.js';
import type { Lot } from './mutation-lot-proof.js';
import { mutationCatalog } from './mutation-catalog.js';
import { sha256 } from './replay.js';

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
 * The lanes of the full pass, from its measured throughput, only when their plan is estimated to end within the hour
 * (domain/full-pass.ts); otherwise the refusal by its estimate, with the digest of the throughput that decided it. A
 * run of the whole suite is estimated on the scenarios of the mutation profile of the checkout.
 */
async function fullSlices(
  derivation: Derivation,
  lots: readonly Lot[],
): Promise<{ readonly slices: HostedSlice[] } | (Refusal & { readonly throughput: string })> {
  const { root } = derivation.job;
  const text = derivation.read(FULL_THROUGHPUT);
  const throughput = parseThroughput(text);
  if ('failure' in throughput) throw new Error(FULL_THROUGHPUT + ' : ' + throughput.failure);
  const scenarios = (await mutationCatalog(root)).size;
  const { slices, loads } = planFullSlices({
    lots,
    canary: derivation.canary.file,
    throughput,
    scenarios,
    root,
  });
  const admitted = admitFullPass(throughput, scenarios, loads);
  return 'failure' in admitted ? { ...admitted, throughput: sha256(text) } : { slices };
}

/**
 * `lanes` (`planning`) or `inventory` of lane `lane`: the one derivation of the whole plan in a job, the inventory of
 * the perimeter, then its lanes. Only the plan names a refusal of the full pass and leaves it for the judge; every
 * other command refuses the pass by name.
 */
export async function planCommand(derivation: Derivation, planning: boolean, lane: number): Promise<number> {
  const { job, canary } = derivation;
  const full = await job.inventory(job.root, derivation.perimeter, canary.file, derivation.readSource);
  const plan = derivation.fullPass
    ? await fullSlices(derivation, full)
    : { slices: changeSlices(derivation, full) };
  if ('failure' in plan) {
    if (!planning) throw new Error(plan.failure);
    return leaveRefusal(job, plan);
  }
  const { slices } = plan;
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
