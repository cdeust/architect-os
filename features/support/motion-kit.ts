import { AXIS, CARD } from './card-kit.js';
import { PAPER } from './paper-kit.js';

// The moving marks of the views drawn on cards: one dot that goes down between the numbers and the cards and turns into
// each card, and one along each gap of a flow or along a track. None passes over a text at any moment, which
// motion-check.ts reads in each drawing (journal §447).

/** Halfway between the edge of the numbers and that of the cards: the dot on it touches neither. */
const LANE = Math.round((AXIS + 25 + CARD) / 2);
/** The height of the number of a card under its top. */
const NUMBER = 44;

export const loop = (attributes: string, dur: number) =>
  `<animate ${attributes} calcMode="linear" dur="${dur}s" repeatCount="indefinite"/>`;

/** The way of the request from the height `from`, down the lane and into each card at its number. */
export const downTheCards = (from: number, tops: readonly number[]) =>
  `M${LANE} ${from}${tops.map((y) => `V${y + NUMBER}H${CARD}H${LANE}`).join('')}`;

/** The moments of a cycle, each with a value, as the two lists SMIL reads; two at one moment with one value are one. */
function timed(stops: readonly (readonly [number, number])[]) {
  const kept = stops.filter(
    ([at, value], i) => i === 0 || at !== stops[i - 1]![0] || value !== stops[i - 1]![1],
  );
  const list = (k: 0 | 1) => kept.map((stop) => Number(stop[k].toFixed(3))).join(';');
  return { values: list(1), keyTimes: list(0) };
}

/**
 * A dot of radius `r` that goes along `path` in the turn `turn` of the `turns` of a cycle of `dur` seconds, and is not seen
 * in the others. It appears and goes over the share `fade` of its turn.
 */
export function dot(r: number, path: string, dur: number, fade: number, turn = 0, turns = 1): string {
  const [from, to] = [turn / turns, (turn + 1) / turns];
  const { values, keyTimes } = timed([
    [0, 0],
    [from, 0],
    [from + fade / turns, 1],
    [to - fade / turns, 1],
    [to, 0],
    [1, 0],
  ]);
  const along = timed([
    [0, 0],
    [from, 0],
    [to, 1],
    [1, 1],
  ]);
  const when = turns === 1 ? '' : ` keyPoints="${along.values}" keyTimes="${along.keyTimes}"`;
  return (
    `<g><circle cx="0" cy="0" r="${r}" fill="${PAPER.accent}" stroke="${PAPER.sheet}" stroke-width="3" opacity="0">` +
    `${loop(`attributeName="opacity" values="${values}" keyTimes="${keyTimes}"`, dur)}</circle>` +
    `<animateMotion path="${path}"${when} calcMode="linear" dur="${dur}s" repeatCount="indefinite"/></g>`
  );
}
