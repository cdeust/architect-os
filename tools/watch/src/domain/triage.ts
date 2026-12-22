// The owner's triage of a finding of the bands (journal, §406): fix now, schedule or dismiss, with its time, in the
// versioned ledger `tools/watch/triage.json`. A fix that shipped names its pull request and the specimen of the eval
// suite that replays the incident, so that the link can be checked.
import { BandsRefusal } from './bands.js';

export const DECISIONS = ['fix', 'schedule', 'dismiss'] as const;
export type Decision = (typeof DECISIONS)[number];

/** What the queue holds beside the intent. */
export interface Finding {
  readonly breach: string;
  readonly tier: '2sigma' | '3sigma';
  readonly breachedAt: string;
  readonly run: string;
  readonly attempt: string;
  readonly heldAt: string;
}

export interface Shipped {
  readonly pullRequest: number;
  /** The specimen of `packages/sandbox/specimens/specimens.json` added for the incident. */
  readonly specimen: string;
  readonly recordedAt: string;
}

export interface Triage extends Finding {
  readonly decision: Decision;
  readonly decidedAt: string;
  readonly reason: string;
  readonly shipped?: Shipped;
}

export function decided(
  ledger: readonly Triage[],
  finding: Finding,
  { decision, reason, decidedAt }: Pick<Triage, 'decision' | 'reason' | 'decidedAt'>,
): Triage[] {
  if (ledger.some(({ breach }) => breach === finding.breach))
    throw new BandsRefusal('TRIAGE_ALREADY_DECIDED', finding.breach);
  return [...ledger, { ...finding, decision, decidedAt, reason }];
}

/** Whether the owner asked for a fix that has not shipped with its eval. */
export const evalOwed = ({ decision, shipped }: Triage): boolean =>
  decision !== 'dismiss' && shipped === undefined;

export function shippedFix(
  ledger: readonly Triage[],
  breach: string,
  shipped: Shipped,
  specimens: readonly string[],
): Triage[] {
  const entry = ledger.find((candidate) => candidate.breach === breach);
  if (entry === undefined) throw new BandsRefusal('TRIAGE_UNKNOWN_BREACH', breach);
  if (!evalOwed(entry)) throw new BandsRefusal('TRIAGE_NO_FIX_OWED', breach);
  const updated = ledger.map((candidate) => (candidate === entry ? { ...entry, shipped } : candidate));
  checkSpecimens(updated, specimens);
  return updated;
}

/** Refuses a ledger whose fix names a specimen the eval suite does not hold. */
export function checkSpecimens(ledger: readonly Triage[], specimens: readonly string[]): void {
  const missing = ledger.find(
    ({ shipped }) => shipped !== undefined && !specimens.includes(shipped.specimen),
  );
  if (missing !== undefined) throw new BandsRefusal('TRIAGE_SPECIMEN_UNKNOWN', missing.breach);
}
