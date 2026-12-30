import { PAPER, PORTRAIT, measure, round, say, type PaperRole, type Point, type Scale } from './paper-kit.js';

// The pieces of the views drawn for a phone (journals §409 and §410): 720 units wide, in the scale PORTRAIT unless a view
// names another, an axis on the left and one card per claim at its right, what stops each card in a strip at its foot. A doubled
// outline is a room nothing gets out of. figure-check.ts reads what these pieces draw.

export const WIDTH = 720;
export const LEFT = 32;
/** The axis of the host, on the left, and the cards of the stations at its right. */
export const AXIS = 58;
export const CARD = 122;
export const CARD_W = 574;
export const IN = CARD + 24;
export const IN_W = CARD_W - 48;
export const RIGHT = IN + IN_W;
export const WHITE = '#ffffff';

export type Pen = (...lines: string[]) => void;

export const text = (
  x: number,
  y: number,
  role: PaperRole,
  content: string,
  fill: string,
  anchor?: 'middle' | 'end',
  scale: Scale = PORTRAIT,
) => say(x, y, role, content, { fill, ...(anchor ? { anchor } : {}) }, scale);
export const width = (content: string, role: PaperRole, scale: Scale = PORTRAIT) =>
  measure(content, role, scale) ?? 0;

export interface Outline {
  stroke?: string;
  width?: number;
  dash?: string;
}
export const box = (x: number, y: number, w: number, h: number, r: number, fill: string, o: Outline = {}) =>
  `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" rx="${r}" fill="${fill}"` +
  (o.stroke ? ` stroke="${o.stroke}" stroke-width="${o.width ?? 1.5}"` : '') +
  (o.dash ? ` stroke-dasharray="${o.dash}"` : '') +
  '/>';
export const disc = (x: number, y: number, r: number, fill: string, stroke?: string, w = 3) =>
  `<circle cx="${round(x)}" cy="${round(y)}" r="${r}" fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="${w}"` : ''}/>`;
export const line = (d: string, stroke: string, w = 3) =>
  `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
export const shape = (d: string, fill: string) => `<path d="${d}" fill="${fill}"/>`;

/** The path of straight segments through `points`. */
export const through = (...points: Point[]) =>
  points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${round(x)} ${round(y)}`).join('');

/** An arrow across, from `x1` to `x2`. */
export const arrow = (x1: number, x2: number, y: number, ink: string): string[] => {
  const d = x2 > x1 ? 1 : -1;
  return [
    line(through([x1, y], [x2 - 2 * d, y]), ink),
    line(through([x2 - 11 * d, y - 9], [x2, y], [x2 - 11 * d, y + 9]), ink),
  ];
};
export const tick = (x: number, y: number, ink: string, w = 3) =>
  line(through([x - 6, y], [x - 2, y + 5], [x + 6, y - 5]), ink, w);
export const seal = (x: number, y: number) => [disc(x, y, 15, PAPER.ready, PAPER.sheet), tick(x, y, WHITE)];
export const person = (x: number, y: number, s: number, ink: string) => [
  disc(x, y - 8 * s, 8 * s, ink),
  shape(
    `M${round(x - 14 * s)} ${round(y + 15 * s)}C${round(x - 14 * s)} ${round(y - 2 * s)} ${round(x + 14 * s)} ${round(y - 2 * s)} ${round(x + 14 * s)} ${round(y + 15 * s)}Z`,
    ink,
  ),
];

/** The strip under a station: what stops it. */
export function stops(y: number, what: string, scale: Scale = PORTRAIT): string[] {
  const [x, m] = [IN + 24, y + 22];
  return [
    box(IN, y, IN_W, 44, 10, PAPER.gapWash),
    shape(
      `${through([x - 5, m - 12], [x + 5, m - 12], [x + 12, m - 5], [x + 12, m + 5], [x + 5, m + 12], [x - 5, m + 12], [x - 12, m + 5], [x - 12, m - 5])}Z`,
      PAPER.gap,
    ),
    line(through([x - 5, m], [x + 5, m]), WHITE),
    text(IN + 48, y + 29, 'legend', 'Stops if', PAPER.gap, undefined, scale),
    text(
      IN + 56 + width('Stops if', 'legend', scale),
      y + 29,
      'brick-text',
      what,
      PAPER.text,
      undefined,
      scale,
    ),
  ];
}

/** What a card says of itself: its tag, its claim, and what stops the way it shows. */
export interface Said {
  tag: string;
  title: string;
  /** Empty when nothing stops it: the card then has no strip. */
  stop: string;
}

/** What a card shows between its title and its strip, from `y`, the top of the card. */
export interface Body {
  height: number;
  ink: string;
  sheet: string;
  /** The station answers the host: a second arrow goes back to the axis. */
  answers?: true;
  /** The host checks the digest of Codebase before this station. */
  sealed?: true;
  draw(y: number, pen: Pen): void;
}

/** The lines of a card inside its group: its sheet, its number on the axis, its tag, its title, its body, its strip. */
export function cardLines(y: number, number: number, s: Said, b: Body, scale: Scale = PORTRAIT): string[] {
  const foot = y + b.height;
  const lines = [
    box(CARD + 3, y + 7, CARD_W, b.height, 22, PAPER.shadow),
    box(CARD, y, CARD_W, b.height, 22, b.sheet, { stroke: PAPER.hair }),
    disc(AXIS, y + 44, 25, PAPER.sheet, b.ink, 3.5),
    // Two digits of the serif would run on the disc.
    text(AXIS, y + 52, number > 9 ? 'legend' : 'brick-name', String(number), b.ink, 'middle', scale),
    ...arrow(AXIS + 30, CARD - 5, y + 44, b.ink),
    ...(b.answers ? arrow(CARD - 5, AXIS + 20, foot - 40, b.ink) : []),
    ...(b.sealed ? seal(AXIS, y + 92) : []),
    text(IN + 2, y + 42, 'badge', s.tag, b.ink, undefined, scale),
    text(IN + 2, y + 84, 'section-title', s.title, PAPER.title, undefined, scale),
  ];
  b.draw(y, (...more) => lines.push(...more));
  return s.stop === '' ? lines : [...lines, ...stops(foot - 58, s.stop, scale)];
}
