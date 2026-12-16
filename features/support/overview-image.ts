import { ANCHOR_SLOTS_MAX, type Anchor, type Brick, type Model } from './architecture-files.js';
import {
  FAMILY,
  PAPER,
  PAPER_LOOK,
  ZONE,
  along,
  closedCubics,
  cubicLength,
  inside,
  measure,
  paperHead,
  paperLegend,
  round,
  say,
  sheet,
  smoothClosed,
  square,
  type Cubic,
  type PaperRole,
  type Point,
} from './paper-kit.js';
import { badgeLabel, escapeXml } from './svg-kit.js';

// docs/diagrams/overview.svg: architect-os on one page (journal §205, drawn as the maquette V3 the owner chose on
// 16 December 2026, journals §258 and §261). The request crosses six stations along one path that meanders through the
// zones where they run: the host, the isolated basin where the builder and the checks hold no key, back up through the
// host, and over to GitHub, where it merges. A refused pass loops back through reflect; what every station runs inside
// and the MCP platform are the ground under the path. The geometry is data: overview.json's `layout` places each node,
// each sheet, reflect and the terrain. A sheet that overlaps another thing drawn, straddles the outline of a zone, sits
// in another zone than its station's, or lies over the path, is refused by its name.
//
// Nothing here states a mark. Each brick of a card that is not `n/a` draws one square at the place of its slot, in a
// row of twelve: filled green when ready, amber for a gap, a dashed outline when next (journal §225). Under the row,
// the word of the station's core brick and the ids of the card's other gaps. Each square is one block of the image,
// and no block carries a count, so two pull requests that change two bricks change two blocks and merge; the line of
// a card's gaps is one block, which two pull requests that both change the gaps of one card change together. The
// motion (the path lit as the request passes, the request riding it with what it carries) is one group a reader who
// asks for less motion does not see; the picture without it says everything.

export const OVERVIEW_CAP = 1700;
/** Every card holds the places of the most an anchor can hold in frame.json, whether a brick fills them or not. */
const PLACES = ANCHOR_SLOTS_MAX;
const SQUARE_STEP = 16;
const ROW_W = PLACES * SQUARE_STEP - 4;
const PAD = 24;
const NODE_R = 21;
const CYCLE = 22;
const RUN = 0.84;

type Box = { x: number; y: number; w: number; h: number; what: string };

/** One block of the image that a brick alone places: its square (its slot), or a word under the row (a negative slot). */
interface Block {
  anchor: string;
  slot: number;
  lines: string[];
}

const describe = (brick: Brick) => escapeXml(`${brick.title} · ${badgeLabel(brick)}`);

function squareBlock(brick: Brick, x: number, y: number): string[] {
  return [
    `<!-- chip ${brick.id} -->`,
    `<g id="chip-${brick.id}" role="group" aria-label="${describe(brick)}">`,
    `<title>${describe(brick)}</title>`,
    square(x, y, brick.status),
    '</g>',
  ];
}

/** The word of a core brick, the first badge of a group that declares its status. */
function markBlock(brick: Brick, x: number, y: number, anchor: 'start' | 'middle'): string[] {
  const look = PAPER_LOOK[brick.status];
  return [
    `<!-- mark ${brick.id} -->`,
    `<g id="mark-${brick.id}" role="group" aria-label="${describe(brick)}" data-status="${brick.status === 'n/a' ? 'na' : brick.status}">`,
    `<title>${describe(brick)}</title>`,
    say(x, y, 'badge', badgeLabel(brick), { fill: look.stroke, ...(anchor === 'middle' ? { anchor } : {}) }),
    '</g>',
  ];
}

/** The ids of the gaps of a card but its core brick's, in the order of their slots. */
function gapsBlock(anchor: string, gaps: Brick[], x: number, y: number, align: 'start' | 'end'): string[] {
  if (gaps.length === 0) return [];
  const label = `gap ${gaps.flatMap((b) => b.gap).join(' ')}`;
  return [
    `<!-- gaps ${anchor} -->`,
    `<g id="gaps-${anchor}" role="group" aria-label="${escapeXml(gaps.map((b) => `${b.title} · ${badgeLabel(b)}`).join('; '))}" data-status="gap">`,
    say(x, y, 'badge', label, { fill: PAPER.gap, ...(align === 'end' ? { anchor: 'end' } : {}) }),
    '</g>',
  ];
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const within = (p: Point, b: Box) => p[0] > b.x && p[0] < b.x + b.w && p[1] > b.y && p[1] < b.y + b.h;
const corners = (b: Box): Point[] => [
  [b.x, b.y],
  [b.x + b.w, b.y],
  [b.x + b.w, b.y + b.h],
  [b.x, b.y + b.h],
];

/** The overview, from the model; the reasons a text does not fit, or a thing drawn does not sit, go to `reasons`. */
export function overviewImage(model: Model, reasons: string[]): string {
  const { overview, frame } = model;
  const { layout } = overview;
  const W = layout.width;
  const bricks = new Map(model.bricks.map((b) => [b.id, b]));
  const anchorOf = (id: string) => frame.anchors.find((a) => a.id === id)!;
  const width = (content: string, role: PaperRole) => measure(content, role) ?? 0;
  const fit = (content: string, role: PaperRole, room: number, where: string) => {
    const w = measure(content, role);
    if (w === undefined)
      reasons.push(`overview.json: ${where} holds a character the measure of its font does not hold`);
    else if (w > room)
      reasons.push(`overview.json: ${where} does not fit its room (${Math.ceil(w)} units, ${room} at most)`);
  };
  const squaresOf = (anchor: string) =>
    model.bricks.filter((b) => b.anchor === anchor && b.status !== 'n/a').sort((a, b) => a.slot - b.slot);
  const lines: string[] = [];
  const blocks: Block[] = [];
  const boxes: Box[] = [];
  const motion: string[] = [];
  /** The squares of a card in their row, then under it the word of its core brick and the ids of its other gaps. */
  const row = (
    anchor: string,
    x: number,
    y: number,
    core: Brick | undefined,
    align: 'card' | 'centre' | 'band',
  ) => {
    for (const b of squaresOf(anchor))
      blocks.push({ anchor, slot: b.slot, lines: squareBlock(b, x + b.slot * SQUARE_STEP, y) });
    const gaps = squaresOf(anchor).filter((b) => b.status === 'gap' && b.id !== core?.id);
    const under = y + 43;
    const coreWidth = core ? width(badgeLabel(core), 'badge') : 0;
    const gapsWidth = gaps.length > 0 ? width(`gap ${gaps.flatMap((b) => b.gap).join(' ')}`, 'badge') : 0;
    const need = coreWidth + gapsWidth + (core && gaps.length > 0 ? 16 : 0);
    if (need > ROW_W)
      reasons.push(
        `overview.json: the marks of ${anchor} do not fit the line under its row (${Math.ceil(need)} units, ${ROW_W} at most)`,
      );
    if (core) blocks.push({ anchor, slot: -1, lines: markBlock(core, x, under, 'start') });
    const right = align === 'band' ? x : x + ROW_W;
    blocks.push({
      anchor,
      slot: -2,
      lines: gapsBlock(anchor, gaps, right, under, align === 'band' ? 'start' : 'end'),
    });
  };

  // The lockup: the kicker, the title, the accent rule, the lead.
  fit(overview.kicker, 'label', W - 128, 'the kicker');
  lines.push(say(64, 70, 'label', overview.kicker, { fill: PAPER.quiet }));
  fit(overview.title, 'diagram-title', W - 128, 'the title');
  lines.push(say(64, 124, 'diagram-title', overview.title));
  lines.push(
    `<path d="M64 146H180" fill="none" stroke="${PAPER.accent}" stroke-width="2"/>`,
    `<circle cx="186" cy="146" r="3" fill="${PAPER.accent}"/>`,
  );
  overview.lead.forEach((l, i) => {
    fit(l, 'brick-text', W - 128, `lead[${i}]`);
    lines.push(say(64, 180 + i * 24, 'brick-text', l, { fill: PAPER.text }));
  });
  const lockupWidth = Math.max(
    width(overview.kicker, 'label'),
    width(overview.title, 'diagram-title'),
    ...overview.lead.map((l) => width(l, 'brick-text')),
  );
  boxes.push({
    x: 64,
    y: 56,
    w: Math.ceil(lockupWidth),
    h: 108 + overview.lead.length * 24,
    what: 'the title',
  });

  // The terrain: the zones of the stations that are not the host, each a soft region under its nodes, its word inside.
  const zoneRings = layout.terrain.map((region) => ({
    zone: region.zone,
    ring: along(closedCubics(region.points), 24),
  }));
  for (const region of layout.terrain) {
    const zone = ZONE[region.zone];
    lines.push(
      `<path d="${smoothClosed(region.points)}" fill="${region.zone === 'sandbox' ? PAPER.isolatedWash : PAPER.githubWash}" stroke="${zone.ink}" stroke-width="1.6" stroke-dasharray="1 5" stroke-linecap="round"/>`,
    );
    const note = overview.zones[region.zone];
    const [wx, wy] = region.word;
    lines.push(say(wx, wy, 'label', zone.word, { fill: zone.ink, anchor: 'middle' }));
    fit(note, 'legend', 520, `zones.${region.zone}`);
    lines.push(say(wx, wy - 22, 'legend', note, { fill: zone.ink, anchor: 'middle' }));
    const w = Math.max(width(zone.word, 'label'), width(note, 'legend'));
    boxes.push({ x: wx - w / 2, y: wy - 36, w, h: 40, what: `the word of the zone ${region.zone}` });
  }
  const [hx, hy] = layout.host;
  lines.push(say(hx, hy, 'label', ZONE.host.word, { fill: ZONE.host.ink }));
  fit(overview.zones.host, 'legend', 300, 'zones.host');
  lines.push(say(hx, hy - 22, 'legend', overview.zones.host, { fill: ZONE.host.ink }));
  boxes.push({
    x: hx,
    y: hy - 36,
    w: Math.max(width(ZONE.host.word, 'label'), width(overview.zones.host, 'legend')),
    h: 40,
    what: 'the word of the host',
  });

  // The path of the request: one cubic per hop, its handles along each node's tangent, to main.
  const points: Point[] = [...layout.nodes, layout.end];
  const tangents: Point[] = [...layout.tangents, [1, 0]];
  const segments: Cubic[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i]!;
    const p3 = points[i + 1]!;
    const h = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]) * 0.42;
    segments.push([
      p0,
      [p0[0] + tangents[i]![0] * h, p0[1] + tangents[i]![1] * h],
      [p3[0] - tangents[i + 1]![0] * h, p3[1] - tangents[i + 1]![1] * h],
      p3,
    ]);
  }
  const track =
    `M${round(points[0]![0])} ${round(points[0]![1])}` +
    segments
      .map(
        ([, c1, c2, p3]) =>
          `C${round(c1[0])} ${round(c1[1])} ${round(c2[0])} ${round(c2[1])} ${round(p3[0])} ${round(p3[1])}`,
      )
      .join('');
  const lengths = segments.map(cubicLength);
  // The dash that lights the track is one stroke at least as long as the track as written, so it never draws as a
  // dashed note (architecture-loop.py measures the written geometry the same way): its length is measured on the
  // rounded points and rounded up.
  const written = segments
    .map(
      ([a, b, c, d]): Cubic =>
        [a, b, c, d].map(([x, y]): Point => [Number(round(x)), Number(round(y))]) as unknown as Cubic,
    )
    .reduce((sum, s) => sum + cubicLength(s), 0);
  const dash = String(Math.ceil(written * 10) / 10);
  const total = lengths.reduce((a, b) => a + b, 0);
  const atNode = layout.nodes.map((_, i) => lengths.slice(0, i).reduce((a, b) => a + b, 0));
  const arrive = layout.nodes.map((_, i) => (i / (layout.nodes.length - 1)) * RUN);

  // The stations: a sheet on the outer side of each bend, a dotted leader from its node.
  const sheets: { box: Box; zone: 'host' | 'sandbox' | 'github' }[] = [];
  overview.stations.forEach((s, i) => {
    const anchor = anchorOf(s.anchor);
    const card = layout.cards[i]!;
    const zone = ZONE[s.zone];
    const room = card.w - 2 * PAD;
    const squaresTop = card.y + 123 + 21 * Math.max(s.lines.length - 1, 0);
    const h = squaresTop - card.y + 48;
    const box = { x: card.x, y: card.y, w: card.w + 2, h: h + 6, what: `the sheet of ${s.anchor}` };
    boxes.push(box);
    sheets.push({ box, zone: s.zone });

    // The leader from the node to the nearest corner of the sheet, drawn under the sheet.
    const [nx, ny] = layout.nodes[i]!;
    const cx = Math.abs(nx - card.x) < Math.abs(nx - (card.x + card.w)) ? card.x + 18 : card.x + card.w - 18;
    const cy = Math.abs(ny - card.y) < Math.abs(ny - (card.y + h)) ? card.y + 18 : card.y + h - 18;
    lines.push(
      `<path d="M${round(nx)} ${round(ny)}L${round(cx)} ${round(cy)}" fill="none" stroke="${PAPER.rule}" stroke-width="1.2" stroke-dasharray="2 3"/>`,
    );

    // The readers of the sealed receipt are said to a screen reader by the station that seals it, in characters the
    // image may hold.
    if (
      overview.readers.station === s.anchor &&
      overview.readers.files.some((f) => measure(f.label, 'label') === undefined)
    )
      reasons.push(
        `overview.json: the readers of ${s.anchor} hold a character the measure of its font does not hold`,
      );
    const read =
      overview.readers.station === s.anchor && overview.readers.files.length > 0
        ? `; the sealed receipt is read by ${overview.readers.files.map((f) => f.label).join(', ')}`
        : '';
    lines.push(
      `<!-- station ${s.anchor} -->`,
      `<g id="station-${s.anchor}" role="group" aria-label="${escapeXml(`${anchor.number}. ${anchor.name}${read}`)}">`,
      ...sheet(card.x, card.y, card.w, h, card.radii, zone.sheet),
      `<circle cx="${round(card.x + PAD + 2)}" cy="${round(card.y + 27)}" r="4" fill="${zone.ink}"/>`,
      say(card.x + PAD + 14, card.y + 31, 'label', zone.word, { fill: zone.ink }),
    );
    fit(s.operator, 'brick-text', room - 14 - width(zone.word, 'label') - 16, `stations[${i}].operator`);
    lines.push(
      say(card.x + card.w - PAD, card.y + 31, 'brick-text', s.operator, {
        fill: PAPER.accentInk,
        anchor: 'end',
      }),
    );
    fit(anchor.name, 'section-title', room, `the name of ${s.anchor} in frame.json`);
    lines.push(say(card.x + PAD, card.y + 70, 'section-title', anchor.name));
    s.lines.forEach((l, j) => {
      fit(l, 'brick-text', room, `a line of stations[${i}]`);
      lines.push(say(card.x + PAD, card.y + 98 + j * 21, 'brick-text', l, { fill: PAPER.text }));
    });
    if (ROW_W > room)
      reasons.push(
        `overview.json: the sheet of ${s.anchor} is narrower than its row of squares (${room} units, ${ROW_W} at least)`,
      );
    lines.push('</g>');
    row(s.anchor, card.x + PAD, squaresTop, bricks.get(s.core), 'card');
  });

  // The return: a refused pass loops from the checks back to the admission, over reflect.
  const stationIndex = (id: string) => overview.stations.findIndex((s) => s.anchor === id);
  const from = layout.nodes[stationIndex(overview.reflect.from)];
  const to = layout.nodes[stationIndex(overview.reflect.to)];
  const reflect = anchorOf(overview.reflect.anchor);
  let loop = '';
  let loopCubics: Cubic[] = [];
  if (from && to) {
    const [vx, vy] = layout.via;
    const rounded = (p: Point): Point => [Number(round(p[0])), Number(round(p[1]))];
    const raw: Cubic[] = [
      [from, [from[0], vy - (vy - from[1]) * 0.1], [vx + (from[0] - vx) * 0.6, vy], [vx, vy]],
      [
        [vx, vy],
        [vx - (vx - to[0]) * 0.5, vy],
        [to[0] + 40, to[1] + 40],
        [to[0] + 18, to[1] + 12],
      ],
    ];
    loopCubics = raw.map(([a, b, c, d]): Cubic => [rounded(a), rounded(b), rounded(c), rounded(d)]);
    loop =
      `M${round(from[0])} ${round(from[1])}` +
      loopCubics.map(([, c1, c2, p]) => `C${c1[0]} ${c1[1]} ${c2[0]} ${c2[1]} ${p[0]} ${p[1]}`).join('');
    lines.push(
      `<path d="${loop}" fill="none" stroke="${PAPER.accent}" stroke-width="1.8" stroke-dasharray="5 6" marker-end="url(#p)"/>`,
    );
  }
  // Reflect is drawn on the desk, centred on its point, with no sheet: its name, its line, its row.
  const [rx, ry] = layout.reflect;
  const reflectName = `${reflect.number} ${reflect.name}`;
  const reflectWidth = Math.max(
    ROW_W,
    width(reflectName, 'section-title'),
    ...overview.reflect.lines.map((l) => width(l, 'brick-text')),
  );
  const reflectRowTop = ry + 16 + 24 * overview.reflect.lines.length;
  const reflectBox = {
    x: rx - reflectWidth / 2,
    y: ry - 26,
    w: reflectWidth,
    h: reflectRowTop + 48 - (ry - 26),
    what: `the words of ${reflect.id}`,
  };
  boxes.push(reflectBox);
  sheets.push({ box: reflectBox, zone: 'host' });
  lines.push(
    `<!-- station ${reflect.id} -->`,
    `<g id="station-${reflect.id}" role="group" aria-label="${escapeXml(`${reflect.number}. ${reflect.name}`)}">`,
  );
  fit(reflectName, 'section-title', 600, `the name of ${reflect.id} in frame.json`);
  lines.push(say(rx, ry, 'section-title', reflectName, { anchor: 'middle' }));
  overview.reflect.lines.forEach((l, j) => {
    fit(l, 'brick-text', 600, `reflect.lines[${j}]`);
    lines.push(say(rx, ry + 24 + j * 24, 'brick-text', l, { fill: PAPER.text, anchor: 'middle' }));
  });
  lines.push('</g>');
  row(reflect.id, rx - ROW_W / 2, reflectRowTop, bricks.get(overview.reflect.core), 'centre');

  // The ground: what every station runs inside, then the platform the loop builds, as strata under the path.
  let groundTop = layout.ground;
  const wave = (y: number, amp: number, phase: number) => {
    const p: string[] = [];
    for (let x = 0; x <= W; x += 40) p.push(`${x} ${round(y + amp * Math.sin(x / 260 + phase))}`);
    return `M${p.join(' L')}`;
  };
  const bands: [Anchor, { brick: string; label: string }[], string, string][] = [
    [anchorOf(overview.foundation.anchor), overview.foundation.items, '', PAPER.ground],
    [anchorOf(overview.platform.anchor), overview.platform.items, overview.platform.note, PAPER.groundDeep],
  ];
  const rowX = W - 324;
  const strataHeights = bands.map(([, , note]) => (note === '' ? 125 : 150));
  const height = groundTop + strataHeights.reduce((a, b) => a + b, 0) + 40;
  bands.forEach(([anchor, items, note, fill], b) => {
    const top = groundTop;
    lines.push(
      `<path d="${wave(top, 9 - 2 * b, 0.4 + 1.3 * b)} L${W} ${height} L0 ${height} Z" fill="${fill}"/>`,
      `<path d="${wave(top, 9 - 2 * b, 0.4 + 1.3 * b)}" fill="none" stroke="${PAPER.rule}" stroke-width="1.2"/>`,
      `<!-- band ${anchor.id} -->`,
      `<g id="band-${anchor.id}" role="group" aria-label="${escapeXml(`${anchor.number}. ${anchor.name}`)}">`,
      say(64, top + 45, 'brick-name', String(anchor.number), { fill: PAPER.quiet }),
    );
    fit(anchor.name, 'section-title', rowX - 92 - 24, `the name of ${anchor.id} in frame.json`);
    lines.push(say(92, top + 45, 'section-title', anchor.name));
    let x = 92;
    items.forEach((item, i) => {
      const key = anchor.id === overview.foundation.anchor ? 'foundation' : 'platform';
      const w = Math.ceil(width(item.label, 'brick-text')) + 36;
      fit(item.label, 'brick-text', 300, `${key}.items[${i}].label`);
      const brick = bricks.get(item.brick);
      // An item is a word of the band; its brick says its mark by its square, and its title to whoever points at it.
      lines.push(
        `<g id="item-${item.brick}" role="group" aria-label="${brick ? describe(brick) : escapeXml(item.label)}">`,
        ...(brick ? [`<title>${describe(brick)}</title>`] : []),
        `<rect x="${x}" y="${round(top + 61)}" width="${w}" height="34" rx="17" fill="${PAPER.sheet}" stroke="${PAPER.hair}"/>`,
        say(x + w / 2, top + 83, 'brick-text', item.label, { anchor: 'middle' }),
        '</g>',
      );
      x += w + 12;
    });
    if (x > rowX - 16)
      reasons.push(
        `overview.json: the items of ${anchor.id} run into its squares (${x} units, ${rowX - 16} at most)`,
      );
    if (note !== '') {
      fit(note, 'brick-text', rowX - 92 - 24, 'platform.note');
      lines.push(say(92, top + 122, 'brick-text', note, { fill: PAPER.text }));
    }
    lines.push('</g>');
    row(anchor.id, rowX, top + 33, undefined, 'band');
    groundTop += strataHeights[b]!;
  });

  // The legend, on the deepest stratum.
  const legend = paperLegend(64, height - 18);
  lines.push(...legend.lines);
  fit(overview.legend, 'legend', W - 128 - legend.width, 'the legend');
  lines.push(say(64 + legend.width, height - 18, 'legend', overview.legend, { fill: PAPER.quiet }));

  // The word the request carries, where it starts: the first frame of the motion, and so a thing drawn.
  const [sx, sy] = layout.nodes[0]!;
  boxes.push({ x: sx - 62, y: sy - 52, w: 124, h: 24, what: 'the word the request carries at its start' });

  // Each thing drawn sits apart from the others, above the ground, inside the image.
  for (const [i, a] of boxes.entries()) {
    if (a.x < 0 || a.y < 0 || a.x + a.w > W || a.y + a.h > layout.ground)
      reasons.push(`overview.json: layout puts ${a.what} outside the room above the ground`);
    for (const b of boxes.slice(i + 1))
      if (overlaps(a, b)) reasons.push(`overview.json: layout puts ${a.what} over ${b.what}`);
  }
  // A sheet lies inside the zone of its station, or, for the host, outside every zone: never across an outline.
  for (const { box, zone } of sheets)
    for (const { zone: z, ring } of zoneRings) {
      const ins = corners(box).map((c) => inside(c, ring));
      if (ring.some((p) => within(p, box)) || (ins.some((v) => v) && !ins.every((v) => v)))
        reasons.push(`overview.json: layout puts ${box.what} across the outline of the zone ${z}`);
      else if (ins.every((v) => v) !== (zone === z))
        reasons.push(
          zone === z
            ? `overview.json: layout puts ${box.what} outside the zone ${z} of its station`
            : `overview.json: layout puts ${box.what} inside the zone ${z}, not the zone of its station`,
        );
    }
  // The nodes of the path, and main, sit off every thing drawn: a node over a sheet hides its text or its squares.
  const stops: [string, Point][] = [
    ...overview.stations.map((st, i): [string, Point] => [`the node of ${st.anchor}`, layout.nodes[i]!]),
    ['main', layout.end],
  ];
  for (const [what, [x, y]] of stops)
    for (const b of boxes)
      if (overlaps({ x: x - NODE_R, y: y - NODE_R, w: 2 * NODE_R, h: 2 * NODE_R, what }, b))
        reasons.push(`overview.json: layout puts ${what} over ${b.what}`);
  // The path and the return run on the desk, never under a sheet or a word.
  for (const [what, cubics] of [
    ['the path', segments],
    ['the return', loopCubics],
  ] as const)
    for (const b of boxes)
      if (along(cubics).some((p) => within(p, b)))
        reasons.push(`overview.json: layout runs ${what} under ${b.what}`);
  if (height > OVERVIEW_CAP)
    reasons.push(`OVERVIEW_TOO_TALL: the overview is ${height} units tall, ${OVERVIEW_CAP} at most`);

  // The track, then the motion, then the nodes and main over it: the request rides under each node it reaches.
  lines.push(
    `<path d="${track}" fill="none" stroke="${PAPER.rule}" stroke-width="2.2" stroke-linecap="round"/>`,
  );
  const dur = `${CYCLE}s`;
  const t = (f: number) => (round(f * 10000) === '0' ? '0' : String(Math.round(f * 10000) / 10000));
  const lit = [
    dash,
    ...atNode.slice(1).map((a) => round(total - a)),
    round(total - atNode.at(-1)!),
    round(total - atNode.at(-1)!),
  ];
  const litTimes = ['0', ...arrive.slice(1).map(t), t(0.97), '1'];
  motion.push(
    `<path d="${track}" fill="none" stroke="${PAPER.accent}" stroke-width="3.2" stroke-linecap="round" stroke-dasharray="${dash} ${dash}" stroke-dashoffset="${dash}">`,
    `<animate attributeName="stroke-dashoffset" dur="${dur}" repeatCount="indefinite" values="${lit.join(';')}" keyTimes="${litTimes.join(';')}" calcMode="linear"/>`,
    `<animate attributeName="opacity" dur="${dur}" repeatCount="indefinite" values="1;1;0;0" keyTimes="0;${t(0.95)};${t(0.97)};1" calcMode="linear"/>`,
    '</path>',
  );
  layout.nodes.forEach(([nx, ny], i) => {
    const a = arrive[i]!;
    const b = Math.min(a + 0.09, 0.999);
    motion.push(
      `<circle cx="${round(nx)}" cy="${round(ny)}" r="${NODE_R}" fill="none" stroke="${PAPER.accent}" stroke-width="2" opacity="0">`,
      `<animate attributeName="r" dur="${dur}" repeatCount="indefinite" values="${NODE_R};${NODE_R};44;44" keyTimes="0;${t(a)};${t(b)};1" calcMode="linear"/>`,
      `<animate attributeName="opacity" dur="${dur}" repeatCount="indefinite" values="0;0.9;0;0" keyTimes="0;${t(Math.min(a + 0.005, b))};${t(b)};1" calcMode="linear"/>`,
      '</circle>',
    );
  });
  const frac = atNode.map((a) => t(a / total));
  motion.push(
    '<g>',
    `<animateMotion dur="${dur}" repeatCount="indefinite" path="${track}" keyPoints="${[...frac, frac.at(-1)!, '1'].join(';')}" keyTimes="${[...arrive.map(t), t(arrive.at(-1)! + 0.04), '1'].join(';')}" calcMode="linear"/>`,
    `<circle cx="0" cy="0" r="7" fill="${PAPER.accent}"/>`,
    `<circle cx="0" cy="0" r="2.6" fill="${PAPER.sheet}"/>`,
    `<rect x="-62" y="-52" width="124" height="24" rx="12" fill="${PAPER.accentWash}"/>`,
  );
  overview.stations.forEach((s, i) => {
    fit(s.carries, 'badge', 116, `stations[${i}].carries`);
    const lo = arrive[i]!;
    const hi = i + 1 < arrive.length ? arrive[i + 1]! : 1;
    const values = i === 0 ? '1;0;0' : i === arrive.length - 1 ? '0;1' : '0;1;0;0';
    const times = i === 0 ? `0;${t(hi)};1` : i === arrive.length - 1 ? `0;${t(lo)}` : `0;${t(lo)};${t(hi)};1`;
    motion.push(
      `<text x="0" y="-35.5" data-type-role="badge" font-family="${FAMILY.mono}" font-size="12" font-weight="600" text-anchor="middle" fill="${PAPER.accentInk}" opacity="0">${escapeXml(s.carries)}<animate attributeName="opacity" dur="${dur}" repeatCount="indefinite" values="${values}" keyTimes="${times}" calcMode="discrete"/></text>`,
    );
  });
  motion.push('</g>');
  if (loop !== '') {
    const rb = arrive[stationIndex(overview.reflect.from)]! + 0.02;
    motion.push(
      '<g opacity="0">',
      `<animate attributeName="opacity" dur="${dur}" repeatCount="indefinite" values="0;1;0;0" keyTimes="0;${t(rb)};${t(rb + 0.13)};1" calcMode="discrete"/>`,
      `<animateMotion dur="${dur}" repeatCount="indefinite" path="${loop}" keyPoints="0;0;1;1" keyTimes="0;${t(rb)};${t(rb + 0.13)};1" calcMode="linear"/>`,
      `<circle cx="0" cy="0" r="5" fill="none" stroke="${PAPER.accent}" stroke-width="2"/>`,
      '</g>',
    );
  }
  const nodes: string[] = [];
  const [ex, ey] = layout.end;
  nodes.push(
    `<circle cx="${round(ex)}" cy="${round(ey)}" r="9" fill="${PAPER.sheet}" stroke="${PAPER.github}" stroke-width="2.5"/>`,
    `<circle cx="${round(ex)}" cy="${round(ey)}" r="3.5" fill="${PAPER.github}"/>`,
    say(ex, ey + 32, 'label', 'main', { fill: PAPER.github, anchor: 'middle' }),
  );
  overview.stations.forEach((s, i) => {
    const [nx, ny] = layout.nodes[i]!;
    const ink = ZONE[s.zone].ink;
    nodes.push(
      `<circle cx="${round(nx)}" cy="${round(ny)}" r="${NODE_R}" fill="${PAPER.sheet}" stroke="${ink}" stroke-width="2.5"/>`,
      say(nx, ny + 6, 'brick-name', String(anchorOf(s.anchor).number), { fill: ink, anchor: 'middle' }),
    );
  });

  // Each card's words under its row, then its twelve places, each opened by a line no brick changes: a square that
  // comes or goes changes the lines of its own place alone, so two squares of neighbouring slots still merge.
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
    for (let place = 0; place < PLACES; place += 1) {
      ordered.push(`<!-- place ${anchor} ${place} -->`);
      for (const chip of own.filter((b) => b.slot === place)) ordered.push(...chip.lines);
    }
  }
  return [
    ...paperHead(W, height, overview.title, overview.desc),
    ...lines,
    ...ordered,
    '<g class="motion">',
    ...motion,
    '</g>',
    ...nodes,
    '</svg>',
    '',
  ].join('\n');
}
