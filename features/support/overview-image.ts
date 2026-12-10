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
} from './svg-kit.js';

// docs/diagrams/overview.svg: architect-os on one page (journal §205). Six stations of our loop in one band, left to
// right, from a sentence to a merged commit; under them the return of a refused pass (reflect), what every station runs
// inside, and the MCP platform. Above the band, what the operator types at each station. Its shape is our own: a band
// and a return under it, not a circle with a model at its centre.
//
// Nothing here states a mark. Each station shows the mark of its one core brick, and one chip per brick of its card
// that is not `n/a`: `ready`, `gap` (its id) or `next`, at the place of that brick's slot in the card of the catalogue,
// so the picture says what is built as well as what is missing (journal §225). Each mark and each chip is one block of
// the image, and no block carries a count, so two pull requests that change two bricks change two blocks and merge. The
// station's name, commands and practices come from frame.json, its lines from overview.json; its height is fixed, and
// an overview taller than OVERVIEW_CAP is refused (OVERVIEW_TOO_TALL).

export const OVERVIEW_CAP = 900;
const WIDTH = 1400;
const LEFT = 24;
const RIGHT = 1376;
const STATION_W = 212;
const STATION_GAP = 16;
const PAD = 14;
const ROOM = STATION_W - 2 * PAD;
const CHIP_W = 56;
const CHIP_H = 24;
const CHIP_STEP_X = 64;
const CHIP_STEP_Y = 28;

/** One block of the image that a brick alone places: its mark (a negative slot), or its chip. */
interface Block {
  anchor: string;
  slot: number;
  lines: string[];
}

const ZONE_WASH: Record<string, string> = {
  host: COLOUR.hostWash,
  sandbox: COLOUR.isolatedWash,
  github: COLOUR.githubWash,
};

/** Where a card's slot sits in a chip grid of `columns`, from the grid's origin. */
function chipOrigin(x: number, y: number, slot: number, columns: number): { x: number; y: number } {
  return { x: x + (slot % columns) * CHIP_STEP_X, y: y + Math.floor(slot / columns) * CHIP_STEP_Y };
}

function chipBlock(brick: Brick, x: number, y: number, reasons: string[]): string[] {
  const label = brick.status === 'gap' ? brick.gap.join(' ') : brick.status;
  if (textWidth(label, SIZE.badge, true) > CHIP_W - 8)
    reasons.push(`bricks/${brick.id}.json: its chip "${label}" does not fit the ${CHIP_W} units of a chip`);
  const look = LOOK[brick.status];
  return [
    `<!-- chip ${brick.id} -->`,
    `<g id="chip-${brick.id}" role="group" aria-label="${escapeXml(`${brick.title} · ${badgeLabel(brick)}`)}">`,
    `<title>${escapeXml(`${brick.title} · ${badgeLabel(brick)}`)}</title>`,
    rect(x, y, CHIP_W, CHIP_H, {
      rx: '12',
      fill: look.wash,
      stroke: look.stroke,
      'stroke-dasharray': look.dash,
    }),
    text(x + CHIP_W / 2, y + 18, 'badge', label, { fill: look.stroke, weight: true, anchor: 'middle' }),
    '</g>',
  ];
}

function markBlock(brick: Brick, x: number, y: number): string[] {
  const look = LOOK[brick.status];
  const label = badgeLabel(brick);
  return [
    `<!-- mark ${brick.id} -->`,
    `<g id="mark-${brick.id}" role="group" aria-label="${escapeXml(`${brick.title} · ${label}`)}" data-status="${brick.status === 'n/a' ? 'na' : brick.status}">`,
    `<title>${escapeXml(`${brick.title} · ${label}`)}</title>`,
    ...badge(x, y, label, look.stroke, look.wash).lines,
    '</g>',
  ];
}

/** An item of a band: a box in the colour of its brick's mark, the label drawn by the frame inside it. */
function itemBlock(brick: Brick, x: number, y: number, w: number): string[] {
  const look = LOOK[brick.status];
  return [
    `<!-- mark ${brick.id} -->`,
    `<g id="mark-${brick.id}" role="group" aria-label="${escapeXml(`${brick.title} · ${badgeLabel(brick)}`)}">`,
    `<title>${escapeXml(`${brick.title} · ${badgeLabel(brick)}`)}</title>`,
    rect(x, y, w, 32, {
      rx: '6',
      fill: 'none',
      stroke: look.stroke,
      'stroke-width': look.width,
      'stroke-dasharray': look.dash,
    }),
    '</g>',
  ];
}

/** The overview, from the model; the reasons a text does not fit go to `reasons`. */
export function overviewImage(model: Model, reasons: string[]): string {
  const { overview, frame } = model;
  const bricks = new Map(model.bricks.map((b) => [b.id, b]));
  const anchorOf = (id: string) => frame.anchors.find((a) => a.id === id)!;
  const fit = (content: string, role: keyof typeof SIZE, room: number, bold: boolean, where: string) => {
    const width = textWidth(content, SIZE[role], bold);
    if (width > room)
      reasons.push(
        `overview.json: ${where} does not fit its room (${Math.ceil(width)} units, ${room} at most)`,
      );
  };
  const lines: string[] = [];
  const blocks: Block[] = [];
  const chipsOf = (anchor: string) =>
    model.bricks.filter((b) => b.anchor === anchor && b.status !== 'n/a').sort((a, b) => a.slot - b.slot);

  // Head: title, subtitle, legend.
  fit(overview.title, 'diagram-title', RIGHT - LEFT, true, 'the title');
  lines.push(text(LEFT, 40, 'diagram-title', overview.title, { weight: true }));
  fit(overview.subtitle, 'legend', RIGHT - LEFT, false, 'the subtitle');
  lines.push(text(LEFT, 66, 'legend', overview.subtitle, { fill: COLOUR.muted }));
  let x = LEFT;
  for (const status of ['ready', 'next', 'gap'] as const) {
    const drawn = badge(x, 72, status, LOOK[status].stroke, LOOK[status].wash);
    lines.push(...drawn.lines);
    x += drawn.width + 8;
  }
  fit(overview.legend, 'legend', RIGHT - x, false, 'the legend');
  lines.push(text(x + 4, 103, 'legend', overview.legend, { fill: COLOUR.muted }));

  // The operator, above each station.
  const stationX = (i: number) => LEFT + i * (STATION_W + STATION_GAP);
  lines.push(rect(LEFT, 122, RIGHT - LEFT, 30, { rx: '6', fill: COLOUR.clayWash, stroke: 'none' }));
  overview.stations.forEach((s, i) => {
    fit(s.operator, 'legend', STATION_W - 8, false, `stations[${i}].operator`);
    lines.push(
      text(stationX(i) + STATION_W / 2, 143, 'legend', s.operator, { fill: COLOUR.clay, anchor: 'middle' }),
    );
  });

  // The stations.
  const top = 170;
  const height = 352;
  const zones = ['host', 'host', 'sandbox', 'sandbox', 'host', 'github'];
  overview.stations.forEach((s, i) => {
    const anchor = anchorOf(s.anchor);
    const sx = stationX(i);
    const out: string[] = [
      `<!-- station ${s.anchor} -->`,
      `<g id="station-${s.anchor}" role="group" aria-label="${escapeXml(anchor.name)}">`,
    ];
    out.push(
      rect(sx, top, STATION_W, height, { rx: '10', fill: ZONE_WASH[zones[i]!]!, stroke: COLOUR.line }),
    );
    const name = `${anchor.number}. ${anchor.name}`;
    fit(name, 'brick-name', ROOM, true, `the name of ${s.anchor} in frame.json`);
    out.push(text(sx + PAD, top + 28, 'brick-name', name, { weight: true }));
    const textLines: { content: string; ink: boolean }[] = [];
    if (anchor.commands.length > 0) {
      const commands = wrap(anchor.commands.join(' · '), ROOM, SIZE['brick-text']) ?? [];
      textLines.push(...commands.map((c) => ({ content: c, ink: true })));
    }
    textLines.push(...s.lines.map((l) => ({ content: l, ink: false })));
    if (overview.readers.station === s.anchor) {
      const readers =
        wrap(`Read by: ${overview.readers.files.map((f) => f.label).join(', ')}`, ROOM, SIZE['brick-text']) ??
        [];
      textLines.push(...readers.map((r) => ({ content: r, ink: false })));
    }
    if (textLines.length > 4)
      reasons.push(`overview.json: stations[${i}] draws ${textLines.length} lines of text, 4 at most`);
    textLines.slice(0, 4).forEach((l, j) => {
      fit(l.content, 'brick-text', ROOM, false, `a line of stations[${i}]`);
      out.push(
        text(sx + PAD, top + 88 + j * 22, 'brick-text', l.content, {
          fill: l.ink ? COLOUR.ink : COLOUR.muted,
        }),
      );
    });
    const practice = wrap(anchor.practices.map(practiceWords).join('; '), ROOM, SIZE.legend);
    if (!practice || practice.length > 3)
      reasons.push(`frame.json: the practices of ${s.anchor} do not fit their 3 lines in the overview`);
    (practice ?? [])
      .slice(0, 3)
      .forEach((p, j) => out.push(text(sx + PAD, top + 180 + j * 20, 'legend', p, { fill: COLOUR.na })));
    out.push('</g>');
    lines.push(...out);
    if (i < overview.stations.length - 1) {
      const ay = top + 22;
      lines.push(
        `<path d="M${sx + STATION_W + 1} ${ay} H${sx + STATION_W + STATION_GAP - 2}" fill="none" stroke="${COLOUR.ink}" stroke-width="1.5" marker-end="url(#a)"/>`,
      );
    }
    const core = bricks.get(s.core);
    if (core) blocks.push({ slot: -1, anchor: s.anchor, lines: markBlock(core, sx + PAD, top + 26) });
    for (const chip of chipsOf(s.anchor)) {
      if (chip.slot >= 12) continue;
      const at = chipOrigin(sx + PAD, top + 234, chip.slot, 3);
      blocks.push({ slot: chip.slot, anchor: s.anchor, lines: chipBlock(chip, at.x, at.y, reasons) });
    }
  });

  // The spokes of the issuer: a dashed line from its station to each station whose code reads a sealed receipt.
  const stationIndex = (id: string) => overview.stations.findIndex((s) => s.anchor === id);
  const from = stationIndex(overview.readers.station);
  const reached = overview.readers.files.map((f) => stationIndex(f.station));
  if (from >= 0 && reached.length > 0) {
    const fx = stationX(from) + STATION_W / 2;
    const far = Math.max(...reached.map((r) => stationX(r) + STATION_W / 2));
    const spokes = [
      `<g id="spokes" role="group" aria-label="${escapeXml(`The sealed receipt, read by ${overview.readers.files.map((f) => f.label).join(', ')}`)}">`,
    ];
    spokes.push(
      `<path d="M${fx} ${top} V160 H${far}" fill="none" stroke="${COLOUR.muted}" stroke-width="1.5" stroke-dasharray="4 4"/>`,
    );
    for (const r of new Set(reached))
      spokes.push(
        `<path d="M${stationX(r) + STATION_W / 2} 160 V${top - 1}" fill="none" stroke="${COLOUR.muted}" stroke-width="1.5" stroke-dasharray="4 4" marker-end="url(#a)"/>`,
      );
    spokes.push('</g>');
    lines.push(...spokes);
  }

  // The return: a refused pass goes to reflect, and comes back to the admission; a merge is judged again.
  const reflectTop = top + height + 14;
  const reflectH = 100;
  const reflect = anchorOf(overview.reflect.anchor);
  lines.push(`<!-- station ${reflect.id} -->`);
  lines.push(`<g id="station-${reflect.id}" role="group" aria-label="${escapeXml(reflect.name)}">`);
  lines.push(
    rect(LEFT, reflectTop, RIGHT - LEFT, reflectH, { rx: '10', fill: COLOUR.hostWash, stroke: COLOUR.line }),
  );
  const reflectName = `${reflect.number}. ${reflect.name}`;
  fit(reflectName, 'section-title', 220, true, `the name of ${reflect.id} in frame.json`);
  lines.push(text(LEFT + PAD, reflectTop + 30, 'section-title', reflectName, { weight: true }));
  const textX = LEFT + 260;
  const chipsX = 936;
  overview.reflect.lines.forEach((l, j) => {
    fit(l, 'brick-text', chipsX - textX - 16, false, `reflect.lines[${j}]`);
    lines.push(text(textX, reflectTop + 26 + j * 22, 'brick-text', l, { fill: COLOUR.muted }));
  });
  const reflectPractice = `Playbook: ${reflect.practices.map(practiceWords).join('; ')}`;
  fit(reflectPractice, 'legend', chipsX - textX - 16, false, `the practices of ${reflect.id} in frame.json`);
  lines.push(text(textX, reflectTop + 26 + 3 * 22, 'legend', reflectPractice, { fill: COLOUR.na }));
  lines.push('</g>');
  const down = (i: number, dx: number, dash: boolean) =>
    `<path d="M${stationX(i) + STATION_W / 2 + dx} ${top + height + 1} V${reflectTop - 2}" fill="none" stroke="${COLOUR.ink}" stroke-width="1.5"${dash ? ' stroke-dasharray="4 4"' : ''} marker-end="url(#a)"/>`;
  const up = (i: number, dx: number) =>
    `<path d="M${stationX(i) + STATION_W / 2 + dx} ${reflectTop - 1} V${top + height + 2}" fill="none" stroke="${COLOUR.ink}" stroke-width="1.5" marker-end="url(#a)"/>`;
  lines.push(down(stationIndex(overview.reflect.from), 0, false));
  lines.push(up(stationIndex(overview.reflect.to), 0));
  lines.push(down(stationIndex(overview.reflect.merged), 0, true));
  const reflectCore = bricks.get(overview.reflect.core);
  if (reflectCore)
    blocks.push({ slot: -1, anchor: reflect.id, lines: markBlock(reflectCore, LEFT + PAD, reflectTop + 34) });
  for (const chip of chipsOf(reflect.id)) {
    if (chip.slot >= 12) continue;
    const at = chipOrigin(chipsX, reflectTop + 22, chip.slot, 6);
    blocks.push({ slot: chip.slot, anchor: reflect.id, lines: chipBlock(chip, at.x, at.y, reasons) });
  }

  // The two bands: what every station runs inside, and the MCP platform.
  let bandTop = reflectTop + reflectH + 14;
  const bands: [Anchor, { brick: string; label: string }[], string][] = [
    [anchorOf(overview.foundation.anchor), overview.foundation.items, ''],
    [anchorOf(overview.platform.anchor), overview.platform.items, overview.platform.note],
  ];
  bands.forEach(([anchor, items, note], b) => {
    // Five items to a row: a band of more items is taller, and the overview's cap refuses it past one page.
    const perRow = Math.min(Math.max(items.length, 1), 5);
    const itemRows = Math.ceil(items.length / perRow);
    const bandH = (note === '' ? 92 : 100) + (itemRows - 1) * 40;
    lines.push(`<!-- band ${anchor.id} -->`);
    lines.push(`<g id="band-${anchor.id}" role="group" aria-label="${escapeXml(anchor.name)}">`);
    lines.push(
      rect(LEFT, bandTop, RIGHT - LEFT, bandH, { rx: '10', fill: COLOUR.wash, stroke: COLOUR.line }),
    );
    const name = `${anchor.number}. ${anchor.name}`;
    fit(name, 'section-title', chipsX - LEFT - 2 * PAD, true, `the name of ${anchor.id} in frame.json`);
    lines.push(text(LEFT + PAD, bandTop + 28, 'section-title', name, { weight: true }));
    const practice = `Playbook: ${anchor.practices.map(practiceWords).join('; ')}`;
    fit(practice, 'legend', RIGHT - chipsX - PAD, false, `the practices of ${anchor.id} in frame.json`);
    lines.push(text(RIGHT - PAD, bandTop + 26, 'legend', practice, { fill: COLOUR.na, anchor: 'end' }));
    const itemW = Math.floor((chipsX - LEFT - 2 * PAD - 16) / perRow) - 8;
    items.forEach((item, i) => {
      const ix = LEFT + PAD + (i % perRow) * (itemW + 8);
      const iy = bandTop + Math.floor(i / perRow) * 40;
      fit(
        item.label,
        'brick-text',
        itemW - 16,
        false,
        `${anchor.id === overview.foundation.anchor ? 'foundation' : 'platform'}.items[${i}].label`,
      );
      lines.push(text(ix + itemW / 2, iy + 60, 'brick-text', item.label, { anchor: 'middle' }));
      const brick = bricks.get(item.brick);
      if (brick)
        blocks.push({ slot: -1 - i, anchor: anchor.id, lines: itemBlock(brick, ix, iy + 38, itemW) });
    });
    if (note !== '') {
      fit(note, 'legend', chipsX - LEFT - 2 * PAD, false, 'platform.note');
      lines.push(text(LEFT + PAD, bandTop + bandH - 8, 'legend', note, { fill: COLOUR.muted }));
    }
    lines.push('</g>');
    for (const chip of chipsOf(anchor.id)) {
      if (chip.slot >= 12) continue;
      const at = chipOrigin(chipsX, bandTop + 38, chip.slot, 6);
      blocks.push({ slot: chip.slot, anchor: anchor.id, lines: chipBlock(chip, at.x, at.y, reasons) });
    }
    bandTop += bandH + 14;
  });
  fit(overview.footer, 'legend', RIGHT - LEFT, false, 'the footer');
  lines.push(text(LEFT, bandTop + 14, 'legend', overview.footer, { fill: COLOUR.muted }));
  const total = bandTop + 30;
  if (total > OVERVIEW_CAP)
    reasons.push(`OVERVIEW_TOO_TALL: the overview is ${total} units tall, ${OVERVIEW_CAP} at most`);
  // A chip of a card past the twelve places of the grid has no place: the catalogue refuses its slot already.
  // Each card's marks, then its twelve places, each opened by a line no brick changes: a chip that comes or goes
  // changes the lines of its own place alone, so two chips of neighbouring slots still merge.
  const anchors = [
    ...overview.stations.map((s) => s.anchor),
    reflect.id,
    overview.foundation.anchor,
    overview.platform.anchor,
  ];
  const ordered: string[] = [];
  for (const anchor of anchors) {
    const own = blocks.filter((b) => b.anchor === anchor);
    for (const mark of own.filter((b) => b.slot < 0).sort((a, b) => b.slot - a.slot))
      ordered.push(...mark.lines);
    for (let place = 0; place < 12; place += 1) {
      ordered.push(`<!-- place ${anchor} ${place} -->`);
      for (const chip of own.filter((b) => b.slot === place)) ordered.push(...chip.lines);
    }
  }
  return [...svgHead(WIDTH, total, overview.title, overview.desc), ...lines, ...ordered, '</svg>', ''].join(
    '\n',
  );
}
