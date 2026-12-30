// What a run of the delivery is asked, and how it stops: shared by the delivery to the repository of the target
// (deliver.ts) and the one from a fork (deliver-from-fork.ts).
import type { DeliverConfig } from '../domain/config.js';
import type { Phase, Reason } from '../domain/ports.js';

/** The time between two questions the delivery asks the forge (`tools/deliver/deliver.json`). */
export type Pace = Pick<DeliverConfig, 'pollSeconds'>;

export interface DeliverOptions {
  readonly name: string;
  readonly until: 'end' | 'ci';
  /** A local delivery can hold its PR for the owner's decision; it grants no hosted authority. */
  readonly draft?: true;
  /** Verified by the protected Build job. The workstation command has no such option. */
  readonly hosted?: {
    readonly run: number;
    readonly attempt: number;
    /** The Step the branches and the title name; `name` is its accepted pass. */
    readonly step: string;
    /** The commit the first pass started from. */
    readonly start: string;
  };
  /** SHA-256 of the target description bytes applied by this delivery. */
  readonly targetSha256: string;
}

/** A run stopped by a precondition: nothing was done, nothing is logged. */
export interface Refusal {
  outcome: 'stopped';
  phase: 'préalables';
  reason: Reason;
}

/** A phase that failed. */
export interface Stop {
  phase: Phase;
  reason: Reason;
}
