// A breach of the bands and the budget of its diagnosis (journal, §406). A breach is the first day of an episode at
// its tier: its identifier is a function of the history, so two runs name one breach alike and it is diagnosed once.
import type { Bands, Metric, SigmaTier } from './bands.js';
import type { Reading } from './control-chart.js';

export type Measured = Extract<Reading, { kind: 'measured' }>;
export interface Breach {
  readonly id: string;
  readonly tier: '2sigma' | '3sigma';
  readonly reading: Measured;
}

const tierOf = (reading: Reading | undefined): SigmaTier | undefined =>
  reading?.kind === 'measured' ? reading.tier : undefined;

/**
 * The breaches that opened from the day `from` on, the highest tier first, then the oldest. A day that enters 3 sigma
 * opens one, whatever came before it. A day that enters 2 sigma from below opens one; coming down from 3 does not.
 */
export function breachesOf(metric: string, readings: readonly Reading[], from: string): Breach[] {
  const found: Breach[] = [];
  readings.forEach((reading, index) => {
    const before = tierOf(readings[index - 1]);
    const tier = tierOf(reading);
    const opens = tier === '3sigma' ? before !== '3sigma' : before !== '2sigma' && before !== '3sigma';
    if (reading.kind !== 'measured' || (tier !== '2sigma' && tier !== '3sigma') || !opens) return;
    if (reading.point.day < from) return;
    found.push({ id: `${metric}-${reading.point.day}-${tier}`, tier, reading });
  });
  return [...found.filter(({ tier }) => tier === '3sigma'), ...found.filter(({ tier }) => tier === '2sigma')];
}

/** One call of the model that a run of the workflow made, read from the jobs GitHub kept. */
export interface Invocation {
  readonly breach: string;
  readonly run: string;
  readonly attempt: number;
  /** Whether the same run then held the intent in the queue. */
  readonly held: boolean;
}

export type Choice =
  | { readonly kind: 'diagnose'; readonly breach: Breach }
  | { readonly kind: 'nothing-due' }
  | { readonly kind: 'budget-spent'; readonly breach: Breach };

/** The one breach this run may send to the model: not yet held, not tried too often, within the budget. */
export function choose(
  breaches: readonly Breach[],
  invocations: readonly Invocation[],
  bands: Bands,
  { perBreach, perLookBack }: Metric['diagnoses'],
): Choice {
  const open = breaches.filter(
    ({ id, tier }) =>
      bands.tiers[tier].action !== 'log' && !invocations.some((call) => call.breach === id && call.held),
  );
  const tries = (id: string) => invocations.filter((call) => call.breach === id).length;
  const due = open.find(({ id }) => tries(id) < perBreach);
  if (due !== undefined && invocations.length < perLookBack) return { kind: 'diagnose', breach: due };
  const waiting = due ?? open[0];
  return waiting === undefined ? { kind: 'nothing-due' } : { kind: 'budget-spent', breach: waiting };
}
