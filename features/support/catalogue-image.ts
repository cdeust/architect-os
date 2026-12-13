import { practiceWords, type Anchor, type Brick, type Model } from './architecture-files.js';
import {
  COLOUR,
  LOOK,
  SIZE,
  badge,
  badgeLabel,
  escapeXml,
  line,
  rect,
  svgHead,
  text,
  textWidth,
  wrap,
  type Look,
} from './svg-kit.js';

// docs/diagrams/architecture.svg, the catalogue: every brick of architect-os, on the stations of our loop and three
// bands (journal §205). Each anchor of frame.json is one card; its head names the station, its commands (scripts of
// package.json), the paths that hold it and the practices of the playbook it realises, by name and page. Each brick
// file is one block of the image, placed from its own (anchor, slot) alone, so two pull requests that change two
// different bricks change two different blocks; the capacity of each card is fixed in frame.json, so the height of
// the image moves only when frame.json does.

const WIDTH = 1400;
const LEFT = 24;
const RIGHT = 1376;
const SLOT_W = 432;
const SLOT_H = 196;
const SLOT_GAP_X = 14;
const SLOT_GAP_Y = 12;
const SLOT_PAD = 14;
const SLOT_ROOM = SLOT_W - 2 * SLOT_PAD;
const CARD_HEAD = 104;
const CARD_GAP = 16;
const COLUMNS = 3;

function anchorHeight(anchor: Anchor): number {
  return CARD_HEAD + anchor.rows * SLOT_H + (anchor.rows - 1) * SLOT_GAP_Y + 14;
}

function fits(
  content: string,
  role: keyof typeof SIZE,
  room: number,
  bold: boolean,
  where: string,
  reasons: string[],
): void {
  const width = textWidth(content, SIZE[role], bold);
  if (width > room)
    reasons.push(`${where} does not fit its room (${Math.ceil(width)} units, ${room} at most)`);
}

/** The lines of a slot's title and text, or the reason they do not fit. */
function slotText(
  title: string,
  body: string,
  practice: string,
): { title: string[]; body: string[] } | string {
  const titleLines = wrap(title, SLOT_ROOM, SIZE['brick-name'], true);
  if (!titleLines || titleLines.length > 2) return 'the title does not fit its two lines';
  const bodyLines = wrap(body, SLOT_ROOM, SIZE['brick-text']);
  const room = titleLines.length === 1 ? 4 : 3;
  if (!bodyLines || bodyLines.length > room) return `the text does not fit its ${room} lines`;
  if (textWidth(practice, SIZE.legend) > SLOT_ROOM) return 'the practice does not fit its line';
  return { title: titleLines, body: bodyLines };
}

function slotLines(
  x: number,
  y: number,
  look: Look,
  badges: { label: string; stroke: string; wash: string }[],
  owner: string,
  lines: { title: string[]; body: string[] },
  practice: string,
): string[] {
  const out = [
    rect(x, y, SLOT_W, SLOT_H, {
      rx: '8',
      fill: COLOUR.white,
      stroke: look.stroke,
      'stroke-width': look.width,
      'stroke-dasharray': look.dash,
    }),
  ];
  let bx = x + SLOT_PAD;
  for (const b of badges) {
    const drawn = badge(bx, y, b.label, b.stroke, b.wash);
    out.push(...drawn.lines);
    bx += drawn.width + 8;
  }
  if (owner !== '')
    out.push(text(x + SLOT_W - SLOT_PAD, y + 31, 'legend', owner, { fill: COLOUR.muted, anchor: 'end' }));
  let baseline = y + 62;
  for (const l of lines.title) {
    out.push(text(x + SLOT_PAD, baseline, 'brick-name', l, { weight: true }));
    baseline += 24;
  }
  baseline += 2;
  for (const l of lines.body) {
    out.push(text(x + SLOT_PAD, baseline, 'brick-text', l, { fill: COLOUR.muted }));
    baseline += 22;
  }
  out.push(text(x + SLOT_PAD, y + SLOT_H - 14, 'legend', practice, { fill: COLOUR.na }));
  return out;
}

function slotOrigin(tops: Map<string, number>, anchor: string, slot: number): { x: number; y: number } {
  const top = tops.get(anchor)!;
  const column = slot % COLUMNS;
  const row = Math.floor(slot / COLUMNS);
  return { x: LEFT + 12 + column * (SLOT_W + SLOT_GAP_X), y: top + row * (SLOT_H + SLOT_GAP_Y) };
}

function brickBlock(brick: Brick, model: Model, tops: Map<string, number>, reasons: string[]): string[] {
  const file = `bricks/${brick.id}.json`;
  const out: string[] = [];
  const attributes = [
    `id="brick-${brick.id}"`,
    'role="group"',
    `aria-label="${escapeXml(`${brick.title} · ${badgeLabel(brick)}`)}"`,
    `data-status="${brick.status === 'n/a' ? 'na' : brick.status}"`,
    brick.components.length > 0 ? `data-components="${brick.components.join(' ')}"` : '',
  ].filter((a) => a !== '');
  out.push(`<g ${attributes.join(' ')}>`);
  out.push(`<title>${escapeXml(`${brick.title} · ${badgeLabel(brick)}`)}</title>`);
  const reason = brick.status === 'n/a' ? ` Not applicable: ${brick.reason}` : '';
  out.push(`<desc>${escapeXml(brick.text + reason)}</desc>`);
  const look = LOOK[brick.status];
  const badges = [{ label: badgeLabel(brick), stroke: look.stroke, wash: look.wash }];
  if (brick.beyond) badges.push({ label: '▲ beyond', stroke: COLOUR.beyond, wash: COLOUR.beyondWash });
  const owner = brick.components.join(' ');
  const width = badges.reduce((sum, b) => sum + Math.ceil(textWidth(b.label, SIZE.badge, true)) + 28, 0);
  if (width + textWidth(owner, SIZE.legend) > SLOT_ROOM + 8)
    reasons.push(`${file}: the components do not fit beside the badges`);
  const body = brick.status === 'n/a' ? `${brick.text} Not applicable: ${brick.reason}` : brick.text;
  const practice = `Playbook: ${practiceWords(brick.practice)}`;
  const lines = slotText(brick.title, body, practice);
  if (typeof lines === 'string') reasons.push(`${file}: ${lines}`);
  else {
    const origin = slotOrigin(tops, brick.anchor, brick.slot);
    out.push(...slotLines(origin.x, origin.y, look, badges, owner, lines, practice));
  }
  const ledger = model.frame.anchors.find((a) => a.kind === 'ledger');
  if (brick.beyond && ledger) {
    const said = `Playbook: ${practiceWords(brick.beyond.playbook)}`;
    const ledgerLines = slotText(brick.title, `architect-os: ${brick.beyond.ours}.`, said);
    if (typeof ledgerLines === 'string') reasons.push(`${file}: in the ledger, ${ledgerLines}`);
    else {
      const origin = slotOrigin(tops, ledger.id, brick.beyond.slot);
      const beyondLook = { stroke: COLOUR.beyond, wash: COLOUR.beyondWash, dash: undefined, width: '1.5' };
      out.push(
        ...slotLines(
          origin.x,
          origin.y,
          beyondLook,
          [{ label: '▲ beyond', stroke: COLOUR.beyond, wash: COLOUR.beyondWash }],
          '',
          ledgerLines,
          said,
        ),
      );
    }
  }
  out.push('</g>');
  return out;
}

/** The catalogue, from the model; the reasons a text does not fit go to `reasons`. */
export function catalogueImage(model: Model, reasons: string[]): string {
  const { frame } = model;
  const lines: string[] = [];
  const tops = new Map<string, number>();
  fits(frame.title, 'diagram-title', RIGHT - LEFT, true, 'frame.json: the title', reasons);
  lines.push(text(LEFT, 44, 'diagram-title', frame.title, { weight: true }));
  fits(frame.subtitle, 'legend', RIGHT - LEFT, false, 'frame.json: the subtitle', reasons);
  lines.push(text(LEFT, 76, 'legend', frame.subtitle, { fill: COLOUR.muted }));
  let x = LEFT;
  for (const status of ['ready', 'next', 'gap', 'n/a'] as const) {
    const drawn = badge(x, 80, status, LOOK[status].stroke, LOOK[status].wash);
    lines.push(...drawn.lines);
    x += drawn.width + 8;
    lines.push(text(x, 111, 'legend', frame.legend[status], { fill: COLOUR.muted }));
    x += Math.ceil(textWidth(frame.legend[status], SIZE.legend)) + 22;
  }
  if (x > RIGHT + 22) reasons.push('frame.json: the legend does not fit its line');
  const beyond = badge(LEFT, 116, '▲ beyond', COLOUR.beyond, COLOUR.beyondWash);
  fits(
    frame.legend.beyond,
    'legend',
    RIGHT - LEFT - beyond.width - 8,
    false,
    'frame.json: legend.beyond',
    reasons,
  );
  lines.push(...beyond.lines);
  lines.push(text(LEFT + beyond.width + 8, 147, 'legend', frame.legend.beyond, { fill: COLOUR.muted }));
  let y = 168;
  lines.push(line(LEFT, y, RIGHT, y));
  y += 16;
  for (const anchor of frame.anchors) {
    const height = anchorHeight(anchor);
    const wash =
      anchor.kind === 'station' ? COLOUR.wash : anchor.kind === 'ledger' ? COLOUR.beyondWash : COLOUR.column;
    lines.push(rect(LEFT, y, RIGHT - LEFT, height, { rx: '10', fill: wash, stroke: COLOUR.line }));
    const heading = `${anchor.number} · ${anchor.name}`;
    fits(heading, 'section-title', RIGHT - LEFT - 28, true, `frame.json: the name of ${anchor.id}`, reasons);
    lines.push(text(LEFT + 14, y + 36, 'section-title', heading, { weight: true }));
    const held = [
      anchor.commands.length > 0 ? `Commands: ${anchor.commands.map((c) => `npm run ${c}`).join(', ')}` : '',
      anchor.owners.length > 0 ? `Held by: ${anchor.owners.join(', ')}` : '',
    ]
      .filter((s) => s !== '')
      .join(' · ');
    if (held !== '') {
      fits(
        held,
        'legend',
        RIGHT - LEFT - 28,
        false,
        `frame.json: the commands and owners of ${anchor.id}`,
        reasons,
      );
      lines.push(text(LEFT + 14, y + 64, 'legend', held, { fill: COLOUR.muted }));
    }
    const practices = `Playbook: ${anchor.practices.map(practiceWords).join('; ')}`;
    if (anchor.practices.length > 0) {
      fits(
        practices,
        'legend',
        RIGHT - LEFT - 28,
        false,
        `frame.json: the practices of ${anchor.id}`,
        reasons,
      );
      lines.push(text(LEFT + 14, y + 88, 'legend', practices, { fill: COLOUR.na }));
    }
    tops.set(anchor.id, y + CARD_HEAD);
    y += height + CARD_GAP;
  }
  lines.push(line(LEFT, y, RIGHT, y));
  fits(frame.footer, 'legend', RIGHT - LEFT, false, 'frame.json: the footer', reasons);
  lines.push(text(LEFT, y + 32, 'legend', frame.footer, { fill: COLOUR.muted }));
  const height = y + 52;
  // Each slot of each card is opened by a line no brick changes: a brick that comes or goes changes the lines of its
  // own slot alone, so two pull requests that add or remove two neighbouring bricks still merge.
  const blocks: string[] = [];
  for (const anchor of frame.anchors.filter((a) => a.kind !== 'ledger'))
    for (let slot = 0; slot < anchor.rows * COLUMNS; slot += 1) {
      blocks.push(`<!-- place ${anchor.id} ${slot} -->`);
      for (const brick of model.bricks.filter((b) => b.anchor === anchor.id && b.slot === slot)) {
        blocks.push(`<!-- brick ${brick.id} -->`);
        blocks.push(...brickBlock(brick, model, tops, reasons));
      }
    }
  return [...svgHead(WIDTH, height, frame.title, frame.desc), ...lines, ...blocks, '</svg>', ''].join('\n');
}
