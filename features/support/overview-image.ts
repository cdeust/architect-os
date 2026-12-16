import {
  ANCHOR_SLOTS_MAX,
  practiceWords,
  type Anchor,
  type Brick,
  type Model,
} from './architecture-files.js';
import {
  FAMILY,
  PAPER,
  PAPER_LOOK,
  ZONE,
  measure,
  paperHead,
  paperLegend,
  round,
  say,
  sheet,
  smoothClosed,
  wrapRole,
  type PaperRole,
} from './paper-kit.js';
import { badgeLabel, escapeXml } from './svg-kit.js';

// docs/diagrams/overview.svg: architect-os on one page (journal §205, redrawn in the paper look in §258). The request
// crosses six stations along one path that meanders through the zones where they run: the host, the isolated basin
// where the builder and the checks hold no key, back up through the host, and over to GitHub, where it merges. A refused
// pass loops back inside the basin through reflect; what every station runs inside and the MCP platform are the ground
// under the path. The geometry is data: overview.json's `layout` places each node, each sheet and the terrain, and a
// sheet that overlaps another, or leaves the image, is refused.
//
// Nothing here states a mark. Each station shows the mark of its one core brick, and one chip per brick of its card
// that is not `n/a`: `ready`, `gap` (its id) or `next`, at the place of that brick's slot, so the picture says what is
// built as well as what is missing (journal §225). Each mark and each chip is one block of the image, and no block
// carries a count, so two pull requests that change two bricks change two blocks and merge. The motion (the path lit
// as the request passes, the request riding it with what it carries) is one group a reader who asks for less motion
// does not see; the picture without it says everything.

export const OVERVIEW_CAP = 1700;
const CHIP_W = 56;
const CHIP_H = 22;
const CHIP_STEP_X = 60;
const CHIP_STEP_Y = 28;
/**
 * Every card holds the places of the most an anchor can hold in frame.json, whether a brick fills them or not: the
 * size of a card, and so every line after it, never depends on which slots are in use, so two pull requests that add
 * bricks in two rows of one card still change two blocks and merge (journal §258).
 */
const PLACES = ANCHOR_SLOTS_MAX;
const CHIP_COLUMNS = 6;
const CHIP_ROWS = Math.ceil(PLACES / CHIP_COLUMNS);
/** A station's sheet holds its twelve places in three rows of four, so it stays as narrow as the bend it sits on. */
const STATION_COLUMNS = 4;
const STATION_ROWS = Math.ceil(PLACES / STATION_COLUMNS);
const PAD = 24;
const NODE_R = 21;
const CYCLE = 22;
const RUN = 0.84;

type Point = readonly [number, number];
type Box = { x: number; y: number; w: number; h: number; what: string };

/** One block of the image that a brick alone places: its mark (a negative slot), or its chip. */
interface Block {
  anchor: string;
  slot: number;
  lines: string[];
}

function chipBlock(brick: Brick, x: number, y: number, reasons: string[]): string[] {
  const label = brick.status === 'gap' ? brick.gap.join(' ') : brick.status;
  if ((measure(label, 'badge') ?? Infinity) > CHIP_W - 8)
    reasons.push(`bricks/${brick.id}.json: its chip "${label}" does not fit the ${CHIP_W} units of a chip`);
  const look = PAPER_LOOK[brick.status];
  return [
    `<!-- chip ${brick.id} -->`,
    `<g id="chip-${brick.id}" role="group" aria-label="${escapeXml(`${brick.title} · ${badgeLabel(brick)}`)}">`,
    `<title>${escapeXml(`${brick.title} · ${badgeLabel(brick)}`)}</title>`,
    `<rect x="${round(x)}" y="${round(y)}" width="${CHIP_W}" height="${CHIP_H}" rx="11" fill="${look.wash}" stroke="${look.stroke}"${look.dash ? ` stroke-dasharray="${look.dash}"` : ''}/>`,
    say(x + CHIP_W / 2, y + 15, 'badge', label, { fill: look.stroke, anchor: 'middle' }),
    '</g>',
  ];
}

/** The mark of a core brick: a pill with its word, as the first badge of a group that declares its status. */
function markBlock(brick: Brick, right: number, y: number): string[] {
  const look = PAPER_LOOK[brick.status];
  const label = badgeLabel(brick);
  const w = Math.ceil(measure(label, 'badge') ?? 0) + 20;
  return [
    `<!-- mark ${brick.id} -->`,
    `<g id="mark-${brick.id}" role="group" aria-label="${escapeXml(`${brick.title} · ${label}`)}" data-status="${brick.status === 'n/a' ? 'na' : brick.status}">`,
    `<title>${escapeXml(`${brick.title} · ${label}`)}</title>`,
    `<rect x="${round(right - w)}" y="${round(y)}" width="${w}" height="${CHIP_H}" rx="11" fill="${look.wash}" stroke="${look.stroke}"${look.dash ? ` stroke-dasharray="${look.dash}"` : ''}/>`,
    say(right - w / 2, y + 15, 'badge', label, { fill: look.stroke, anchor: 'middle' }),
    '</g>',
  ];
}

/** An item of the ground: a pill outlined in the colour of its brick's mark, its label drawn by the frame beside it. */
function itemBlock(brick: Brick, x: number, y: number, w: number): string[] {
  const look = PAPER_LOOK[brick.status];
  return [
    `<!-- mark ${brick.id} -->`,
    `<g id="mark-${brick.id}" role="group" aria-label="${escapeXml(`${brick.title} · ${badgeLabel(brick)}`)}">`,
    `<title>${escapeXml(`${brick.title} · ${badgeLabel(brick)}`)}</title>`,
    `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="34" rx="17" fill="none" stroke="${look.stroke}" stroke-width="1.5"${look.dash ? ` stroke-dasharray="${look.dash}"` : ''}/>`,
    '</g>',
  ];
}

function bezier(p0: Point, c1: Point, c2: Point, p3: Point, u: number): Point {
  const a = [(1 - u) ** 3, 3 * (1 - u) ** 2 * u, 3 * (1 - u) * u * u, u ** 3] as const;
  return [
    a[0] * p0[0] + a[1] * c1[0] + a[2] * c2[0] + a[3] * p3[0],
    a[0] * p0[1] + a[1] * c1[1] + a[2] * c2[1] + a[3] * p3[1],
  ];
}

function segmentLength(p0: Point, c1: Point, c2: Point, p3: Point): number {
  let total = 0;
  let last = p0;
  for (let i = 1; i <= 400; i += 1) {
    const p = bezier(p0, c1, c2, p3, i / 400);
    total += Math.hypot(p[0] - last[0], p[1] - last[1]);
    last = p;
  }
  return total;
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The overview, from the model; the reasons a text does not fit, or a sheet does not sit, go to `reasons`. */
export function overviewImage(model: Model, reasons: string[]): string {
  const { overview, frame } = model;
  const { layout } = overview;
  const W = layout.width;
  const bricks = new Map(model.bricks.map((b) => [b.id, b]));
  const anchorOf = (id: string) => frame.anchors.find((a) => a.id === id)!;
  const fit = (content: string, role: PaperRole, room: number, where: string) => {
    const width = measure(content, role);
    if (width === undefined)
      reasons.push(`overview.json: ${where} holds a character the measure of its font does not hold`);
    else if (width > room)
      reasons.push(
        `overview.json: ${where} does not fit its room (${Math.ceil(width)} units, ${room} at most)`,
      );
  };
  const chipsOf = (anchor: string) =>
    model.bricks.filter((b) => b.anchor === anchor && b.status !== 'n/a').sort((a, b) => a.slot - b.slot);
  const lines: string[] = [];
  const blocks: Block[] = [];
  const boxes: Box[] = [];
  const motion: string[] = [];

  // The lockup: the kicker, the title, the accent rule, the lead.
  fit(overview.kicker, 'label', W - 128, 'the kicker');
  lines.push(say(64, 70, 'label', overview.kicker, { fill: PAPER.quiet }));
  fit(overview.title, 'diagram-title', W - 128, 'the title');
  lines.push(say(64, 122, 'diagram-title', overview.title));
  lines.push(
    `<path d="M64 144H180" fill="none" stroke="${PAPER.accent}" stroke-width="2"/>`,
    `<circle cx="186" cy="144" r="3" fill="${PAPER.accent}"/>`,
  );
  overview.lead.forEach((l, i) => {
    fit(l, 'brick-text', W - 128, `lead[${i}]`);
    lines.push(say(64, 176 + i * 22, 'brick-text', l, { fill: PAPER.text }));
  });
  const lockupWidth = Math.max(
    ...[overview.kicker].map((k) => measure(k, 'label') ?? 0),
    measure(overview.title, 'diagram-title') ?? 0,
    ...overview.lead.map((l) => measure(l, 'brick-text') ?? 0),
  );
  boxes.push({
    x: 64,
    y: 40,
    w: Math.ceil(lockupWidth),
    h: 150 + overview.lead.length * 22,
    what: 'the title',
  });

  // The terrain: the zones of the stations that are not the host, each a soft region under its nodes.
  for (const region of layout.terrain) {
    const zone = ZONE[region.zone];
    lines.push(
      `<path d="${smoothClosed(region.points)}" fill="${region.zone === 'sandbox' ? PAPER.isolatedWash : PAPER.githubWash}" stroke="${zone.ink}" stroke-width="1.6" stroke-dasharray="1 5" stroke-linecap="round"/>`,
    );
    const note = overview.zones[region.zone];
    lines.push(say(region.word[0], region.word[1], 'label', zone.word, { fill: zone.ink, anchor: 'middle' }));
    fit(note, 'legend', 520, `zones.${region.zone}`);
    lines.push(
      say(region.word[0], region.word[1] - 20, 'legend', note, { fill: zone.ink, anchor: 'middle' }),
    );
  }
  lines.push(say(layout.host[0], layout.host[1], 'label', ZONE.host.word, { fill: ZONE.host.ink }));
  fit(overview.zones.host, 'legend', 300, 'zones.host');
  lines.push(
    say(layout.host[0], layout.host[1] - 20, 'legend', overview.zones.host, { fill: ZONE.host.ink }),
  );

  // The path of the request: one cubic per hop, its handles along each node's tangent, to main.
  const points: Point[] = [...layout.nodes, layout.end];
  const tangents: Point[] = [...layout.tangents, [1, 0]];
  const segments: [Point, Point, Point, Point][] = [];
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
  const lengths = segments.map((s) => segmentLength(...s));
  const total = lengths.reduce((a, b) => a + b, 0);
  // The dash that lights the track is one stroke at least as long as the track as written, so it never draws as a
  // dashed note (architecture-loop.py measures the written geometry the same way): its length is measured on the
  // rounded points and rounded up.
  const written = segments
    .map(
      (s) => s.map(([x, y]) => [Number(round(x)), Number(round(y))] as Point) as [Point, Point, Point, Point],
    )
    .reduce((sum, s) => sum + segmentLength(...s), 0);
  const dash = String(Math.ceil(written * 10) / 10);
  const atNode = layout.nodes.map((_, i) => lengths.slice(0, i).reduce((a, b) => a + b, 0));
  const arrive = layout.nodes.map((_, i) => (i / (layout.nodes.length - 1)) * RUN);

  // The stations: a sheet on the outer side of each bend, a dotted leader from its node.
  overview.stations.forEach((s, i) => {
    const anchor = anchorOf(s.anchor);
    const card = layout.cards[i]!;
    const zone = ZONE[s.zone];
    const room = card.w - 2 * PAD;
    const out: string[] = [];
    const textLines: { content: string; ink: boolean }[] = [];
    // A text that cannot be wrapped is refused by its name: left out, the sheet would draw less than the files say.
    const wrapped = (content: string, ink: boolean, where: string) => {
      const lines = wrapRole(content, room, 'brick-text');
      if (lines === undefined)
        reasons.push(
          measure(content, 'brick-text') === undefined
            ? `${where} hold a character the measure of its font does not hold`
            : `${where} hold a word past the room of its sheet (${room} units at most)`,
        );
      for (const line of lines ?? []) textLines.push({ content: line, ink });
    };
    if (anchor.commands.length > 0)
      wrapped(anchor.commands.join(' · '), true, `frame.json: the commands of ${s.anchor}`);
    textLines.push(...s.lines.map((l) => ({ content: l, ink: false })));
    if (overview.readers.station === s.anchor)
      wrapped(
        `Read by: ${overview.readers.files.map((f) => f.label).join(', ')}`,
        false,
        `overview.json: the readers of ${s.anchor}`,
      );
    if (textLines.length > 4)
      reasons.push(`overview.json: stations[${i}] draws ${textLines.length} lines of text, 4 at most`);
    const practice = wrapRole(anchor.practices.map(practiceWords).join('; '), room, 'legend');
    if (!practice || practice.length > 3)
      reasons.push(`frame.json: the practices of ${s.anchor} do not fit their 3 lines in the overview`);
    const shown = textLines.slice(0, 4);
    const practices = (practice ?? []).slice(0, 3);
    const textTop = card.y + 124;
    const practiceTop = textTop + shown.length * 21 + 6;
    const chipTop = practiceTop + practices.length * 18 + 4;
    const h = chipTop - card.y + STATION_ROWS * CHIP_STEP_Y + 14;
    boxes.push({ x: card.x, y: card.y, w: card.w + 2, h: h + 6, what: `the sheet of ${s.anchor}` });

    // The leader from the node to the nearest corner of the sheet, drawn under the sheet.
    const [nx, ny] = layout.nodes[i]!;
    const cx = Math.abs(nx - card.x) < Math.abs(nx - (card.x + card.w)) ? card.x + 18 : card.x + card.w - 18;
    const cy = Math.abs(ny - card.y) < Math.abs(ny - (card.y + h)) ? card.y + 18 : card.y + h - 18;
    lines.push(
      `<path d="M${round(nx)} ${round(ny)}L${round(cx)} ${round(cy)}" fill="none" stroke="${PAPER.rule}" stroke-width="1.2" stroke-dasharray="2 3"/>`,
    );

    out.push(
      `<!-- station ${s.anchor} -->`,
      `<g id="station-${s.anchor}" role="group" aria-label="${escapeXml(anchor.name)}">`,
    );
    out.push(...sheet(card.x, card.y, card.w, h, card.radii, zone.sheet));
    out.push(`<circle cx="${round(card.x + PAD + 2)}" cy="${round(card.y + 27)}" r="4" fill="${zone.ink}"/>`);
    out.push(say(card.x + PAD + 14, card.y + 31, 'label', zone.word, { fill: zone.ink }));
    const name = `${anchor.number}. ${anchor.name}`;
    const core = bricks.get(s.core);
    fit(name, 'section-title', room, `the name of ${s.anchor} in frame.json`);
    out.push(say(card.x + PAD, card.y + 70, 'section-title', name));
    fit(s.operator, 'brick-name', room, `stations[${i}].operator`);
    out.push(say(card.x + PAD, card.y + 96, 'brick-name', s.operator, { fill: PAPER.accentInk }));
    shown.forEach((l, j) => {
      fit(l.content, 'brick-text', room, `a line of stations[${i}]`);
      out.push(
        say(card.x + PAD, textTop + j * 21, 'brick-text', l.content, {
          fill: l.ink ? PAPER.title : PAPER.text,
        }),
      );
    });
    practices.forEach((p, j) =>
      out.push(say(card.x + PAD, practiceTop + j * 18, 'legend', p, { fill: PAPER.faint })),
    );
    out.push('</g>');
    lines.push(...out);
    if (core)
      blocks.push({ slot: -1, anchor: s.anchor, lines: markBlock(core, card.x + card.w - PAD, card.y + 16) });
    for (const chip of chipsOf(s.anchor)) {
      const x = card.x + PAD + (chip.slot % STATION_COLUMNS) * CHIP_STEP_X;
      const y = chipTop + Math.floor(chip.slot / STATION_COLUMNS) * CHIP_STEP_Y;
      blocks.push({ slot: chip.slot, anchor: s.anchor, lines: chipBlock(chip, x, y, reasons) });
    }
  });

  // The return: a refused pass loops inside the basin, from the checks back to the admission.
  const stationIndex = (id: string) => overview.stations.findIndex((s) => s.anchor === id);
  const from = layout.nodes[stationIndex(overview.reflect.from)];
  const to = layout.nodes[stationIndex(overview.reflect.to)];
  const reflect = anchorOf(overview.reflect.anchor);
  const rc = layout.reflectCard;
  let loop = '';
  if (from && to) {
    const [vx, vy] = layout.via;
    loop =
      `M${round(from[0])} ${round(from[1])}C${round(from[0])} ${round(vy - (vy - from[1]) * 0.1)} ${round(vx + (from[0] - vx) * 0.6)} ${round(vy)} ${round(vx)} ${round(vy)}` +
      `C${round(vx - (vx - to[0]) * 0.5)} ${round(vy)} ${round(to[0] + 40)} ${round(to[1] + 40)} ${round(to[0] + 18)} ${round(to[1] + 12)}`;
    lines.push(
      `<path d="${loop}" fill="none" stroke="${PAPER.accent}" stroke-width="1.8" stroke-dasharray="5 6" marker-end="url(#p)"/>`,
    );
  }
  const reflectChips = chipsOf(reflect.id);
  const reflectH = 70 + overview.reflect.lines.length * 21 + 18 + CHIP_ROWS * CHIP_STEP_Y + 14;
  boxes.push({ x: rc.x, y: rc.y, w: rc.w, h: reflectH, what: `the sheet of ${reflect.id}` });
  lines.push(
    `<!-- station ${reflect.id} -->`,
    `<g id="station-${reflect.id}" role="group" aria-label="${escapeXml(reflect.name)}">`,
  );
  lines.push(...sheet(rc.x, rc.y, rc.w, reflectH, [26, 10, 26, 10], PAPER.sheet));
  const reflectName = `${reflect.number}. ${reflect.name}`;
  fit(reflectName, 'section-title', rc.w - 2 * PAD - 120, `the name of ${reflect.id} in frame.json`);
  lines.push(say(rc.x + PAD, rc.y + 44, 'section-title', reflectName));
  overview.reflect.lines.forEach((l, j) => {
    fit(l, 'brick-text', rc.w - 2 * PAD, `reflect.lines[${j}]`);
    lines.push(say(rc.x + PAD, rc.y + 74 + j * 21, 'brick-text', l, { fill: PAPER.text }));
  });
  const reflectPractice = `Playbook: ${reflect.practices.map(practiceWords).join('; ')}`;
  fit(reflectPractice, 'legend', rc.w - 2 * PAD, `the practices of ${reflect.id} in frame.json`);
  const reflectPracticeY = rc.y + 74 + overview.reflect.lines.length * 21;
  lines.push(say(rc.x + PAD, reflectPracticeY, 'legend', reflectPractice, { fill: PAPER.faint }));
  lines.push('</g>');
  const reflectCore = bricks.get(overview.reflect.core);
  if (reflectCore)
    blocks.push({
      slot: -1,
      anchor: reflect.id,
      lines: markBlock(reflectCore, rc.x + rc.w - PAD, rc.y + 26),
    });
  for (const chip of reflectChips) {
    const x = rc.x + PAD + (chip.slot % CHIP_COLUMNS) * CHIP_STEP_X;
    const y = reflectPracticeY + 14 + Math.floor(chip.slot / CHIP_COLUMNS) * CHIP_STEP_Y;
    blocks.push({ slot: chip.slot, anchor: reflect.id, lines: chipBlock(chip, x, y, reasons) });
  }

  // The readers of the sealed receipt: a dashed ring around the node of each station whose code reads it.
  if (overview.readers.files.length > 0) {
    const rings = [
      `<g id="rings" role="group" aria-label="${escapeXml(`The sealed receipt, read by ${overview.readers.files.map((f) => f.label).join(', ')}`)}">`,
    ];
    for (const r of new Set(overview.readers.files.map((f) => stationIndex(f.station)))) {
      const target = layout.nodes[r];
      if (target)
        rings.push(
          `<circle cx="${round(target[0])}" cy="${round(target[1])}" r="29" fill="none" stroke="${PAPER.accent}" stroke-width="1.4" stroke-dasharray="3 4"/>`,
        );
    }
    rings.push('</g>');
    lines.push(...rings);
  }

  // The track, then the nodes on it, then main.
  lines.push(
    `<path d="${track}" fill="none" stroke="${PAPER.rule}" stroke-width="2.2" stroke-linecap="round"/>`,
  );
  const [ex, ey] = layout.end;
  lines.push(
    `<circle cx="${round(ex)}" cy="${round(ey)}" r="9" fill="${PAPER.sheet}" stroke="${PAPER.github}" stroke-width="2.5"/>`,
    `<circle cx="${round(ex)}" cy="${round(ey)}" r="3.5" fill="${PAPER.github}"/>`,
    say(ex, ey + 32, 'label', 'main', { fill: PAPER.github, anchor: 'middle' }),
  );
  overview.stations.forEach((s, i) => {
    const [nx, ny] = layout.nodes[i]!;
    const ink = ZONE[s.zone].ink;
    lines.push(
      `<circle cx="${round(nx)}" cy="${round(ny)}" r="${NODE_R}" fill="${PAPER.sheet}" stroke="${ink}" stroke-width="2.5"/>`,
      say(nx, ny + 6, 'brick-name', String(anchorOf(s.anchor).number), { fill: ink, anchor: 'middle' }),
    );
  });

  // The motion, one group: the track lit as the request passes, a halo at each node it reaches, the request riding
  // the path with the word of what it carries, and a refused pass riding the return.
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
  const chipsX = W - 64 - CHIP_COLUMNS * CHIP_STEP_X;
  const strataHeights = bands.map(([, , note]) =>
    Math.max(note === '' ? 116 : 140, 60 + CHIP_ROWS * CHIP_STEP_Y + 20),
  );
  const height = groundTop + strataHeights.reduce((a, b) => a + b, 0) + 56;
  bands.forEach(([anchor, items, note, fill], b) => {
    const top = groundTop;
    lines.push(
      `<path d="${wave(top, 9 - 2 * b, 0.4 + 1.3 * b)} L${W} ${height} L0 ${height} Z" fill="${fill}"/>`,
    );
    lines.push(
      `<path d="${wave(top, 9 - 2 * b, 0.4 + 1.3 * b)}" fill="none" stroke="${PAPER.rule}" stroke-width="1.2"/>`,
    );
    lines.push(
      `<!-- band ${anchor.id} -->`,
      `<g id="band-${anchor.id}" role="group" aria-label="${escapeXml(anchor.name)}">`,
    );
    lines.push(say(64, top + 50, 'brick-name', String(anchor.number), { fill: PAPER.quiet }));
    fit(anchor.name, 'section-title', chipsX - 92 - 24, `the name of ${anchor.id} in frame.json`);
    lines.push(say(92, top + 50, 'section-title', anchor.name));
    const practice = `Playbook: ${anchor.practices.map(practiceWords).join('; ')}`;
    fit(practice, 'legend', W - 64 - chipsX, `the practices of ${anchor.id} in frame.json`);
    lines.push(say(W - 64, top + 30, 'legend', practice, { fill: PAPER.faint, anchor: 'end' }));
    let x = 92;
    items.forEach((item, i) => {
      const key = anchor.id === overview.foundation.anchor ? 'foundation' : 'platform';
      const w = Math.ceil(measure(item.label, 'brick-text') ?? 0) + 36;
      fit(item.label, 'brick-text', 300, `${key}.items[${i}].label`);
      lines.push(say(x + w / 2, top + 87, 'brick-text', item.label, { anchor: 'middle' }));
      const brick = bricks.get(item.brick);
      if (brick) blocks.push({ slot: -1 - i, anchor: anchor.id, lines: itemBlock(brick, x, top + 64, w) });
      x += w + 12;
    });
    if (x > chipsX - 16)
      reasons.push(
        `overview.json: the items of ${anchor.id} run into its chips (${x} units, ${chipsX - 16} at most)`,
      );
    if (note !== '') {
      fit(note, 'brick-text', chipsX - 92 - 24, 'platform.note');
      lines.push(say(92, top + 124, 'brick-text', note, { fill: PAPER.text }));
    }
    lines.push('</g>');
    for (const chip of chipsOf(anchor.id)) {
      const cx = chipsX + (chip.slot % CHIP_COLUMNS) * CHIP_STEP_X;
      const cy = top + 64 + Math.floor(chip.slot / CHIP_COLUMNS) * CHIP_STEP_Y;
      blocks.push({ slot: chip.slot, anchor: anchor.id, lines: chipBlock(chip, cx, cy, reasons) });
    }
    groundTop += strataHeights[b]!;
  });

  // The legend and the footer, on the deepest stratum.
  const legend = paperLegend(64, height - 40);
  lines.push(...legend.lines);
  fit(overview.legend, 'legend', W - 128 - legend.width, 'the legend');
  lines.push(say(64 + legend.width, height - 40, 'legend', overview.legend, { fill: PAPER.quiet }));
  fit(overview.footer, 'legend', W - 128, 'the footer');
  lines.push(say(64, height - 18, 'legend', overview.footer, { fill: PAPER.quiet }));

  // The sheets sit apart, above the ground, inside the image.
  for (const [i, a] of boxes.entries()) {
    if (a.x < 0 || a.y < 0 || a.x + a.w > W || a.y + a.h > layout.ground)
      reasons.push(`overview.json: layout puts ${a.what} outside the room above the ground`);
    for (const b of boxes.slice(i + 1))
      if (overlaps(a, b)) reasons.push(`overview.json: layout puts ${a.what} over ${b.what}`);
  }
  // The nodes of the path, and main, sit off every sheet: a node drawn over a sheet hides its text or its chips.
  const stops: [string, Point][] = [
    ...overview.stations.map((st, i): [string, Point] => [`the node of ${st.anchor}`, layout.nodes[i]!]),
    ['main', layout.end],
  ];
  for (const [what, [x, y]] of stops)
    for (const b of boxes)
      if (overlaps({ x: x - NODE_R, y: y - NODE_R, w: 2 * NODE_R, h: 2 * NODE_R, what }, b))
        reasons.push(`overview.json: layout puts ${what} over ${b.what}`);
  if (height > OVERVIEW_CAP)
    reasons.push(`OVERVIEW_TOO_TALL: the overview is ${height} units tall, ${OVERVIEW_CAP} at most`);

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
    '</svg>',
    '',
  ].join('\n');
}
