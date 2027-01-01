import { roomOf, type Anchor, type Brick, type Model } from './architecture-files.js';
import { PER_LINE, SQUARE, brickSquare, legendRow } from './brick-square.js';
import { IN, IN_W, box, cardLines, text, width } from './card-kit.js';
import {
  BODY,
  LEAD,
  column,
  heightOf,
  opening,
  prose,
  stack,
  titled,
  viewOf,
  wrapper,
  type Block,
  type Piece,
  type Wrap,
} from './card-view.js';
import type { Overview, OverviewCard, OverviewZone } from './overview-file.js';
import { PAPER, ZONE } from './paper-kit.js';
import { badgeLabel, escapeXml } from './svg-kit.js';

// docs/diagrams/overview.svg: where each station of the loop stands (journals §205 and §414), one card per anchor of
// frame.json but its ledger, drawn for a phone. A card says what happens there, draws one square per brick at the place
// its slot gives, in the look of its status, and names each gap with the title of its brick.
//
// Two pull requests that change two bricks merge: a place of a row is a group of its own that no brick changes, each
// square is a block inside one, and a card with no gap keeps the room of one, so that a first gap that comes
// or goes moves no other card.

/** What a card is drawn in, by the place it stands in: the rooms of the loop in the colours every view gives them. */
const LOOK: Record<OverviewZone, { ink: string; sheet: string }> = {
  ...ZONE,
  every: { ink: PAPER.host, sheet: PAPER.ground },
  platform: { ink: PAPER.repository, sheet: PAPER.repositoryWash },
};

/** The room of a gap: its id, and the title of its brick on two lines at most. */
const GAP_ROOM = 72;
const GAP_STEP = GAP_ROOM + 8;

const describe = (b: Brick) => escapeXml(`${b.title} · ${badgeLabel(b)}`);

/**
 * A group per place, empty when the place is free: the static reading of a view admits no comment inside a card. As many
 * places as the bricks ask for, on as many lines as they take; the group of them all is identified by the bricks of the last row.
 */
function squares(anchor: string, bricks: readonly Brick[]): Piece {
  const { places, last } = roomOf(bricks);
  const lines = Math.max(1, Math.ceil(places / PER_LINE));
  return {
    height: (lines - 1) * SQUARE.row + SQUARE.h + 24,
    draw(y, pen) {
      pen(`<g id="${['places', anchor, ...last].join('_')}">`);
      for (let slot = 0; slot < places; slot += 1) {
        const x = IN + 3 + (slot % PER_LINE) * SQUARE.step;
        const top = y + Math.floor(slot / PER_LINE) * SQUARE.row;
        pen(`<g id="place-${anchor}-${slot}">`);
        const brick = bricks.find((b) => b.slot === slot);
        if (brick)
          pen(
            `<g id="chip-${brick.id}" role="group" aria-label="${describe(brick)}">`,
            `<title>${describe(brick)}</title>`,
            brickSquare(x, top, brick.status),
            '</g>',
          );
        pen('</g>');
      }
      pen('</g>');
    },
  };
}

/** The gaps of a card, each with the title of its brick, or the room of one that says there is none. */
function gaps(anchor: string, bricks: readonly Brick[], reasons: string[], wrap: Wrap): Piece {
  const held = bricks.filter((b) => b.status === 'gap').sort((a, b) => a.slot - b.slot);
  const said = held.length === 0 ? 'No gap' : held.map(describe).join('; ');
  const rows = held.map((brick) => {
    const label = badgeLabel(brick);
    const x = IN + 32 + Math.ceil(width(label, 'badge'));
    const title = wrap(brick.title, IN + IN_W - 12 - x, 'brick-text');
    if (title.length > 2) reasons.push(`bricks/${brick.id}.json: the title does not fit the card of its gap`);
    return { brick, label, x, title };
  });
  return {
    height: Math.max(1, held.length) * GAP_STEP + 12,
    draw(y, pen) {
      // The label of the group names every gap of the card: two pull requests that change two of them conflict here,
      // though each would change its own row alone.
      pen(`<g id="gaps-${anchor}" role="group" aria-label="${said}">`);
      if (held.length === 0)
        pen(
          box(IN, y, IN_W, GAP_ROOM, 10, PAPER.readyWash),
          text(IN + 16, y + 43, 'legend', 'No gap', PAPER.ready),
        );
      rows.forEach(({ brick, label, x, title }, i) => {
        const top = y + i * GAP_STEP;
        const first = title.length === 1 ? 43 : 30;
        pen(
          `<g id="gap-${brick.id}" role="group" aria-label="${describe(brick)}" data-status="gap">`,
          box(IN, top, IN_W, GAP_ROOM, 10, PAPER.gapWash),
          text(IN + 16, top + first, 'badge', label, PAPER.gap),
          ...title.map((l, n) => text(x, top + first + LEAD * n, 'brick-text', l, PAPER.text)),
          '</g>',
        );
      });
      pen('</g>');
    },
  };
}

/** What the card of the station that seals a receipt says of the commands that read it. */
function readersSaid({ station, files }: Overview['readers'], anchor: string): string {
  if (station !== anchor) return '';
  const labels = files.map((f) => f.label);
  return ` It is read by ${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}.`;
}

function card(model: Model, anchor: Anchor, c: OverviewCard, reasons: string[], wrap: Wrap): Block {
  const { zones, readers } = model.overview;
  const bricks = model.bricks.filter((b) => b.anchor === anchor.id);
  const title = titled(anchor.name, wrap);
  const says = c.says + readersSaid(readers, anchor.id);
  const pieces: Piece[] = [
    title.rest,
    prose(says, IN_W - 2, wrap),
    squares(anchor.id, bricks),
    gaps(anchor.id, bricks, reasons, wrap),
  ];
  const height = BODY + heightOf(pieces);
  const tag = zones[c.zone];
  if (wrap(tag, IN_W - 2, 'badge').length > 1)
    reasons.push(`overview.json: zones.${c.zone} does not fit its line`);
  return {
    height,
    lines: [
      `<g id="card-${anchor.id}" role="group" aria-label="${escapeXml(`${tag}. ${anchor.name}. ${says}`)}">`,
      ...cardLines(
        0,
        anchor.number,
        { tag, title: title.first, stop: '' },
        { height, ...LOOK[c.zone], draw: (_, pen) => stack(BODY, pieces, pen) },
      ),
      '</g>',
    ],
  };
}

/** What each square means. The rows of ready and next declare their mark, as the static reading of a view asks. */
const legend: Piece = {
  height: 4 * SQUARE.row + 24,
  draw(y, pen) {
    const at = (row: number) => y + 10 + row * SQUARE.row;
    const marked = (row: number, status: 'ready' | 'next') =>
      pen(`<g id="legend-${status}" data-status="${status}">`, ...legendRow(at(row), status), '</g>');
    marked(0, 'ready');
    pen(...legendRow(at(1), 'gap'));
    marked(2, 'next');
    pen(...legendRow(at(3), 'n/a', 'does not apply, with its reason in the catalogue'));
  },
};

/** The overview, from the model; what a reader would see go wrong in it goes to `reasons`. */
export function overviewImage(model: Model, reasons: string[]): string {
  const { overview, frame } = model;
  const wrap = wrapper('overview.json', reasons);
  const head = [opening(overview.kicker, overview.title, overview.subtitle, wrap), legend];
  const lines: string[] = [];
  stack(0, head, (...more) => lines.push(...more));
  const cards = overview.cards.map((c) =>
    card(
      model,
      frame.anchors.find((a) => a.id === c.anchor)!,
      c,
      reasons,
      wrap,
    ),
  );
  const { lines: drawn, end } = column(heightOf(head), cards);
  return viewOf('overview.svg', overview, end + 10, [...lines, ...drawn], reasons);
}
