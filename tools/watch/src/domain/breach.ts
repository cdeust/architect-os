// A breach of the bands and the budget of its diagnosis (journal, §406). A breach is the first day of an episode at
// its tier: its identifier is a function of the history, so two runs name one breach alike and it is diagnosed once.
import { SIGMA_TIERS, type AskingBand, type Bands, type Metric, type SigmaTier } from './bands.js';
import type { Reading } from './control-chart.js';

export interface Breach {
  readonly id: string;
  readonly tier: '2sigma' | '3sigma';
  readonly reading: Reading;
}

/** The place of a tier, from the lowest; below them all when there is none. */
const rankOf = (tier: SigmaTier | undefined): number => SIGMA_TIERS.findIndex((name) => name === tier);

/**
 * The breaches that opened from the day `from` on, the highest tier first, then the oldest. A day opens a breach of
 * its tier when the reading before it was below that tier: staying, or coming down from 3 sigma to 2, opens none.
 */
export function breachesOf(metric: string, readings: readonly Reading[], from: string): Breach[] {
  const opened = (tier: Breach['tier']): Breach[] =>
    readings
      .filter(
        (reading, index) =>
          reading.tier === tier &&
          rankOf(readings[index - 1]?.tier) < rankOf(tier) &&
          reading.point.day >= from,
      )
      .map((reading) => ({ id: `${metric}-${reading.point.day}-${tier}`, tier, reading }));
  return [...opened('3sigma'), ...opened('2sigma')];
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
  | { readonly kind: 'diagnose'; readonly breach: Breach; readonly band: AskingBand }
  | { readonly kind: 'nothing-due' }
  | { readonly kind: 'budget-spent'; readonly breach: Breach };

/** The one breach this run may send to the model: not yet held, not tried too often, within the budget. */
export function choose(
  breaches: readonly Breach[],
  invocations: readonly Invocation[],
  bands: Bands,
  { perBreach, perLookBack }: Metric['diagnoses'],
): Choice {
  const open = breaches.flatMap((breach) => {
    const band = bands.tiers[breach.tier];
    const held = invocations.some((call) => call.breach === breach.id && call.held);
    return band.action === 'log' || held ? [] : [{ breach, band }];
  });
  const tries = (id: string) => invocations.filter((call) => call.breach === id).length;
  const due = open.find(({ breach }) => tries(breach.id) < perBreach);
  if (due !== undefined && invocations.length < perLookBack) return { kind: 'diagnose', ...due };
  const waiting = due ?? open[0];
  return waiting === undefined ? { kind: 'nothing-due' } : { kind: 'budget-spent', breach: waiting.breach };
}
