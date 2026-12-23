// A breach of the bands and the choice of the one to diagnose (journal, §406 and §426). A breach is the first day of an episode at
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
  | { readonly kind: 'nothing-due' };

/**
 * The one breach this run sends to the model: of those not yet held, the one asked about the least, then the highest
 * tier, then the oldest. One run a day asks once, and a breach leaves the look-back after `lookBackDays`: the calls end
 * with it, whatever the model answers, and a breach that keeps failing never holds back another.
 */
export function choose(
  breaches: readonly Breach[],
  invocations: readonly Invocation[],
  bands: Bands,
): Choice {
  const tries = ({ id }: Breach) => invocations.filter((call) => call.breach === id).length;
  const open = breaches.flatMap((breach) => {
    const band = bands.tiers[breach.tier];
    const held = invocations.some((call) => call.breach === breach.id && call.held);
    return band.action === 'log' || held ? [] : [{ breach, band }];
  });
  const [due] = open.sort((one, other) => tries(one.breach) - tries(other.breach));
  return due === undefined ? { kind: 'nothing-due' } : { kind: 'diagnose', ...due };
}
