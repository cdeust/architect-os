// The admission policy, as decoded from tools/runtime/admission.json (the decoder is
// src/infrastructure/policy-file.ts): the bound of each output channel of a session, how long what runs leave is kept;
// and the closed list of the environments a marker may name.
import type { Retention } from '#runtime/domain/retention.js';

/** The environments a marker may name. In `volume-workstation` the home of the command is inside its run. */
export const VOLUME_WORKSTATION = 'volume-workstation';
export const ENVIRONMENTS = ['workstation', 'hosted-runner', 'server', VOLUME_WORKSTATION] as const;
export type EnvironmentName = (typeof ENVIRONMENTS)[number];

/** The one policy version this code reads. */
export const POLICY_VERSION = 3;

/** The status of a value of the policy: an operating choice until step 4 measures the peaks. */
export type PolicyStatus = 'provisional';

/**
 * The bound of each output channel a host captures of a session, stdout and stderr each, in bytes once the secrets
 * are masked (docs/design/orchestration-fable-5-2.md §14, « Borne de ce que l'hôte capture »). It travels in the
 * receipt, where `packages/sandbox` reads the bound the run was admitted with.
 */
export interface OutputBound {
  readonly maxBytesPerChannel: bigint;
  readonly status: PolicyStatus;
  readonly basis: string;
  readonly review: string;
}

/** How long what runs leave is kept (src/domain/retention.ts), with why. */
export interface RetentionPolicy extends Retention {
  readonly status: PolicyStatus;
  readonly basis: string;
  readonly review: string;
}

export interface AdmissionPolicy {
  readonly version: typeof POLICY_VERSION;
  readonly outputs: OutputBound;
  readonly retention: RetentionPolicy;
}

/** The environment a marker names, or none for a name outside the closed list. */
export const environmentOf = (name: string): EnvironmentName | undefined =>
  ENVIRONMENTS.find((environment) => environment === name);
