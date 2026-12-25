import type { Brick } from './architecture-files.js';
import { cardNumbers, type EdgeKind, type Playbook, type PlaybookPractice } from './playbook-file.js';
import { PAPER } from './paper-kit.js';
import { badgeLabel, type Status } from './svg-kit.js';

// What a card of the playbook view says: the coverage of a practice, computed from the bricks that cite it and nothing
// else (journal §226), and its links, computed from the edges of playbook.json. playbook-image.ts draws these words and
// playbook-honesty.ts reads them back from the drawing.

export type Coverage = 'covered' | 'partial' | 'not applicable';

/** What the bricks that cite one practice give it: every word of its card that is not its name, pages or links. */
export interface PracticeCoverage {
  coverage: Coverage;
  ready: number;
  /** The bricks that count: every brick of the practice but the n/a ones. */
  counted: number;
  next: number;
  na: number;
  gaps: string[];
}

export const bricksOf = (p: PlaybookPractice, bricks: readonly Brick[]): Brick[] =>
  bricks.filter((b) => b.practice.name === p.name);

/** The coverage of a practice from its bricks; undefined when no brick cites it. */
export function coverageOf(bricks: readonly Pick<Brick, 'status' | 'gap'>[]): PracticeCoverage | undefined {
  if (bricks.length === 0) return undefined;
  const count = (status: Status) => bricks.filter((b) => b.status === status).length;
  const gaps = [...new Set(bricks.filter((b) => b.status === 'gap').flatMap((b) => b.gap))];
  gaps.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const na = count('n/a');
  const coverage: Coverage =
    count('gap') > 0 ? 'partial' : na === bricks.length ? 'not applicable' : 'covered';
  return { coverage, ready: count('ready'), counted: bricks.length - na, next: count('next'), na, gaps };
}

/** How each coverage is drawn: its word, the wash of its card, its ink, and what stands where a gap would. */
export const COVERAGE_LOOK: Record<Coverage, { word: string; wash: string; ink: string; gapless: string }> = {
  covered: { word: 'COVERED', wash: PAPER.readyWash, ink: PAPER.ready, gapless: 'No gap' },
  partial: { word: 'PARTIAL', wash: PAPER.gapWash, ink: PAPER.gap, gapless: '' },
  'not applicable': {
    word: 'N/A',
    wash: PAPER.naWash,
    ink: PAPER.quiet,
    gapless: 'Does not apply to architect-os',
  },
};

/** The words over a card: a covered practice whose bricks are not all built says at once how many are. */
export function coverageTag(c: PracticeCoverage): string {
  const { word } = COVERAGE_LOOK[c.coverage];
  return c.coverage === 'covered' && c.ready < c.counted
    ? `${word} · ${c.ready} OF ${c.counted} READY`
    : word;
}

/** The count line of a card: how many of its counted bricks are ready, then its next ones and its n/a ones. */
export function countWords(c: PracticeCoverage): string {
  return [
    c.counted === 0 ? '' : `${c.ready} of ${c.counted} ready`,
    c.next === 0 ? '' : `${c.next} next`,
    c.na === 0 ? '' : `${c.na} n/a`,
  ]
    .filter((w) => w !== '')
    .join(' · ');
}

/**
 * How the label of a card names one of its bricks: its title, its id and its status with its gap ids. These are every
 * field of a brick the card reads (its practice puts it on the card, its id orders its square), and the id alone is
 * unique: two bricks may share a title (journal §267).
 */
export const brickWords = (b: Brick): string => `${b.title} (${b.id}) · ${badgeLabel(b)}`;

/** The label of a card. It names each brick, in the order of the model: see practiceBlock in playbook-image.ts. */
export function labelOf(p: PlaybookPractice, own: readonly Brick[], c: PracticeCoverage): string {
  const gaps = c.gaps.length === 0 ? '' : `, gap ${c.gaps.join(' ')}`;
  return `${p.name}, ${p.pages}: ${c.coverage}, ${countWords(c)}${gaps}. ${own.map(brickWords).join('; ')}`;
}

/** What each kind of link is called on the card of its target, in the order the card says them. */
export const LINK_WORD: Record<EdgeKind, string> = { requires: 'Needs', helps: 'Helped by' };
/** What an entry point needs. */
export const NOTHING = 'nothing first: an entry point';

/** The practices that `kind` links to `p`, each with the number of its card, in the order of the cards. */
export function linksTo(playbook: Playbook, p: PlaybookPractice, kind: EdgeKind): string[] {
  const numbers = cardNumbers(playbook);
  return playbook.edges
    .filter((e) => e.to === p.id && e.kind === kind)
    .map((e) => playbook.practices.find((q) => q.id === e.from)!)
    .sort((a, b) => numbers.get(a.id)! - numbers.get(b.id)!)
    .map((q) => `${q.name}, card ${numbers.get(q.id)}`);
}
