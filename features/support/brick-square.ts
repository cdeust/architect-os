import { IN_W, LEFT, WHITE, box, text } from './card-kit.js';
import { PAPER, PAPER_LOOK } from './paper-kit.js';
import type { Status } from './svg-kit.js';

// A brick as the views made of cards draw it: one square, in the look of its status, and the row of the legend that says
// what each square means.

/** A square, the step from one to the next, and from a row of squares to the row under it. */
export const SQUARE = { w: 20, h: 22, step: 29, row: 32 };
/** The squares a line of a card holds. */
export const PER_LINE = Math.floor((IN_W + SQUARE.step - SQUARE.w) / SQUARE.step);

/** What the legend of a view says of each square, in the order it says them. */
const SQUARE_WORDS: Record<Status, string> = {
  ready: 'on main, with its scenarios',
  gap: 'the practice asks for it, not shown to work yet',
  next: 'decided, on the roadmap',
  'n/a': 'does not apply, left out of the ready count',
};

export function brickSquare(x: number, y: number, status: Status): string {
  const { stroke, dash } = PAPER_LOOK[status];
  return box(x, y, SQUARE.w, SQUARE.h, 5, status === 'next' ? WHITE : stroke, {
    stroke,
    width: 2,
    ...(dash ? { dash } : {}),
  });
}

/** Where the words of a legend start, after the square and the word of the mark. */
const WORDS_X = LEFT + 104;
const legendWords = (y: number, words: string) => text(WORDS_X, y + 17, 'brick-text', words, PAPER.text);

/** The square of a mark at the left edge, its word and what it means. */
export const legendRow = (y: number, status: Status, words = SQUARE_WORDS[status]): string[] => [
  brickSquare(LEFT + 1, y, status),
  text(LEFT + 34, y + 17, 'badge', status, PAPER_LOOK[status].word),
  legendWords(y, words),
];
