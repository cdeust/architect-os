import { box, disc, line, through } from './card-kit.js';
import { viewOf, wrapper, type Wrap } from './card-view.js';
import { PAPER, measure, say, type PaperRole, type Scale } from './paper-kit.js';
import { escapeXml } from './svg-kit.js';

// The frame of the banner of README.md, the one view read on a computer (journal §503): a claim, then its steps from
// left to right, one card each. features/arch/hero-diagram.feature holds the numbers a second time.
//
// Why these numbers, measured in Chrome on the page of GitHub on 30 December 2026:
// - 838 wide: the column of a README in windows of 1440 and 1920 px, and of 1280 px when no scroll bar shows, so one
//   unit is one pixel. With its bar of 15 px, a window of 1280 px leaves 823: the banner is 823 × 334 there, and its
//   smallest text 15.7 px. GitHub shrinks a wider picture and never enlarges a narrower one.
// - 340 high: in a window of 720 px, a reader who has scrolled to the title still has it, the banner and two lines of
//   text after it. The bar of the README takes 49 px, an estimate, and the banner starts 259 px under the top of the
//   title: 49 + 259 + 340 + 16 + 2 × 24 = 712.
// - 16 for the smallest text: the size of the text of the README around it.

const TYPE: Scale = {
  'diagram-title': { family: 'serif', size: 38, bold: true },
  'section-title': { family: 'serif', size: 20, bold: true },
  'brick-name': { family: 'serif', size: 16, bold: true },
  'brick-text': { family: 'sans', size: 16, bold: false },
  badge: { family: 'mono', size: 16, bold: true },
  legend: { family: 'sans', size: 16, bold: true },
  label: { family: 'mono', size: 16, bold: false },
};
/** The frame, and how it is read: the pixels it is shown on and the smallest text it may hold there. */
export const BANNER = {
  width: 838,
  height: 340,
  scale: TYPE,
  reading: { screen: 838, floor: 16, on: 'in the column of a README' },
};
const LEFT = 21;
const RULE = 94;
/** The cards: where they start, their height, what stands between two of them, and the room around what they hold. */
const TOP = 112;
const CARD = 206;
const BETWEEN = 20;
const PAD = 14;
const ROUND = 14;
/** From one line to the next, and what is left under a title or a paragraph. */
const TITLE_LINE = 24;
const LINE = 22;
const AFTER = 4;

export interface BannerCard {
  id: string;
  /** What a reader who does not see the card is told, and the code that does what it says. */
  label: string;
  desc: string;
  tag: string;
  title: string;
  text: string;
  ink: string;
  sheet: string;
}

export interface Banner {
  kicker: string;
  title: string;
  desc: string;
  cards: readonly BannerCard[];
}

/** Writes a text that has one line alone; refused when it is wider than `room` or holds a character not measured. */
type OneLine = (x: number, y: number, role: PaperRole, content: string, room: number, fill: string) => string;

/** What a card says from its title to its last line; refused, by its title, when it runs past the card. */
function inside(card: BannerCard, x: number, room: number, wrap: Wrap, reasons: string[]): string[] {
  const { title, text } = card;
  const titles = wrap(title, room, 'section-title');
  const lines = wrap(text, room, 'brick-text');
  const first = TOP + 70 + TITLE_LINE * titles.length + AFTER;
  const [end, foot] = [first + LINE * (lines.length - 1), TOP + CARD - PAD];
  if (end > foot)
    reasons.push(
      `hero.json: the card "${title}" is too full, its last line stands at ${end}, ${foot} at most`,
    );
  return [
    ...titles.map((l, i) =>
      say(x, TOP + 70 + TITLE_LINE * i, 'section-title', l, { fill: PAPER.title }, TYPE),
    ),
    ...lines.map((l, i) => say(x, first + LINE * i, 'brick-text', l, { fill: PAPER.text }, TYPE)),
  ];
}

/** The arrow from the card on the left of `x` to the one that starts there. */
const arrow = (x: number) => {
  const middle = TOP + CARD / 2;
  return line(through([x - 13, middle - 7], [x - 6, middle], [x - 13, middle + 7]), PAPER.quiet);
};

function drawCard(card: BannerCard, i: number, width: number, one: OneLine, wrap: Wrap, reasons: string[]) {
  const { id, label, desc, tag, ink, sheet } = card;
  const x = LEFT + i * (width + BETWEEN);
  const ring = x + PAD + 17;
  return [
    ...(i > 0 ? [arrow(x)] : []),
    `<g id="${escapeXml(id)}" role="img" aria-label="${escapeXml(label)}">`,
    `<desc>${escapeXml(desc)}</desc>`,
    box(x + 2, TOP + 5, width, CARD, ROUND, PAPER.shadow),
    box(x, TOP, width, CARD, ROUND, sheet, { stroke: PAPER.hair }),
    disc(ring, TOP + 28, 17, PAPER.sheet, ink, 2.5),
    say(ring, TOP + 33, 'brick-name', String(i + 1), { fill: ink, anchor: 'middle' }, TYPE),
    one(x + PAD + 44, TOP + 34, 'badge', tag, width - 2 * PAD - 44, ink),
    ...inside(card, x + PAD, width - 2 * PAD, wrap, reasons),
    '</g>',
  ];
}

/** The banner `file` from hero.json: its claim on one line, then its cards side by side, all as wide. */
export function bannerView(file: string, banner: Banner, reasons: string[]): string {
  const wrap = wrapper('hero.json', reasons, TYPE);
  const one: OneLine = (x, y, role, content, room, fill) => {
    const wide = measure(content, role, TYPE);
    if (wide === undefined || wide > room) reasons.push(`hero.json: "${content}" does not fit on its line`);
    return say(x, y, role, content, { fill }, TYPE);
  };
  const { kicker, title, desc, cards } = banner;
  const across = BANNER.width - 2 * LEFT;
  const width = (across - BETWEEN * (cards.length - 1)) / cards.length;
  const lines = [
    one(LEFT, 34, 'label', kicker, across, PAPER.quiet),
    one(LEFT, 76, 'diagram-title', title, across, PAPER.title),
    `<path d="M${LEFT} ${RULE}H139" fill="none" stroke="${PAPER.accent}" stroke-width="3"/>`,
    disc(146, RULE, 4, PAPER.accent),
    ...cards.flatMap((card, i) => drawCard(card, i, width, one, wrap, reasons)),
  ];
  return viewOf(file, { title, desc }, BANNER.height, lines, reasons, BANNER);
}
