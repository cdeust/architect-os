import { join } from 'node:path';
import { findCredential } from '@architect-os/sandbox';
import {
  ArchitectureRefused,
  credentialShapes,
  loadSources,
  readModel,
  type Brick,
  type Sources,
} from './architecture-files.js';
import {
  CARD,
  IN,
  IN_W,
  LEFT,
  RIGHT,
  WHITE,
  WIDTH,
  box,
  cardLines,
  text,
  width,
  type Pen,
} from './card-kit.js';
import {
  GAP,
  LEAD,
  axis,
  heightOf,
  opening,
  placed,
  stack,
  viewOf,
  wrapper,
  writeIfChanged,
  type Block,
  type Piece,
  type Wrap,
} from './card-view.js';
import { PAPER, PAPER_LOOK } from './paper-kit.js';
import {
  COVERAGE_LOOK,
  LINK_WORD,
  NOTHING,
  bricksOf,
  countWords,
  coverageOf,
  labelOf,
  linksTo,
  type PracticeCoverage,
} from './playbook-coverage.js';
import {
  EDGE_KINDS,
  cardNumbers,
  loadPlaybook,
  pageRange,
  ranksOf,
  readPlaybook,
  type Playbook,
  type PlaybookPractice,
  type Rank,
} from './playbook-file.js';
import { badgeLabel, escapeXml, type Status } from './svg-kit.js';

// docs/diagrams/playbook.svg: architect-os in the structure of the standard it aligns to (journal §226), one card per
// practice of Anthropic's AI-native SDLC playbook, drawn for a phone in the look of the explanations (journals §410 and
// §413). A card says in words what the playbook requires before its practice and what only helps it, each with the
// number of its card, then what our bricks give it: its coverage, a square per brick, their count, and each gap with
// the title of its brick.
//
// Each card is one block, written from its own top and opened by a comment no brick changes; only the line before it says
// where it stands. A card with no gap keeps the room of one, so most changes of a brick change its block alone.

export const PLAYBOOK_IMAGE = join('docs', 'diagrams', 'playbook.svg');

/** The room of the title of a rank, over its cards. */
const RANK = 54;
/** The first line under the title of a card. */
const BODY = 104;
const LINK = 28;
const LINK_X = IN + 116;
const SQUARE = { w: 20, h: 22, step: 29, row: 32 };
const PER_ROW = Math.floor((IN_W + SQUARE.step - SQUARE.w) / SQUARE.step);

/** The order of the squares of a card, and what the legend says of each. */
const SQUARES: readonly [Status, string][] = [
  ['ready', 'on main, with its scenarios'],
  ['gap', 'the practice asks for it, we lack it'],
  ['next', 'decided, on the roadmap'],
  ['n/a', 'does not apply, left out of the ready count'],
];

export function brickSquare(x: number, y: number, status: Status): string {
  const { stroke, dash } = PAPER_LOOK[status];
  return box(x, y, SQUARE.w, SQUARE.h, 5, status === 'next' ? WHITE : stroke, {
    stroke,
    width: 2,
    ...(dash ? { dash } : {}),
  });
}

function squares(own: readonly Brick[], c: PracticeCoverage): Piece {
  const ordered = SQUARES.flatMap(([status]) =>
    own.filter((b) => b.status === status).sort((a, b) => a.id.localeCompare(b.id)),
  );
  const rows = Math.ceil(ordered.length / PER_ROW) * SQUARE.row;
  return {
    height: rows + 36,
    draw(y, pen) {
      ordered.forEach((b, i) =>
        pen(
          brickSquare(
            IN + 1 + (i % PER_ROW) * SQUARE.step,
            y + Math.floor(i / PER_ROW) * SQUARE.row,
            b.status,
          ),
        ),
      );
      pen(text(IN, y + rows + 15, 'label', countWords(c), PAPER.quiet));
    },
  };
}

/** What the playbook requires before the practice, and what only helps it: one line per edge of its figure. */
function links(playbook: Playbook, p: PlaybookPractice): Piece {
  const said = EDGE_KINDS.map((kind) => {
    const names = linksTo(playbook, p, kind);
    return { word: LINK_WORD[kind], names: kind === 'requires' && p.entry ? [NOTHING] : names };
  }).filter((s) => s.names.length > 0);
  const lines = said.flatMap((s) => s.names.map((name, i) => ({ word: i === 0 ? s.word : '', name })));
  return {
    height: lines.length * LINK + 10,
    draw: (y, pen) =>
      lines.forEach(({ word, name }, i) => {
        const at = y + 18 + i * LINK;
        if (word !== '') pen(text(IN, at, 'legend', word, PAPER.title));
        pen(text(LINK_X, at, 'brick-text', name, PAPER.text));
      }),
  };
}

/** The gaps of a practice, each its ids and the title of its brick; a card with none says so in the room of one. */
function gaps(own: readonly Brick[], c: PracticeCoverage, wrap: Wrap): Piece {
  const look = COVERAGE_LOOK[c.coverage];
  const rows = own
    .filter((b) => b.status === 'gap')
    .map((b) => {
      const ids = badgeLabel(b);
      const x = IN + 16 + width(ids, 'badge') + 14;
      return { ids, x, lines: wrap(b.title, RIGHT - 12 - x, 'brick-text') };
    });
  const height = 18 + 26 * (rows.length === 0 ? 1 : rows.reduce((sum, r) => sum + r.lines.length, 0));
  return {
    height,
    draw(y, pen) {
      pen(box(IN, y, IN_W, height, 10, WHITE));
      if (rows.length === 0) pen(text(IN + 16, y + 29, 'legend', look.gapless, look.ink));
      let at = y + 29;
      for (const { ids, x, lines } of rows) {
        pen(text(IN + 16, at, 'badge', ids, look.ink));
        lines.forEach((l, i) => pen(text(x, at + 26 * i, 'brick-text', l, PAPER.text)));
        at += 26 * lines.length;
      }
    },
  };
}

/** A card, drawn from its own top: its height, and its block. */
function practiceBlock(
  playbook: Playbook,
  p: PlaybookPractice,
  own: readonly Brick[],
  c: PracticeCoverage,
  wrap: Wrap,
): Block {
  const look = COVERAGE_LOOK[c.coverage];
  const pieces = [links(playbook, p), squares(own, c), gaps(own, c, wrap)];
  const height = BODY + heightOf(pieces) + 18;
  const said = { tag: look.word, title: p.name, stop: '' };
  const card = cardLines(0, cardNumbers(playbook).get(p.id)!, said, {
    height,
    ink: look.ink,
    sheet: look.wash,
    draw(_, pen) {
      pen(text(RIGHT, 42, 'label', p.pages, PAPER.quiet, 'end'));
      stack(BODY, pieces, pen);
    },
  });
  // The label names each brick by its id with its status, in the order of the model (journals §266, §267). Every other
  // word of the card can come out alike from two pull requests that change or add two of its bricks; this line alone then
  // differs, and git stops on it with a conflict instead of merging one drawing into a card the merged files do not
  // give. Regenerating resolves it.
  const label = escapeXml(labelOf(p, own, c));
  const lines = [
    `<!-- practice ${p.id} -->`,
    `<g id="practice-${p.id}" role="group" aria-label="${label}">`,
    `<title>${label}</title>`,
    ...card,
    '</g>',
  ];
  return { height, lines };
}

/** The coverage of each practice, by its id; a practice no brick cites, or cited past its pages, is refused. */
function coverages(playbook: Playbook, bricks: readonly Brick[], reasons: string[]) {
  const out = new Map<string, PracticeCoverage>();
  for (const p of playbook.practices) {
    const own = bricksOf(p, bricks);
    const c = coverageOf(own);
    if (!c) {
      reasons.push(
        `PLAYBOOK_PRACTICE_WITHOUT_BRICK: no brick cites ${p.name}, which cannot be drawn covered nor partial`,
      );
      continue;
    }
    out.set(p.id, c);
    const [first, last] = pageRange(p.pages)!;
    for (const b of own) {
      const [from, to] = pageRange(b.practice.pages)!;
      if (from < first || to > last)
        reasons.push(
          `bricks/${b.id}.json cites ${p.name} at ${b.practice.pages}, outside its pages in playbook.json, ${p.pages}`,
        );
    }
  }
  return out;
}

/** The kicker, the title, the accent rule, what the view says, and its squares; nothing here reads a brick. */
function head(playbook: Playbook, wrap: Wrap): Piece {
  const { title, subtitle, figure } = playbook;
  const kicker = `ARCHITECT-OS · FIGURE ${figure.number} OF THE PLAYBOOK, ${figure.page.toUpperCase()}`;
  const top = opening(kicker, title, subtitle, wrap);
  const legend = top.height + 10;
  return {
    height: legend + SQUARES.length * SQUARE.row + 14,
    draw(_, pen) {
      top.draw(0, pen);
      SQUARES.forEach(([status, words], i) => {
        const y = legend + i * SQUARE.row;
        pen(brickSquare(LEFT + 1, y, status));
        pen(text(LEFT + 34, y + 17, 'badge', status, PAPER_LOOK[status].word));
        pen(text(LEFT + 104, y + 17, 'brick-text', words, PAPER.text));
      });
    },
  };
}

/** What the cards of a rank have in common: how many required steps come before them. */
function rankTitle(playbook: Playbook, { depth }: Rank): string {
  if (depth === undefined) return playbook.outside;
  if (depth === 0) return 'Entry points: nothing comes first';
  return `${depth} required step${depth === 1 ? '' : 's'} after an entry point`;
}

function foot(playbook: Playbook, bricks: readonly Brick[], wrap: Wrap): Piece {
  const none = bricks.filter((b) => b.practice.name === 'none').length;
  const lines = wrap(`${none} ${playbook.beyond}.`, WIDTH - 2 * LEFT, 'brick-text');
  return {
    height: 72 + LEAD * lines.length,
    draw(y, pen) {
      pen(text(LEFT, y + 30, 'brick-name', 'Beyond the playbook', PAPER.title));
      lines.forEach((l, i) => pen(text(LEFT, y + 64 + LEAD * i, 'brick-text', l, PAPER.text)));
    },
  };
}

/** The cards rank by rank from `top`, their axis, and where they end. */
function body(
  playbook: Playbook,
  bricks: readonly Brick[],
  covered: ReadonlyMap<string, PracticeCoverage>,
  top: number,
  wrap: Wrap,
) {
  const lines: string[] = [];
  const pen: Pen = (...more) => lines.push(...more);
  const heights: number[] = [];
  const tops: number[] = [];
  let y = top;
  for (const rank of ranksOf(playbook)) {
    pen(text(CARD, y + 30, 'brick-name', rankTitle(playbook, rank), PAPER.title));
    y += RANK;
    for (const p of rank.practices) {
      const card = practiceBlock(playbook, p, bricksOf(p, bricks), covered.get(p.id)!, wrap);
      // The comment of the block keeps this line apart from its label: a pull request that moves a card and another that
      // changes a brick on it merge.
      pen(...placed(y, card));
      heights.push(card.height);
      tops.push(y);
      y += card.height + GAP;
    }
  }
  return { lines: [axis(tops[0]!, tops.at(-1)!), ...lines], heights, end: y };
}

/** The view, from the playbook and the bricks of the model; the reasons it is refused go to `reasons`. */
export function playbookImage(playbook: Playbook, bricks: readonly Brick[], reasons: string[]): string {
  const wrap = wrapper('playbook.json', reasons);
  const covered = coverages(playbook, bricks, reasons);
  if (reasons.length > 0) return '';
  const lines: string[] = [];
  const pen: Pen = (...more) => lines.push(...more);
  const opening = head(playbook, wrap);
  opening.draw(0, pen);
  const cards = body(playbook, bricks, covered, opening.height, wrap);
  // Every measure the places come from, on one line (journal §410): two pull requests that each make another card taller
  // move what follows by amounts git could merge into a wrong place; both change this line, so they conflict instead.
  pen(
    `<!-- the first rank stands at ${opening.height}, the cards are ${cards.heights.join(', ')} tall -->`,
    ...cards.lines,
  );
  const closing = foot(playbook, bricks, wrap);
  closing.draw(cards.end, pen);
  return viewOf(PLAYBOOK_IMAGE, playbook, cards.end + closing.height, lines, reasons);
}

/** The view under its path, from the sources of the views and playbook.json; refused, with every reason, when broken. */
export function playbookView(sources: Sources, playbookValue: unknown): string {
  const model = readModel(sources);
  const reasons: string[] = [];
  const playbook = readPlaybook(playbookValue, reasons);
  const svg = reasons.length > 0 ? '' : playbookImage(playbook, model.bricks, reasons);
  const shapes = credentialShapes(sources, reasons);
  for (const match of svg.matchAll(/>([^<>]+)</g)) {
    const shape = findCredential(match[1]!, shapes);
    if (shape !== undefined)
      reasons.push(`${PLAYBOOK_IMAGE}: a text holds the shape of a credential, ${shape}`);
  }
  if (reasons.length > 0) throw new ArchitectureRefused([...new Set(reasons)].sort());
  return svg;
}

/**
 * What `npm run diagram:architecture` does for this view, under `root`: writes docs/diagrams/playbook.svg whole, only if
 * it differs, and returns the paths it wrote. It starts no process and writes no other file.
 */
export function writePlaybookImage(root: string): string[] {
  const next = playbookView(loadSources(root), loadPlaybook(root));
  return writeIfChanged(root, PLAYBOOK_IMAGE, next) ? [PLAYBOOK_IMAGE] : [];
}
