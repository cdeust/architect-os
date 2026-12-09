// The description of a delivery target, as an operator writes it on the host for a repository
// (docs/design/journal/152-la-cible-d-une-livraison.md): the reading every caller but one uses. Its schema holds no
// gate command (`TARGET_GATE_OUTSIDE_LAUNCHER`): a gate is a program the delivery runs on the host, outside any sandbox,
// and only the description the commit of the launcher records may declare one. That other reading,
// `launcher-delivery-target.ts`, is importable in production by the reader of the launcher's object store alone
// (.dependency-cruiser.cjs, `launcher-delivery-target-only-from-the-launcher-reader`).
import { parseLauncherDeliveryTarget } from './launcher-delivery-target.js';

export {
  parseHostDeliveryTarget as parseDeliveryTarget,
  type DeliveryTarget,
  type HostDeliveryTarget,
} from './launcher-delivery-target.js';

/**
 * The remote and the destination a target description names, whichever of its two readings admitted it: what the Step
 * needs to find the destination commit of an admitted target (git-destination-tree.ts). Nothing else of the description
 * leaves this function, and never a gate command.
 */
export function parseTargetRefs(
  raw: unknown,
): { ok: true; remote: string; destination: string } | { ok: false; reason: string } {
  const parsed = parseLauncherDeliveryTarget(raw);
  if (!parsed.ok) return parsed;
  const { remote, destination } = parsed.target;
  return { ok: true, remote, destination };
}

/** What admission binds from the launcher's own committed target description: never its gate command. */
export interface AdmittedTargetMetadata {
  readonly repository: string;
  readonly destination: string;
  readonly checks: readonly string[] | 'none';
}

/**
 * Validates the launcher's own committed target description for admission without ever exposing a gate command.
 * Callers must only invoke this when the file has been verified to match the launcher's committed target blob.
 */
export function parseLauncherTargetForAdmission(
  raw: unknown,
): { ok: true; target: AdmittedTargetMetadata } | { ok: false; reason: string } {
  const parsed = parseLauncherDeliveryTarget(raw);
  if (!parsed.ok) return parsed;
  const { repository, destination, requires } = parsed.target;
  return { ok: true, target: { repository, destination, checks: requires.step.checks } };
}
