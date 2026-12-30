import { practiceWords, roomOf, type Anchor, type Brick, type Model } from './architecture-files.js';
import { SQUARE, brickSquare } from './brick-square.js';
import { LEFT, WIDTH, box, text, width } from './card-kit.js';
import { LEAD, opening, viewOf, wrapper, type Wrap } from './card-view.js';
import { PAPER, PAPER_LOOK, PORTRAIT, measure, type PaperRole } from './paper-kit.js';
import { badgeLabel, escapeXml } from './svg-kit.js';

// docs/diagrams/catalogue/<anchor>.svg, the bricks of the catalogue (journals §205, §270 and §414): one image per anchor
// of frame.json, drawn for a phone, one sheet under the other. What each anchor runs, who holds it and which practices
// it realises stand in catalogue-contents.ts, docs/diagrams/architecture.svg.
//
// Each brick file is one sheet, placed from its own (anchor, slot) alone, so two pull requests that change two bricks
// change two different blocks. Every place has the height of the longest text a slot admits: a sheet as
// high as its text would move those under it, and two pull requests would conflict or merge into a wrong image. An
// anchor has as many places as its bricks ask for, by whole rows, and names those of the last row on one line. One image of every anchor would stand over thirty thousand units tall, which no reader
// scrolls: hence one image for each.

const SHEET_W = WIDTH - 2 * LEFT;
const SHEET_H = 280;
const STEP = SHEET_H + 20;
const PAD = 24;
const ROOM = SHEET_W - 2 * PAD;
const X = LEFT + PAD;
/** From the top of a sheet: the line of its marks, the first line of its title; from its foot, its practice. */
const MARKS = 40;
const NAME = 78;
const NAME_LEAD = 30;
const FOOT = 24;

/** The badge of a brick that holds more than the practice it cites; ▲ is measured in the monospace stack alone. */
export const BEYOND = '▲ beyond';

/** The fill of the sheet of each mark: paper, the wash of a gap, the grey of n/a; a brick still to build has none. */
const SHEET_FILL: Record<Brick['status'], string | undefined> = {
  ready: PAPER.sheet,
  next: undefined,
  gap: PAPER.gapWash,
  'n/a': PAPER.chip,
};

/** Whether a text holds a word with a character the measure of its font lacks. */
const unmeasured = (content: string, role: PaperRole) =>
  content.split(/\s+/).some((word) => word !== '' && measure(word, role, PORTRAIT) === undefined);

/** What a sheet says: the words along its top, its title, its text and its practice. */
interface Words {
  title: string;
  body: string;
  practice: string;
}

/** The lines under the marks of a sheet whose top is `y`, or the reason they do not fit. */
function wordsLines(y: number, words: Words, wrap: Wrap): string[] | string {
  for (const [what, content, role] of [
    ['title', words.title, 'brick-name'],
    ['text', words.body, 'brick-text'],
    ['practice', words.practice, 'label'],
  ] as const)
    if (unmeasured(content, role))
      return `the ${what} holds a character the measure of its font does not hold`;
  const title = wrap(words.title, ROOM, 'brick-name');
  if (title.length > 2) return 'the title does not fit its two lines';
  const body = wrap(words.body, ROOM, 'brick-text');
  const room = title.length === 1 ? 5 : 4;
  if (body.length > room) return `the text does not fit its ${room} lines`;
  if (width(words.practice, 'label') > ROOM) return 'the practice does not fit its line';
  const first = y + NAME + NAME_LEAD * (title.length - 1) + 32;
  return [
    ...title.map((l, i) => text(X, y + NAME + NAME_LEAD * i, 'brick-name', l, PAPER.title)),
    ...body.map((l, i) => text(X, first + LEAD * i, 'brick-text', l, PAPER.text)),
    text(X, y + SHEET_H - FOOT, 'label', words.practice, PAPER.quiet),
  ];
}

const sheet = (y: number, fill: string) => [
  box(LEFT + 3, y + 6, SHEET_W, SHEET_H, 18, PAPER.shadow),
  box(LEFT, y, SHEET_W, SHEET_H, 18, fill, { stroke: PAPER.hair }),
];
const outline = (y: number) =>
  box(LEFT, y, SHEET_W, SHEET_H, 18, PAPER.desk, { stroke: PAPER_LOOK.next.stroke, width: 2, dash: '6 6' });

/** Where the reasons a sheet does not fit go. */
interface Sheets {
  readonly reasons: string[];
}

/** The sheet of a brick at its place: its marks, the components it holds, its words and its practice. */
function brickSheet(brick: Brick, y: number, { reasons }: Sheets): string[] {
  const file = `bricks/${brick.id}.json`;
  const word = badgeLabel(brick);
  const owner = brick.components.join(' ');
  const wordX = X + SQUARE.w + 12;
  const beyondX = wordX + Math.ceil(width(word, 'badge')) + 18;
  const sentence = brick.status === 'n/a' ? `${brick.text} Not applicable: ${brick.reason}` : brick.text;
  const practice = `Playbook: ${practiceWords(brick.practice)}`;
  const lines = wordsLines(y, { title: brick.title, body: sentence, practice }, wrapper(file, reasons));
  if (typeof lines === 'string') {
    reasons.push(`${file}: ${lines}`);
    return [];
  }
  const fill = SHEET_FILL[brick.status];
  const said = escapeXml(`${brick.title} · ${word}`);
  const components = owner === '' ? '' : ` data-components="${owner}"`;
  return [
    `<g id="brick-${brick.id}" role="group" aria-label="${said}" data-status="${brick.status === 'n/a' ? 'na' : brick.status}"${components}>`,
    `<title>${said}</title>`,
    `<desc>${escapeXml(sentence)}</desc>`,
    ...(fill === undefined ? [outline(y)] : sheet(y, fill)),
    brickSquare(X, y + MARKS - 17, brick.status),
    text(wordX, y + MARKS, 'badge', word, PAPER_LOOK[brick.status].word),
    ...(brick.beyond ? [text(beyondX, y + MARKS, 'badge', BEYOND, PAPER.accentInk)] : []),
    ...(owner === '' ? [] : [text(X + ROOM, y + MARKS, 'label', owner, PAPER.quiet, 'end')]),
    ...lines,
    '</g>',
  ];
}

/** The sheet of a brick in the ledger: what it holds beyond the practice it cites. */
function ledgerSheet(brick: Brick, y: number, { reasons }: Sheets): string[] {
  const { playbook, ours } = brick.beyond!;
  const file = `bricks/${brick.id}.json: in the ledger`;
  const body = `architect-os: ${ours}.`;
  const practice = `Playbook: ${practiceWords(playbook)}`;
  const lines = wordsLines(y, { title: brick.title, body, practice }, wrapper(file, reasons));
  if (typeof lines === 'string') {
    reasons.push(`${file}, ${lines}`);
    return [];
  }
  const said = escapeXml(`${brick.title} · beyond the playbook`);
  return [
    `<g id="beyond-${brick.id}" role="group" aria-label="${said}">`,
    `<title>${said}</title>`,
    `<desc>${escapeXml(body)}</desc>`,
    ...sheet(y, PAPER.accentWash),
    text(X, y + MARKS, 'badge', BEYOND, PAPER.accentInk),
    ...lines,
    '</g>',
  ];
}

/**
 * The places of an anchor, one under the other from `top`. Each is opened by a comment no brick changes: a brick that
 * comes or goes changes the lines under its own comment alone, so two pull requests that add or remove two neighbouring
 * bricks still merge. A free place keeps its comment and its height and draws nothing.
 */
function places(anchor: Anchor, held: readonly Held[], top: number, sheets: Sheets): string[] {
  const room = roomOf(held);
  const drawn = Array.from({ length: room.places }, (_, slot) => {
    const y = top + slot * STEP;
    return [
      `<!-- place ${anchor.id} ${slot} -->`,
      ...held
        .filter((b) => b.slot === slot)
        .flatMap(({ brick }) => [
          box(LEFT, y, SHEET_W, SHEET_H, 18, PAPER.desk, { stroke: PAPER.hair }),
          ...(anchor.kind === 'ledger' ? ledgerSheet(brick, y, sheets) : brickSheet(brick, y, sheets)),
        ]),
    ];
  });
  return [`<!-- last row of ${anchor.id}: ${room.last.join(' ')} -->`, ...drawn.flat()];
}

/** A brick at the slot it has in one part: its own, or that of its entry in the ledger. */
interface Held {
  id: string;
  slot: number;
  brick: Brick;
}

const heldBy = (model: Model, anchor: Anchor): Held[] =>
  model.bricks.flatMap((brick) => {
    if (anchor.kind !== 'ledger')
      return brick.anchor === anchor.id ? [{ id: brick.id, slot: brick.slot, brick }] : [];
    return brick.beyond ? [{ id: brick.id, slot: brick.beyond.slot, brick }] : [];
  });

/** The image of the bricks of one anchor, from the model; the reasons a text does not fit go to `reasons`. */
export function anchorImage(model: Model, anchor: Anchor, reasons: string[]): string {
  const { frame } = model;
  const lead = anchor.kind === 'ledger' ? frame.leads.ledger : frame.leads.bricks;
  const kicker = `THE CATALOGUE · PART ${anchor.number} OF ${frame.anchors.length}`;
  const lines: string[] = [];
  const head = opening(kicker, anchor.name, lead, wrapper('frame.json', reasons));
  head.draw(0, (...more) => lines.push(...more));
  const held = heldBy(model, anchor);
  lines.push(...places(anchor, held, head.height, { reasons }));
  const desc = `${anchor.name}. ${lead} Generated by npm run diagram:architecture; never edited by hand.`;
  const height = head.height + roomOf(held).places * STEP + 20;
  return viewOf(`catalogue/${anchor.id}.svg`, { title: anchor.name, desc }, height, lines, reasons);
}
