// The description of a delivery target, as an operator writes it on the host for a repository
// (docs/design/journal/152-la-cible-d-une-livraison.md): the reading every caller but one uses. Its schema holds no
// gate command (`TARGET_GATE_OUTSIDE_LAUNCHER`): a gate is a program the delivery runs on the host, outside any sandbox,
// and only the description the commit of the launcher records may declare one. That other reading,
// `launcher-delivery-target.ts`, is importable in production by the reader of the launcher's object store alone
// (.dependency-cruiser.cjs, `launcher-delivery-target-only-from-the-launcher-reader`).
import { parseHostDeliveryTarget, parseLauncherDeliveryTarget } from './launcher-delivery-target.js';

export {
  parseHostDeliveryTarget as parseDeliveryTarget,
  requiredStepChecks,
  type DeliveryTarget,
  type HostDeliveryTarget,
  type RequiredCheck,
} from './launcher-delivery-target.js';
export * from './hosted-target.js';

/**
 * The remote, the destination and the declared skills a target description names, whichever of its two readings
 * admitted it: what the Step needs to find the destination commit of an admitted target and what to read there
 * (git-destination-tree.ts, target-skills.ts). Nothing else of the description leaves this function, and never a gate
 * command.
 */
export function parseTargetRefs(
  raw: unknown,
):
  | { ok: true; remote: string; destination: string; skills: readonly string[] | 'none' }
  | { ok: false; reason: string } {
  const parsed = parseLauncherDeliveryTarget(raw);
  if (!parsed.ok) return parsed;
  const { remote, destination, skills } = parsed.target;
  return { ok: true, remote, destination, skills };
}

/**
 * What the loop on GitHub reads of the description of its repository (docs/design/journal/336.md): the repository, the
 * destination a step branch descends from, the prefix of the work branch of a build, the operators and the application
 * that delivers. The description is the one the default branch commits. The launcher's own is read through the launcher
 * reading, and nothing of its gate is given; one of a `foreign` repository declares none (journal 510).
 */
export function parseLoopTarget(
  raw: unknown,
  foreign: boolean,
):
  | {
      ok: true;
      repository: string;
      destination: string;
      workPrefix: string;
      operators: readonly number[] | 'none';
      identity: 'operator' | { readonly app: string };
      /** How the project is installed before its checks, when it declares it. */
      prepare: { environment: string; commands: string[][] } | undefined;
    }
  | { ok: false; reason: string } {
  const parsed = foreign ? parseHostDeliveryTarget(raw) : parseLauncherDeliveryTarget(raw);
  if (!parsed.ok) return parsed;
  const { repository, destination, workPrefix, operators, requires, prepare } = parsed.target;
  return { ok: true, repository, destination, workPrefix, operators, identity: requires.identity, prepare };
}

/**
 * What a target description asks of the delivery once the step is over, as the report of the step says it (journal,
 * §287): whether a gate of the host must pass, never its command, and the jobs of continuous integration it waits for.
 */
export interface DeliveryDemands {
  readonly gate: 'none' | 'declared';
  readonly ci: 'none' | { readonly workflow: string; readonly jobs: readonly string[] };
}

/** The demands of a description on the delivery, whichever of its two readings admitted it; never a gate command. */
export function parseTargetDemands(
  raw: unknown,
): { ok: true; demands: DeliveryDemands } | { ok: false; reason: string } {
  const parsed = parseLauncherDeliveryTarget(raw);
  if (!parsed.ok) return parsed;
  const { gate, ci } = parsed.target.requires;
  return {
    ok: true,
    demands: {
      gate: gate === 'none' ? 'none' : 'declared',
      ci: ci === 'none' ? 'none' : { workflow: ci.workflow, jobs: ci.jobs },
    },
  };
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
