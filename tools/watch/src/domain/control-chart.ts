// The control chart (journal, §406): the mean and the standard deviation of a rolling baseline, and the zone tests of
// the Western Electric rules. No model, no clock, no network: the same points give the same reading.
//
// source: Western Electric Company, Statistical Quality Control Handbook, 1956, zone tests; as stated by
// NIST/SEMATECH e-Handbook of Statistical Methods, 6.3.2, "WECO rules" (docs/design/journal/406.md gives what was read).
import { dayAfter, SIGMA_TIERS, type SigmaTier } from './bands.js';
import { rateOf, type Point } from './gate-runs.js';

/**
 * `count` of the last `among` points above `sigma` standard deviations, the latest among them. The four zone tests
 * keep the numbers of their source. The last two place the latest point in its band. Only the upper side is read: a
 * failure rate that falls is an improvement.
 */
const SIGNALS = [
  { name: '1-beyond-3-sigma', sigma: 3, count: 1, among: 1, tier: '3sigma' },
  { name: '2-of-3-beyond-2-sigma', sigma: 2, count: 2, among: 3, tier: '2sigma' },
  { name: '4-of-5-beyond-1-sigma', sigma: 1, count: 4, among: 5, tier: '2sigma' },
  { name: '8-above-centre', sigma: 0, count: 8, among: 8, tier: '2sigma' },
  { name: 'latest-beyond-2-sigma', sigma: 2, count: 1, among: 1, tier: '2sigma' },
  { name: 'latest-beyond-1-sigma', sigma: 1, count: 1, among: 1, tier: '1sigma' },
] as const;
export type Signal = (typeof SIGNALS)[number]['name'];

export type Reading = { readonly point: Point; readonly baselinePoints: number } & (
  | { readonly kind: 'insufficient-history' }
  /** Every point of the baseline is equal: no distance can be measured. `departed` says the rate is above it. */
  | { readonly kind: 'flat-baseline'; readonly mean: number; readonly departed: boolean }
  | {
      readonly kind: 'measured';
      readonly mean: number;
      readonly deviation: number;
      readonly distance: number;
      readonly signals: readonly Signal[];
      readonly tier?: SigmaTier;
    }
);

function baselineOf(rates: readonly number[]): { mean: number; deviation: number } {
  const mean = rates.reduce((sum, rate) => sum + rate, 0) / rates.length;
  const squares = rates.reduce((sum, rate) => sum + (rate - mean) ** 2, 0);
  // The deviation of a sample (n - 1): the baseline is a sample of what the gate does, not all of it.
  return { mean, deviation: Math.sqrt(squares / (rates.length - 1)) };
}

/** Each point against the days before it: the point is never part of its own baseline. */
export function readChart(points: readonly Point[], baselineDays: number, minimumPoints: number): Reading[] {
  const distances: (number | undefined)[] = [];
  return points.map((point): Reading => {
    const from = dayAfter(point.day, -baselineDays);
    const rates = points.filter(({ day }) => day >= from && day < point.day).map(rateOf);
    const common = { point, baselinePoints: rates.length };
    const rate = rateOf(point);
    if (rates.length < minimumPoints) {
      distances.push(undefined);
      return { ...common, kind: 'insufficient-history' };
    }
    if (rates.every((other) => other === rates[0])) {
      distances.push(undefined);
      const mean = rates[0]!;
      return { ...common, kind: 'flat-baseline', mean, departed: rate > mean };
    }
    const { mean, deviation } = baselineOf(rates);
    const distance = (rate - mean) / deviation;
    distances.push(distance);
    const above = (value: number | undefined, sigma: number) => value !== undefined && value > sigma;
    const signals = SIGNALS.filter(
      ({ sigma, count, among }) =>
        above(distance, sigma) &&
        distances.slice(-among).filter((value) => above(value, sigma)).length >= count,
    );
    const tier = SIGMA_TIERS.findLast((name) => signals.some((signal) => signal.tier === name));
    return {
      ...common,
      kind: 'measured',
      mean,
      deviation,
      distance,
      signals: signals.map(({ name }) => name),
      tier,
    };
  });
}
