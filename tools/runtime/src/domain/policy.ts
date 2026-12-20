// The admission policy, as decoded from tools/runtime/admission.json (the decoder is
// src/infrastructure/policy-file.ts). Three named environments, each with two floors in bytes; the bound of each output
// channel of a session; how long what runs leave is kept.
import type { Retention } from '#runtime/domain/retention.js';

/** The reserve names in the policy file. A volume workstation shares the workstation reserve. */
export const ENVIRONMENTS = ['workstation', 'hosted-runner', 'server'] as const;
export type EnvironmentName = (typeof ENVIRONMENTS)[number];

export const VOLUME_WORKSTATION = 'volume-workstation';
export type RuntimeProfile = EnvironmentName | typeof VOLUME_WORKSTATION;

/** The one policy version this code reads. */
export const POLICY_VERSION = 2;

/** The status of a reserve: every reserve is an operating choice until step 4 measures the peaks. */
export type ReserveStatus = 'provisional';

export interface Reserve {
  /** Available bytes on the filesystem of the root must be strictly above this. */
  readonly rootFloorBytes: bigint;
  /** Available bytes on the filesystem of the home used by the command must be strictly above this. */
  readonly homeFloorBytes: bigint;
  readonly status: ReserveStatus;
  readonly basis: string;
  readonly review: string;
}

/**
 * The bound of each output channel a host captures of a session, stdout and stderr each, in bytes once the secrets
 * are masked (docs/design/orchestration-fable-5-2.md §14, « Borne de ce que l'hôte capture »). It travels in the
 * receipt, where `packages/sandbox` reads the bound the run was admitted with.
 */
export interface OutputBound {
  readonly maxBytesPerChannel: bigint;
  readonly status: ReserveStatus;
  readonly basis: string;
  readonly review: string;
}

/** How long what runs leave is kept (src/domain/retention.ts), with why. */
export interface RetentionPolicy extends Retention {
  readonly status: ReserveStatus;
  readonly basis: string;
  readonly review: string;
}

export interface AdmissionPolicy {
  readonly version: typeof POLICY_VERSION;
  readonly environments: Readonly<Record<EnvironmentName, Reserve>>;
  readonly outputs: OutputBound;
  readonly retention: RetentionPolicy;
}

/** The reserve of a name read from a marker; a name outside the closed list has none. */
export function reserveOf(
  policy: AdmissionPolicy,
  name: string,
): { name: RuntimeProfile; reserve: Reserve } | undefined {
  if (name === VOLUME_WORKSTATION) return { name, reserve: policy.environments.workstation };
  const known = ENVIRONMENTS.find((environment) => environment === name);
  return known === undefined ? undefined : { name: known, reserve: policy.environments[known] };
}
