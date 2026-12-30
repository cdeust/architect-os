import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { AXIS, IN, IN_W, LEFT, WIDTH, box, disc, line, text, type Pen } from './card-kit.js';
import { figureDefects } from './figure-check.js';
import { PAPER, PORTRAIT, paperHead, round, wrapRole, type PaperRole, type Scale } from './paper-kit.js';

// What the views made of numbered cards share around the cards of card-kit.ts (journals §413 and §414): how a text
// takes its room, how pieces stand on each other, the opening of a view, the place of its cards, and the file it is
// written to.

/** The room between two cards. */
export const GAP = 30;
/** From one line of running text to the next, in a scale. */
const leadOf = (scale: Scale) => Math.round(1.4 * scale['brick-text'].size);
/** From one line of running text to the next, in the scale PORTRAIT. */
export const LEAD = leadOf(PORTRAIT);

/** Wraps a text for its room, or says by name that one of its words does not fit. */
export type Wrap = (content: string, room: number, role: PaperRole) => string[];

/** The wrap of the texts of `file`; a word wider than its room goes to `reasons`. */
export function wrapper(file: string, reasons: string[], scale: Scale = PORTRAIT): Wrap {
  return (content, room, role) => {
    const lines = wrapRole(content, room, role, scale);
    if (!lines) reasons.push(`${file}: a word of "${content}" does not fit its room`);
    return lines ?? [];
  };
}

/** A piece of a card or of a view: how much room it takes, and its lines from the top it is given. */
export interface Piece {
  height: number;
  draw(y: number, pen: Pen): void;
}

export const heightOf = (pieces: readonly Piece[]) => pieces.reduce((sum, piece) => sum + piece.height, 0);

/** Draws each piece under the one before it, from `y`. */
export function stack(y: number, pieces: readonly Piece[], pen: Pen): void {
  let at = y;
  for (const piece of pieces) {
    piece.draw(at, pen);
    at += piece.height;
  }
}

/**
 * How a view opens: its kicker, its title over the accent rule, and what it says in a sentence or two. A title or a
 * sentence given in parts starts a line with each of them.
 */
export function opening(
  kicker: string,
  title: string | readonly string[],
  subtitle: string | readonly string[],
  wrap: Wrap,
  scale: Scale = PORTRAIT,
): Piece {
  const wrapped = (parts: string | readonly string[], role: PaperRole) =>
    [parts].flat().flatMap((part) => wrap(part, WIDTH - 2 * LEFT, role));
  const titles = wrapped(title, 'diagram-title');
  const lead = wrapped(subtitle, 'brick-text');
  const ruled = 82 + 56 * titles.length;
  const next = leadOf(scale);
  const said = (y: number, role: PaperRole, content: string, fill: string) =>
    text(LEFT, y, role, content, fill, undefined, scale);
  return {
    height: ruled + 42 + next * lead.length,
    draw(_, pen) {
      pen(said(52, 'label', kicker, PAPER.quiet));
      titles.forEach((l, i) => pen(said(112 + 56 * i, 'diagram-title', l, PAPER.title)));
      pen(line(`M${LEFT} ${ruled}H170`, PAPER.accent), disc(178, ruled, 4.5, PAPER.accent));
      lead.forEach((l, i) => pen(said(ruled + 42 + next * i, 'brick-text', l, PAPER.text)));
    },
  };
}

/** A card drawn from its own top: its height, and the block of its lines. */
export interface Block {
  height: number;
  lines: string[];
}

/** A block at its place. The place has a line of its own: a change of what stands above leaves the block as it was. */
export const placed = (y: number, block: Block): string[] => [
  `<g transform="translate(0 ${round(y)})">`,
  ...block.lines,
  '</g>',
];

/** From one line of the title of a card to the next. */
const TITLE = 38;
/** The room of the tag and of the first line of the title of a card: where its first piece starts. */
export const BODY = 118;

/** The title of a card: its first line, which cardLines draws, and a piece for the lines under it. */
export function titled(name: string, wrap: Wrap, scale: Scale = PORTRAIT): { first: string; rest: Piece } {
  const [first = '', ...more] = wrap(name, IN_W - 2, 'section-title');
  return {
    first,
    rest: {
      height: TITLE * more.length,
      draw: (y, pen) =>
        more.forEach((l, i) =>
          pen(text(IN + 2, y + 4 + TITLE * i, 'section-title', l, PAPER.title, undefined, scale)),
        ),
    },
  };
}

/** What a card says in plain words, in lines of running text, with the room under them. */
export function prose(content: string, room: number, wrap: Wrap, scale: Scale = PORTRAIT): Piece {
  const lines = wrap(content, room, 'brick-text');
  const next = leadOf(scale);
  return {
    height: next * lines.length + 14,
    draw: (y, pen) =>
      lines.forEach((l, i) => pen(text(IN + 2, y + next * i, 'brick-text', l, PAPER.text, undefined, scale))),
  };
}

/** The axis of the host behind the numbers of the cards, from the tops of the first and of the last. */
export const axis = (first: number, last: number): string =>
  box(AXIS - 19, first - 14, 38, last + 30 - (first - 14), 19, PAPER.groundDeep);

/** The cards of a view one under the other from `top`, behind them their axis, and where the last one ends. */
export function column(top: number, cards: readonly Block[]): { lines: string[]; end: number } {
  const tops: number[] = [];
  let y = top;
  for (const card of cards) {
    tops.push(y);
    y += card.height + GAP;
  }
  return {
    lines: [
      // Every measure the places come from, on one line, so that two changes of a height conflict (journal §410).
      `<!-- the first card stands at ${top}, the cards are ${cards.map((c) => c.height).join(', ')} tall -->`,
      axis(top, tops.at(-1)!),
      ...cards.flatMap((card, i) => placed(tops[i]!, card)),
    ],
    end: y,
  };
}

/** The whole view of `file` from its `lines`; what a reader would see go wrong in it goes to `reasons`. */
export function viewOf(
  file: string,
  said: { title: string; desc: string },
  height: number,
  lines: readonly string[],
  reasons: string[],
  scale: Scale = PORTRAIT,
): string {
  // The head declares the roles the view draws and no other, as the static reading asks.
  const drawn = lines.join('\n');
  const roles = Object.entries(scale).filter(([role]) => drawn.includes(`data-type-role="${role}"`));
  const head = paperHead(WIDTH, height, said.title, said.desc, Object.fromEntries(roles));
  const svg = [...head, drawn, '</svg>', ''].join('\n');
  reasons.push(...figureDefects(svg, scale).map((d) => `${file}: ${d}`));
  return svg;
}

/** Writes `next` to `path` under `root` whole, only if it differs, and says whether it wrote. */
export function writeIfChanged(root: string, path: string, next: string): boolean {
  const file = join(root, path);
  let current: string | undefined;
  try {
    current = readFileSync(file, 'utf8');
  } catch {
    current = undefined;
  }
  if (next === current) return false;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, next);
  return true;
}
