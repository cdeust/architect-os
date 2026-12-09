import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// docs/diagrams/architecture.svg is produced here whole, from the descriptive files of docs/diagrams/architecture/
// (frame.json, and one file per brick under bricks/) and from the roadmap of docs/technical-reference.md (« What comes
// next »). `npm run diagram:architecture` writes it; features/arch/architecture-diagram.feature requires the whole file
// to equal what this produces. No part of that file is written by hand (journal §204).
//
// What the image says: Anthropic's AI-native SDLC playbook as architect-os realises it. Its figure 3 (p. 9) is drawn as
// the playbook draws it; every stage commits what the next reads (the rail); then one card per play of the figure, and
// four bands, each holding bricks in fixed slots. A brick is `ready` (main holds it, and it names the scenarios that
// show it), `next` (a row of the roadmap marked `next`), `gap` (a row of the roadmap marked `gap <id>`: a practice of
// the playbook we lack) or `n/a` (with its reason). A brick may also say where it holds more than the playbook
// (`beyond`); that comparison is drawn in the last band, in a slot of its own.
//
// Why each brick is placed from its own file alone: two pull requests that change two different bricks change two
// different blocks of the image, separated by lines neither changes, so git merges them, and the merge is what the
// generator writes from the merged files. Nothing in the image depends on how many bricks there are, nor on their
// order beyond the (anchor, slot) of each; no count, no date, no commit is written by the frame. The capacity of each
// card is fixed in frame.json, so the height of the image moves only when frame.json does.

export const ARCHITECTURE_DIR = join('docs', 'diagrams', 'architecture');
export const ARCHITECTURE_IMAGE = join('docs', 'diagrams', 'architecture.svg');
export const ROADMAP_FILE = join('docs', 'technical-reference.md');
export const REGENERATE = 'npm run diagram:architecture';

export type Status = 'ready' | 'next' | 'gap' | 'n/a';
const STATUSES: readonly Status[] = ['ready', 'next', 'gap', 'n/a'];

/**
 * Advance widths of Arial, in thousandths of an em, for the characters 32 to 126, read from the `hmtx` table of the
 * fonts of macOS (/System/Library/Fonts/Supplemental/Arial.ttf, SHA-256 525979822591a344…, and Arial Bold.ttf,
 * d72db21f9242aedd…, on 9 December 2026, through their `cmap` format 4). Any other character counts as one em, the
 * widest advance of the two tables, so a text of letters outside the table is measured wider than it draws. A renderer
 * that substitutes a wider family than Arial draws past the room, and no scenario can say it.
 */
const ARIAL =
  '278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584';
const ARIAL_BOLD =
  '278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584';
const ADVANCE = { regular: ARIAL.split(',').map(Number), bold: ARIAL_BOLD.split(',').map(Number) };

/** The width of `text` in units of the image, drawn in Arial at `size`. */
export function textWidth(text: string, size: number, bold = false): number {
  const table = bold ? ADVANCE.bold : ADVANCE.regular;
  let total = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    total += code >= 32 && code <= 126 ? table[code - 32]! : 1000;
  }
  return (total * size) / 1000;
}

/** The typography of the image: one family on the root, one size per role (features/scripts/architecture_typography.py). */
const SIZE = {
  'diagram-title': 32,
  'section-title': 25,
  'brick-name': 20,
  'brick-text': 17,
  badge: 17,
  legend: 17,
} as const;
type Role = keyof typeof SIZE;

/** Wrap `text` in lines no wider than `room`, words kept whole; undefined when a word alone is wider. */
export function wrap(text: string, room: number, size: number, bold = false): string[] | undefined {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter((w) => w !== '')) {
    if (textWidth(word, size, bold) > room) return undefined;
    const candidate = line === '' ? word : `${line} ${word}`;
    if (textWidth(candidate, size, bold) <= room) line = candidate;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line !== '') lines.push(line);
  return lines;
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// ---------------------------------------------------------------------------------------------------------------------
// The descriptive files, as read.

export interface Play {
  id: string;
  name: string;
  stage: string;
  row: number;
  entry: boolean;
}
export interface Edge {
  from: string;
  to: string;
  kind: 'requires' | 'helps';
  route: 'auto' | 'over' | 'left' | 'below';
  fromDy: number;
  toDy: number;
  offset: number;
}
export interface RailRow {
  stage: string;
  phase: string;
  artifact: string;
  owner: string;
  status: 'ready' | 'gap';
  gap: string[];
}
export interface Anchor {
  id: string;
  kind: 'play' | 'band' | 'ledger';
  stage: string;
  title: string;
  cite: string;
  rows: number;
}
export interface Frame {
  title: string;
  subtitle: string;
  desc: string;
  stages: string[];
  plays: Play[];
  edges: Edge[];
  mapTitle: string;
  mapNote: string;
  railTitle: string;
  railNote: string;
  rail: RailRow[];
  anchors: Anchor[];
  legend: Record<Status | 'beyond', string>;
  footer: string;
}
export interface Beyond {
  slot: number;
  playbook: string;
  ours: string;
}
export interface Brick {
  id: string;
  anchor: string;
  slot: number;
  title: string;
  status: Status;
  text: string;
  components: string[];
  paths: string[];
  evidence: string[];
  roadmap: string[];
  gap: string[];
  reason: string;
  beyond: Beyond | undefined;
}
export interface RoadmapRow {
  mark: 'next' | 'gap';
  id: string;
  label: string;
}

/** What the generator reads, apart from the files themselves: what the tree holds at a path. */
export type PathKind = 'file' | 'directory' | undefined;

export interface Sources {
  frame: unknown;
  /** The brick files, by name (`<id>.json`), with their parsed JSON, or the text that failed to parse. */
  bricks: ReadonlyMap<string, unknown>;
  roadmap: readonly RoadmapRow[];
  kindOf: (path: string) => PathKind;
}

export class ArchitectureRefused extends Error {
  constructor(readonly reasons: string[]) {
    super(`the image of the architecture is refused:\n${reasons.join('\n')}`);
  }
}

/** The rows of « What comes next » that carry a mark: `next` with their label, `gap <id>` with their id and label. */
export function roadmapRows(markdown: string): RoadmapRow[] {
  const start = markdown.indexOf('\n## What comes next\n');
  if (start === -1) return [];
  const rest = markdown.slice(start + 1);
  const end = rest.indexOf('\n## ', 1);
  const section = end === -1 ? rest : rest.slice(0, end);
  const rows: RoadmapRow[] = [];
  for (const line of section.split('\n')) {
    const cell = /^\|\s*`(next|gap ([A-Z][A-Za-z0-9-]*))`\s+([^|]*?)\s*\|/.exec(line);
    if (!cell) continue;
    rows.push(
      cell[2] === undefined
        ? { mark: 'next', id: '', label: cell[3]! }
        : { mark: 'gap', id: cell[2], label: cell[3]! },
    );
  }
  return rows;
}

// A small reader: each object is checked against its closed list of keys, each refusal names its file and key.
class Reader {
  constructor(
    private readonly file: string,
    private readonly reasons: string[],
  ) {}
  fail(message: string): void {
    this.reasons.push(`${this.file}: ${message}`);
  }
  object(
    value: unknown,
    where: string,
    keys: { required: string[]; optional?: string[] },
  ): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      this.fail(`${where} is not an object`);
      return {};
    }
    const record = value as Record<string, unknown>;
    const allowed = new Set([...keys.required, ...(keys.optional ?? [])]);
    for (const key of Object.keys(record))
      if (!allowed.has(key)) this.fail(`${where} has an unknown key "${key}"`);
    for (const key of keys.required) if (!(key in record)) this.fail(`${where} has no key "${key}"`);
    return record;
  }
  string(value: unknown, where: string): string {
    if (
      typeof value !== 'string' ||
      value.trim() === '' ||
      value !== value.trim() ||
      /[\n\r\t]/.test(value)
    ) {
      this.fail(`${where} is not a one-line text`);
      return '';
    }
    return value;
  }
  integer(value: unknown, where: string, min: number): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min) {
      this.fail(`${where} is not an integer of at least ${min}`);
      return min;
    }
    return value;
  }
  oneOf<T extends string>(value: unknown, where: string, allowed: readonly T[]): T {
    if (typeof value !== 'string' || !allowed.includes(value as T)) {
      this.fail(`${where} is not one of ${allowed.join(', ')}`);
      return allowed[0]!;
    }
    return value as T;
  }
  strings(value: unknown, where: string): string[] {
    if (!Array.isArray(value)) {
      this.fail(`${where} is not a list`);
      return [];
    }
    const items = value.map((item, i) => this.string(item, `${where}[${i}]`));
    if (new Set(items).size !== items.length) this.fail(`${where} names an item twice`);
    return items;
  }
}

const ID = /^[a-z0-9][a-z0-9-]*$/;

function readFrame(value: unknown, reasons: string[]): Frame {
  const r = new Reader('frame.json', reasons);
  const root = r.object(value, 'the frame', {
    required: [
      'title',
      'subtitle',
      'desc',
      'stages',
      'plays',
      'edges',
      'mapTitle',
      'mapNote',
      'railTitle',
      'railNote',
      'rail',
      'anchors',
      'legend',
      'footer',
    ],
  });
  const legendRecord = r.object(root['legend'] ?? {}, 'legend', { required: [...STATUSES, 'beyond'] });
  const legend = Object.fromEntries(
    [...STATUSES, 'beyond'].map((key) => [key, r.string(legendRecord[key] ?? '', `legend.${key}`)]),
  ) as Record<Status | 'beyond', string>;
  const stages = r.strings(root['stages'] ?? [], 'stages');
  const list = (key: string) =>
    Array.isArray(root[key]) ? (root[key] as unknown[]) : (r.fail(`${key} is not a list`), []);
  const plays = list('plays').map((p, i): Play => {
    const o = r.object(p, `plays[${i}]`, { required: ['id', 'name', 'stage', 'row', 'entry'] });
    const id = r.string(o['id'], `plays[${i}].id`);
    if (!ID.test(id)) r.fail(`plays[${i}].id "${id}" is not an identifier`);
    if (typeof o['entry'] !== 'boolean') r.fail(`plays[${i}].entry is not true or false`);
    return {
      id,
      name: r.string(o['name'], `plays[${i}].name`),
      stage: r.oneOf(o['stage'], `plays[${i}].stage`, stages),
      row: r.integer(o['row'], `plays[${i}].row`, 0),
      entry: o['entry'] === true,
    };
  });
  const playIds = plays.map((p) => p.id);
  const edges = list('edges').map((e, i): Edge => {
    const o = r.object(e, `edges[${i}]`, {
      required: ['from', 'to', 'kind'],
      optional: ['route', 'fromDy', 'toDy', 'offset'],
    });
    const number = (key: string) => {
      const v = o[key] ?? 0;
      if (typeof v !== 'number' || !Number.isInteger(v)) r.fail(`edges[${i}].${key} is not an integer`);
      return typeof v === 'number' ? v : 0;
    };
    return {
      from: r.oneOf(o['from'], `edges[${i}].from`, playIds),
      to: r.oneOf(o['to'], `edges[${i}].to`, playIds),
      kind: r.oneOf(o['kind'], `edges[${i}].kind`, ['requires', 'helps'] as const),
      route: r.oneOf(o['route'] ?? 'auto', `edges[${i}].route`, ['auto', 'over', 'left', 'below'] as const),
      fromDy: number('fromDy'),
      toDy: number('toDy'),
      offset: number('offset'),
    };
  });
  const rail = list('rail').map((row, i): RailRow => {
    const o = r.object(row, `rail[${i}]`, {
      required: ['stage', 'phase', 'artifact', 'owner', 'status'],
      optional: ['gap'],
    });
    const status = r.oneOf(o['status'], `rail[${i}].status`, ['ready', 'gap'] as const);
    const gap = o['gap'] === undefined ? [] : r.strings(o['gap'], `rail[${i}].gap`);
    if ((status === 'gap') !== gap.length > 0)
      r.fail(`rail[${i}] has a gap id exactly when its status is gap`);
    return {
      stage: r.oneOf(o['stage'], `rail[${i}].stage`, stages),
      phase: r.string(o['phase'], `rail[${i}].phase`),
      artifact: r.string(o['artifact'], `rail[${i}].artifact`),
      owner: r.string(o['owner'], `rail[${i}].owner`),
      status,
      gap,
    };
  });
  const anchors = list('anchors').map((a, i): Anchor => {
    const o = r.object(a, `anchors[${i}]`, { required: ['id', 'kind', 'stage', 'title', 'cite', 'rows'] });
    const id = r.string(o['id'], `anchors[${i}].id`);
    const kind = r.oneOf(o['kind'], `anchors[${i}].kind`, ['play', 'band', 'ledger'] as const);
    if (kind === 'play' && !playIds.includes(id))
      r.fail(`anchors[${i}] is a play that figure 3 does not hold: ${id}`);
    return {
      id,
      kind,
      stage: r.string(o['stage'], `anchors[${i}].stage`),
      title: r.string(o['title'], `anchors[${i}].title`),
      cite: r.string(o['cite'], `anchors[${i}].cite`),
      rows: r.integer(o['rows'], `anchors[${i}].rows`, 1),
    };
  });
  const ids = anchors.map((a) => a.id);
  for (const id of new Set(ids))
    if (ids.filter((x) => x === id).length > 1) r.fail(`the anchor ${id} is named twice`);
  if (anchors.filter((a) => a.kind === 'ledger').length !== 1)
    r.fail('the frame holds exactly one ledger anchor');
  const cells = plays.map((p) => `${p.stage}/${p.row}`);
  for (const cell of new Set(cells))
    if (cells.filter((c) => c === cell).length > 1) r.fail(`two plays share the cell ${cell} of figure 3`);
  return {
    title: r.string(root['title'], 'title'),
    subtitle: r.string(root['subtitle'], 'subtitle'),
    desc: r.string(root['desc'], 'desc'),
    stages,
    plays,
    edges,
    mapTitle: r.string(root['mapTitle'], 'mapTitle'),
    mapNote: r.string(root['mapNote'], 'mapNote'),
    railTitle: r.string(root['railTitle'], 'railTitle'),
    railNote: r.string(root['railNote'], 'railNote'),
    rail,
    anchors,
    legend,
    footer: r.string(root['footer'], 'footer'),
  };
}

/** A component is a top-level directory of the shape COMPONENT of .dependency-cruiser.cjs names, or one of packages/*. */
const COMPONENT = /^(gateway|data|(services|modules|tools|packages)\/[a-z][a-z0-9-]*)$/;
/** Words whose count changes with every pull request: the image states none (docs/readme-facts.json holds them). */
const MOVING_COUNT = /\b\d[\d,.]*\s+(scenarios?|mutants?|tests?|commits?|files?|lines?|sections?)\b/i;
const COMMIT_HASH = /\b[0-9a-f]{7,40}\b/;
const PAGE = /\bp\. \d+/;

function readBrick(
  name: string,
  value: unknown,
  frame: Frame,
  sources: Sources,
  reasons: string[],
): Brick | undefined {
  const file = `bricks/${name}`;
  const r = new Reader(file, reasons);
  const id = name.replace(/\.json$/, '');
  if (!name.endsWith('.json') || !ID.test(id)) {
    reasons.push(`${file}: the name of a brick file is <identifier>.json`);
    return undefined;
  }
  if (typeof value === 'string') {
    r.fail('is not JSON');
    return undefined;
  }
  const o = r.object(value, 'the brick', {
    required: ['anchor', 'slot', 'title', 'status', 'text'],
    optional: ['components', 'paths', 'evidence', 'roadmap', 'gap', 'reason', 'beyond'],
  });
  const anchorIds = frame.anchors.filter((a) => a.kind !== 'ledger').map((a) => a.id);
  const brick: Brick = {
    id,
    anchor: r.oneOf(o['anchor'], 'anchor', anchorIds),
    slot: r.integer(o['slot'], 'slot', 0),
    title: r.string(o['title'], 'title'),
    status: r.oneOf(o['status'], 'status', STATUSES),
    text: r.string(o['text'], 'text'),
    components: o['components'] === undefined ? [] : r.strings(o['components'], 'components'),
    paths: o['paths'] === undefined ? [] : r.strings(o['paths'], 'paths'),
    evidence: o['evidence'] === undefined ? [] : r.strings(o['evidence'], 'evidence'),
    roadmap: o['roadmap'] === undefined ? [] : r.strings(o['roadmap'], 'roadmap'),
    gap: o['gap'] === undefined ? [] : r.strings(o['gap'], 'gap'),
    reason: o['reason'] === undefined ? '' : r.string(o['reason'], 'reason'),
    beyond: undefined,
  };
  if (o['beyond'] !== undefined) {
    const b = r.object(o['beyond'], 'beyond', { required: ['slot', 'playbook', 'ours'] });
    brick.beyond = {
      slot: r.integer(b['slot'], 'beyond.slot', 0),
      playbook: r.string(b['playbook'], 'beyond.playbook'),
      ours: r.string(b['ours'], 'beyond.ours'),
    };
    if (!PAGE.test(brick.beyond.playbook)) r.fail('beyond.playbook cites no page of the playbook (p. N)');
    if (brick.status !== 'ready') r.fail('beyond is said of a brick that is not ready');
  }
  // The proof each mark asks for, and nothing that belongs to another mark.
  const wanted: Record<Status, keyof Brick> = {
    ready: 'evidence',
    next: 'roadmap',
    gap: 'gap',
    'n/a': 'reason',
  };
  for (const [status, key] of Object.entries(wanted) as [Status, keyof Brick][]) {
    const present = key === 'reason' ? brick.reason !== '' : (brick[key] as string[]).length > 0;
    if (status === brick.status && !present) r.fail(`a ${status} brick gives no ${key}`);
    if (status !== brick.status && present)
      r.fail(`a ${brick.status} brick gives ${key}, which belongs to ${status}`);
  }
  for (const path of brick.evidence)
    if (!path.endsWith('.feature') || sources.kindOf(path) !== 'file')
      r.fail(`evidence names ${path}, which is not a .feature file of the tree`);
  for (const path of brick.paths)
    if (sources.kindOf(path.replace(/\/$/, '')) === undefined)
      r.fail(`paths names ${path}, which the tree does not hold`);
  for (const component of brick.components)
    if (!COMPONENT.test(component) || sources.kindOf(component) !== 'directory')
      r.fail(`components names ${component}, which is not a component of the tree`);
  const nexts = new Set(sources.roadmap.filter((row) => row.mark === 'next').map((row) => row.label));
  const gaps = new Set(sources.roadmap.filter((row) => row.mark === 'gap').map((row) => row.id));
  for (const label of brick.roadmap)
    if (!nexts.has(label))
      r.fail(`roadmap names "${label}", which What comes next does not hold as a next row`);
  for (const gap of brick.gap)
    if (!gaps.has(gap)) r.fail(`gap names ${gap}, which What comes next does not hold as a gap row`);
  for (const [key, text] of [
    ['title', brick.title],
    ['text', brick.text],
    ['beyond', brick.beyond ? `${brick.beyond.playbook} ${brick.beyond.ours}` : ''],
  ] as const) {
    if (MOVING_COUNT.test(text)) r.fail(`${key} states a count that moves: "${MOVING_COUNT.exec(text)![0]}"`);
    if (COMMIT_HASH.test(text)) r.fail(`${key} names a commit: ${COMMIT_HASH.exec(text)![0]}`);
  }
  return brick;
}

// ---------------------------------------------------------------------------------------------------------------------
// Geometry. Every coordinate below is computed from the frame and, for a brick, from its own (anchor, slot) alone.

const WIDTH = 1400;
const LEFT = 24;
const RIGHT = 1376;
const SLOT_W = 432;
const SLOT_H = 176;
const SLOT_GAP_X = 14;
const SLOT_GAP_Y = 12;
const SLOT_PAD = 14;
const SLOT_ROOM = SLOT_W - 2 * SLOT_PAD;
const CARD_HEAD = 74;
const CARD_GAP = 16;
const COLUMNS = 3;
const COL_W = 224;
const MAP_X = 28;
const NODE_W = 208;
const NODE_H = 40;
const NODE_ROOM = NODE_W - 16;
const ROW_STEP = 58;
const RAIL_STEP = 38;

const COLOUR = {
  ink: '#1f2328',
  muted: '#57606a',
  line: '#d0d7de',
  wash: '#f6f8fa',
  clay: '#c15f3c',
  dark: '#1f2328',
  white: '#ffffff',
  column: '#f3f1ec',
  ready: '#1a7f37',
  readyWash: '#dafbe1',
  next: '#0969da',
  nextWash: '#ddf4ff',
  gap: '#9a6700',
  gapWash: '#fff8c5',
  na: '#6e7781',
  naWash: '#eaeef2',
  beyond: '#8250df',
  beyondWash: '#fbefff',
} as const;

const LOOK: Record<Status, { stroke: string; wash: string; dash: string | undefined; width: string }> = {
  ready: { stroke: COLOUR.ready, wash: COLOUR.readyWash, dash: undefined, width: '1.5' },
  next: { stroke: COLOUR.next, wash: COLOUR.nextWash, dash: '5 4', width: '1.5' },
  gap: { stroke: COLOUR.gap, wash: COLOUR.gapWash, dash: '2 3', width: '1.5' },
  'n/a': { stroke: COLOUR.na, wash: COLOUR.naWash, dash: undefined, width: '1' },
};

function text(
  x: number,
  y: number,
  role: Role,
  content: string,
  extra: { fill?: string; weight?: boolean; anchor?: 'middle' | 'end'; id?: string } = {},
): string {
  const attributes = [
    extra.id ? `id="${extra.id}"` : '',
    `x="${x}"`,
    `y="${y}"`,
    `data-type-role="${role}"`,
    `font-size="${SIZE[role]}"`,
    extra.weight ? 'font-weight="600"' : '',
    extra.anchor ? `text-anchor="${extra.anchor}"` : '',
    `fill="${extra.fill ?? COLOUR.ink}"`,
  ].filter((a) => a !== '');
  return `<text ${attributes.join(' ')}>${escapeXml(content)}</text>`;
}

function rect(x: number, y: number, w: number, h: number, look: Record<string, string | undefined>): string {
  const attributes = Object.entries(look)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}="${v}"`);
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${attributes.join(' ')}/>`;
}

function badgeLabel(brick: Pick<Brick, 'status' | 'gap'>): string {
  return brick.status === 'gap' ? `gap ${brick.gap.join(' ')}` : brick.status;
}

/** A badge: its pill and its word, starting at x; returns its lines and its width. */
function badge(
  x: number,
  y: number,
  label: string,
  stroke: string,
  wash: string,
): { lines: string[]; width: number } {
  const width = Math.ceil(textWidth(label, SIZE.badge, true)) + 20;
  return {
    lines: [
      rect(x, y + 12, width, 26, { rx: '13', fill: wash, stroke }),
      text(x + width / 2, y + 31, 'badge', label, { fill: stroke, weight: true, anchor: 'middle' }),
    ],
    width,
  };
}

interface Layout {
  height: number;
  /** The top of each anchor's first slot, by anchor id. */
  slotsTop: Map<string, number>;
  frameLines: string[];
}

function anchorHeight(anchor: Anchor): number {
  return CARD_HEAD + anchor.rows * SLOT_H + (anchor.rows - 1) * SLOT_GAP_Y + 14;
}

function slotOrigin(layout: Layout, anchor: string, slot: number): { x: number; y: number } {
  const top = layout.slotsTop.get(anchor)!;
  const column = slot % COLUMNS;
  const row = Math.floor(slot / COLUMNS);
  return { x: LEFT + 12 + column * (SLOT_W + SLOT_GAP_X), y: top + row * (SLOT_H + SLOT_GAP_Y) };
}

/** The lines of a slot's title and text, or the reason they do not fit. */
function slotText(title: string, body: string): { title: string[]; body: string[] } | string {
  const titleLines = wrap(title, SLOT_ROOM, SIZE['brick-name'], true);
  if (!titleLines || titleLines.length > 2) return 'the title does not fit its two lines';
  const bodyLines = wrap(body, SLOT_ROOM, SIZE['brick-text']);
  const room = titleLines.length === 1 ? 4 : 3;
  if (!bodyLines || bodyLines.length > room)
    return `the text does not fit its ${room} lines (${bodyLines ? bodyLines.length : 'a word wider than'} ${bodyLines ? 'lines' : 'the line'})`;
  return { title: titleLines, body: bodyLines };
}

function slotLines(
  x: number,
  y: number,
  look: { stroke: string; wash: string; dash: string | undefined; width: string },
  badges: { label: string; stroke: string; wash: string }[],
  owner: string,
  lines: { title: string[]; body: string[] },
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
  for (const line of lines.title) {
    out.push(text(x + SLOT_PAD, baseline, 'brick-name', line, { weight: true }));
    baseline += 24;
  }
  baseline += 2;
  for (const line of lines.body) {
    out.push(text(x + SLOT_PAD, baseline, 'brick-text', line, { fill: COLOUR.muted }));
    baseline += 22;
  }
  return out;
}

function fits(
  content: string,
  role: Role,
  room: number,
  bold: boolean,
  where: string,
  reasons: string[],
): void {
  const width = textWidth(content, SIZE[role], bold);
  if (width > room)
    reasons.push(`frame.json: ${where} does not fit its room (${Math.ceil(width)} units, ${room} at most)`);
}

function layoutFrame(frame: Frame, reasons: string[]): Layout {
  const lines: string[] = [];
  const slotsTop = new Map<string, number>();
  // Title and legend.
  fits(frame.title, 'diagram-title', RIGHT - LEFT, true, 'the title', reasons);
  lines.push(text(LEFT, 44, 'diagram-title', frame.title, { weight: true }));
  fits(frame.subtitle, 'legend', RIGHT - LEFT, false, 'the subtitle', reasons);
  lines.push(text(LEFT, 76, 'legend', frame.subtitle, { fill: COLOUR.muted }));
  let x = LEFT;
  const legend: [string, string, string, string][] = STATUSES.map((status) => [
    status,
    LOOK[status].stroke,
    LOOK[status].wash,
    frame.legend[status],
  ]);
  for (const [label, stroke, wash, meaning] of legend) {
    const drawn = badge(x, 80, label, stroke, wash);
    lines.push(...drawn.lines);
    x += drawn.width + 8;
    lines.push(text(x, 111, 'legend', meaning, { fill: COLOUR.muted }));
    x += Math.ceil(textWidth(meaning, SIZE.legend)) + 22;
  }
  if (x > RIGHT + 22) reasons.push('frame.json: the legend does not fit its line');
  const beyond = badge(LEFT, 116, '▲ beyond', COLOUR.beyond, COLOUR.beyondWash);
  fits(frame.legend.beyond, 'legend', RIGHT - LEFT - beyond.width - 8, false, 'legend.beyond', reasons);
  lines.push(...beyond.lines);
  lines.push(text(LEFT + beyond.width + 8, 147, 'legend', frame.legend.beyond, { fill: COLOUR.muted }));
  let y = 168;
  lines.push(`<line x1="${LEFT}" y1="${y}" x2="${RIGHT}" y2="${y}" stroke="${COLOUR.line}"/>`);

  // 1. Figure 3, as the playbook draws it.
  lines.push(text(LEFT, y + 40, 'section-title', frame.mapTitle, { weight: true }));
  fits(frame.mapNote, 'legend', RIGHT - LEFT, false, 'mapNote', reasons);
  lines.push(text(LEFT, y + 68, 'legend', frame.mapNote, { fill: COLOUR.muted }));
  const gridTop = y + 84;
  const rows = Math.max(0, ...frame.plays.map((p) => p.row)) + 1;
  const gridBottom = gridTop + 46 + rows * ROW_STEP - 6;
  const box = new Map<string, { x: number; y: number; w: number; h: number }>();
  frame.stages.forEach((stage, c) => {
    const cx = MAP_X + c * COL_W;
    lines.push(
      rect(cx + 2, gridTop, COL_W - 4, gridBottom - gridTop, {
        rx: '6',
        fill: COLOUR.column,
        stroke: 'none',
      }),
    );
    lines.push(
      text(cx + COL_W / 2, gridTop + 22, 'legend', stage.toUpperCase(), {
        fill: COLOUR.muted,
        anchor: 'middle',
      }),
    );
  });
  for (const play of frame.plays) {
    const c = frame.stages.indexOf(play.stage);
    const bx = MAP_X + c * COL_W + 8;
    const by = gridTop + 46 + play.row * ROW_STEP;
    box.set(play.id, { x: bx, y: by, w: NODE_W, h: NODE_H });
    fits(play.name, 'legend', NODE_ROOM, false, `the name of the play ${play.id}`, reasons);
  }
  const arcY = gridTop + 34;
  frame.edges.forEach((edge) => {
    const a = box.get(edge.from);
    const b = box.get(edge.to);
    if (!a || !b) return;
    let d: string;
    const ay = a.y + a.h / 2 + edge.fromDy;
    const by = b.y + b.h / 2 + edge.toDy;
    if (edge.route === 'over') {
      d = `M${a.x + a.w / 2} ${a.y} V${arcY} H${b.x + b.w / 2} V${b.y - 2}`;
    } else if (edge.route === 'below') {
      d = `M${a.x + a.w / 2 + edge.offset} ${a.y + a.h} V${by} H${b.x - 2}`;
    } else if (edge.route === 'left') {
      const gx = a.x - 6 - edge.offset;
      d = `M${a.x} ${ay} H${gx} V${by} H${b.x - 2}`;
    } else if (a.x === b.x) {
      d =
        b.y > a.y
          ? `M${a.x + a.w / 2} ${a.y + a.h} V${b.y - 2}`
          : `M${a.x + a.w / 2} ${a.y} V${b.y + b.h + 2}`;
    } else {
      const rightward = b.x > a.x;
      const x1 = rightward ? a.x + a.w : a.x;
      const x2 = rightward ? b.x - 2 : b.x + b.w + 2;
      d =
        a.y === b.y && edge.fromDy === edge.toDy
          ? `M${x1} ${ay} H${x2}`
          : `M${x1} ${ay} H${rightward ? x1 + 6 + edge.offset : x1 - 6 - edge.offset} V${by} H${x2}`;
    }
    const dash = edge.kind === 'helps' ? ' stroke-dasharray="3 4"' : '';
    lines.push(
      `<path data-from="${edge.from}" data-to="${edge.to}" d="${d}" fill="none" stroke="${COLOUR.ink}" stroke-width="1.5"${dash} marker-end="url(#a)"/>`,
    );
  });
  for (const play of frame.plays) {
    const b = box.get(play.id)!;
    lines.push(
      `<g id="play-${play.id}" role="group" aria-label="${escapeXml(`${play.name}${play.entry ? ', entry point' : ''}`)}">`,
    );
    lines.push(
      rect(b.x, b.y, b.w, b.h, { rx: '6', fill: play.entry ? COLOUR.clay : COLOUR.dark, stroke: 'none' }),
    );
    lines.push(text(b.x + b.w / 2, b.y + 26, 'legend', play.name, { fill: COLOUR.white, anchor: 'middle' }));
    lines.push('</g>');
  }
  y = gridBottom + 24;
  lines.push(`<line x1="${LEFT}" y1="${y}" x2="${RIGHT}" y2="${y}" stroke="${COLOUR.line}"/>`);

  // 2. The rail: every stage commits what the next reads.
  lines.push(text(LEFT, y + 40, 'section-title', frame.railTitle, { weight: true }));
  fits(frame.railNote, 'legend', RIGHT - LEFT, false, 'railNote', reasons);
  lines.push(text(LEFT, y + 68, 'legend', frame.railNote, { fill: COLOUR.muted }));
  const railTop = y + 84;
  const column = { stage: 64, phase: 190, artifact: 430, owner: 1070, status: 1250 };
  lines.push(text(column.stage, railTop + 18, 'legend', 'Playbook stage', { fill: COLOUR.muted }));
  lines.push(text(column.phase, railTop + 18, 'legend', 'Our phase', { fill: COLOUR.muted }));
  lines.push(
    text(column.artifact, railTop + 18, 'legend', 'What it commits, which the next reads', {
      fill: COLOUR.muted,
    }),
  );
  lines.push(text(column.owner, railTop + 18, 'legend', 'Held by', { fill: COLOUR.muted }));
  frame.rail.forEach((row, i) => {
    const ry = railTop + 30 + i * RAIL_STEP;
    lines.push(
      rect(LEFT + 32, ry, RIGHT - LEFT - 32, RAIL_STEP - 6, {
        rx: '6',
        fill: COLOUR.wash,
        stroke: COLOUR.line,
      }),
    );
    lines.push(text(column.stage, ry + 22, 'legend', row.stage.toUpperCase(), { fill: COLOUR.muted }));
    fits(row.phase, 'brick-text', column.artifact - column.phase - 12, true, `rail[${i}].phase`, reasons);
    lines.push(text(column.phase, ry + 22, 'brick-text', row.phase, { weight: true }));
    fits(
      row.artifact,
      'brick-text',
      column.owner - column.artifact - 12,
      false,
      `rail[${i}].artifact`,
      reasons,
    );
    lines.push(text(column.artifact, ry + 22, 'brick-text', row.artifact, { fill: COLOUR.muted }));
    fits(row.owner, 'legend', column.status - column.owner - 12, false, `rail[${i}].owner`, reasons);
    lines.push(text(column.owner, ry + 22, 'legend', row.owner, { fill: COLOUR.muted }));
    const look = LOOK[row.status];
    const drawn = badge(column.status, ry - 9, badgeLabel(row), look.stroke, look.wash);
    if (column.status + drawn.width > RIGHT - 6)
      reasons.push(`frame.json: rail[${i}].gap does not fit its badge`);
    lines.push(...drawn.lines);
  });
  const firstY = railTop + 30 + (RAIL_STEP - 6) / 2;
  const lastY = railTop + 30 + (frame.rail.length - 1) * RAIL_STEP + (RAIL_STEP - 6) / 2;
  lines.push(
    `<path d="M${LEFT + 32} ${lastY} H${LEFT + 12} V${firstY} H${LEFT + 30}" fill="none" stroke="${COLOUR.ink}" stroke-width="1.5" marker-end="url(#a)"/>`,
  );
  y = railTop + 30 + frame.rail.length * RAIL_STEP + 12;

  // 3. The cards, one per anchor, under the heading of their stage or band.
  let stage = '';
  for (const anchor of frame.anchors) {
    if (anchor.stage !== stage) {
      stage = anchor.stage;
      lines.push(`<line x1="${LEFT}" y1="${y}" x2="${RIGHT}" y2="${y}" stroke="${COLOUR.line}"/>`);
      fits(stage, 'section-title', RIGHT - LEFT, true, `the heading ${stage}`, reasons);
      lines.push(text(LEFT, y + 38, 'section-title', stage, { weight: true }));
      y += 56;
    }
    const height = anchorHeight(anchor);
    lines.push(rect(LEFT, y, RIGHT - LEFT, height, { rx: '10', fill: COLOUR.wash, stroke: COLOUR.line }));
    if (anchor.kind === 'play') {
      const play = frame.plays.find((p) => p.id === anchor.id)!;
      const mark = rect(LEFT + 14, y + 14, 14, 22, {
        rx: '3',
        fill: play.entry ? COLOUR.clay : COLOUR.dark,
        stroke: 'none',
      });
      lines.push(mark);
      fits(anchor.title, 'brick-name', RIGHT - LEFT - 52, true, `the title of ${anchor.id}`, reasons);
      lines.push(text(LEFT + 38, y + 32, 'brick-name', anchor.title, { weight: true }));
    } else {
      fits(anchor.title, 'brick-name', RIGHT - LEFT - 28, true, `the title of ${anchor.id}`, reasons);
      lines.push(text(LEFT + 14, y + 32, 'brick-name', anchor.title, { weight: true }));
    }
    fits(anchor.cite, 'legend', RIGHT - LEFT - 28, false, `the cite of ${anchor.id}`, reasons);
    lines.push(text(LEFT + 14, y + 58, 'legend', anchor.cite, { fill: COLOUR.muted }));
    slotsTop.set(anchor.id, y + CARD_HEAD);
    y += height + CARD_GAP;
  }
  lines.push(`<line x1="${LEFT}" y1="${y}" x2="${RIGHT}" y2="${y}" stroke="${COLOUR.line}"/>`);
  fits(frame.footer, 'legend', RIGHT - LEFT, false, 'the footer', reasons);
  lines.push(text(LEFT, y + 32, 'legend', frame.footer, { fill: COLOUR.muted }));
  return { height: y + 52, slotsTop, frameLines: lines };
}

function brickBlock(brick: Brick, frame: Frame, layout: Layout, reasons: string[]): string[] {
  const file = `bricks/${brick.id}.json`;
  const anchor = frame.anchors.find((a) => a.id === brick.anchor);
  if (!anchor) return [];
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
  const badgeWidth = badges.reduce((sum, b) => sum + Math.ceil(textWidth(b.label, SIZE.badge, true)) + 28, 0);
  if (badgeWidth + textWidth(owner, SIZE.legend) > SLOT_ROOM + 8)
    reasons.push(`${file}: the components do not fit beside the badges`);
  const body = brick.status === 'n/a' ? `${brick.text} Not applicable: ${brick.reason}` : brick.text;
  const lines = slotText(brick.title, body);
  if (typeof lines === 'string') reasons.push(`${file}: ${lines}`);
  else {
    const origin = slotOrigin(layout, brick.anchor, brick.slot);
    out.push(...slotLines(origin.x, origin.y, look, badges, owner, lines));
  }
  if (brick.beyond) {
    const ledger = frame.anchors.find((a) => a.kind === 'ledger')!;
    const said = slotText(
      brick.title,
      `Playbook, ${brick.beyond.playbook}. architect-os: ${brick.beyond.ours}.`,
    );
    if (typeof said === 'string') reasons.push(`${file}: in the ledger, ${said}`);
    else {
      const origin = slotOrigin(layout, ledger.id, brick.beyond.slot);
      const beyondLook = { stroke: COLOUR.beyond, wash: COLOUR.beyondWash, dash: undefined, width: '1.5' };
      out.push(
        ...slotLines(
          origin.x,
          origin.y,
          beyondLook,
          [{ label: '▲ beyond', stroke: COLOUR.beyond, wash: COLOUR.beyondWash }],
          '',
          said,
        ),
      );
    }
  }
  out.push('</g>');
  return out;
}

/** The whole image, from the sources; refused, with every reason, when one of them is broken. */
export function architectureImage(sources: Sources): string {
  const reasons: string[] = [];
  const frame = readFrame(sources.frame, reasons);
  const layout = layoutFrame(frame, reasons);
  const bricks: Brick[] = [];
  for (const [name, value] of [...sources.bricks.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    const brick = readBrick(name, value, frame, sources, reasons);
    if (brick) bricks.push(brick);
  }
  // Each slot holds one brick, inside the capacity of its anchor; each component is held by one brick.
  const taken = new Map<string, string>();
  for (const brick of bricks) {
    const anchor = frame.anchors.find((a) => a.id === brick.anchor);
    if (!anchor) continue;
    if (brick.slot >= anchor.rows * COLUMNS)
      reasons.push(
        `bricks/${brick.id}.json: slot ${brick.slot} is past the capacity of ${anchor.id} (${anchor.rows * COLUMNS} slots)`,
      );
    const key = `${brick.anchor}#${brick.slot}`;
    const other = taken.get(key);
    if (other)
      reasons.push(
        `bricks/${brick.id}.json: slot ${brick.slot} of ${brick.anchor} is taken by bricks/${other}.json`,
      );
    else taken.set(key, brick.id);
    if (brick.beyond) {
      const ledger = frame.anchors.find((a) => a.kind === 'ledger')!;
      if (brick.beyond.slot >= ledger.rows * COLUMNS)
        reasons.push(
          `bricks/${brick.id}.json: beyond.slot ${brick.beyond.slot} is past the capacity of ${ledger.id} (${ledger.rows * COLUMNS} slots)`,
        );
      const lkey = `${ledger.id}#${brick.beyond.slot}`;
      const lother = taken.get(lkey);
      if (lother)
        reasons.push(
          `bricks/${brick.id}.json: beyond.slot ${brick.beyond.slot} is taken by bricks/${lother}.json`,
        );
      else taken.set(lkey, brick.id);
    }
  }
  const owners = new Map<string, string[]>();
  for (const brick of bricks)
    for (const c of brick.components) owners.set(c, [...(owners.get(c) ?? []), brick.id]);
  for (const [component, ids] of owners)
    if (ids.length > 1)
      reasons.push(`${component} is held by ${ids.map((id) => `bricks/${id}.json`).join(' and ')}`);
  // Every row the roadmap marks is drawn by a brick of that mark; every gap the rail names is a gap row.
  for (const row of sources.roadmap) {
    if (row.mark === 'next' && !bricks.some((b) => b.status === 'next' && b.roadmap.includes(row.label)))
      reasons.push(`What comes next holds the next row "${row.label}", which no brick names`);
    if (row.mark === 'gap' && !bricks.some((b) => b.status === 'gap' && b.gap.includes(row.id)))
      reasons.push(`What comes next holds the gap row ${row.id}, which no brick names`);
  }
  const gapRows = new Set(sources.roadmap.filter((row) => row.mark === 'gap').map((row) => row.id));
  frame.rail.forEach((row, i) => {
    for (const gap of row.gap)
      if (!gapRows.has(gap))
        reasons.push(
          `frame.json: rail[${i}].gap names ${gap}, which What comes next does not hold as a gap row`,
        );
  });
  const blocks: string[] = [];
  const order = new Map(frame.anchors.map((a, i) => [a.id, i]));
  bricks.sort(
    (a, b) => order.get(a.anchor)! - order.get(b.anchor)! || a.slot - b.slot || (a.id < b.id ? -1 : 1),
  );
  for (const brick of bricks) {
    blocks.push(`<!-- brick ${brick.id} -->`);
    blocks.push(...brickBlock(brick, frame, layout, reasons));
  }
  if (reasons.length > 0) throw new ArchitectureRefused([...new Set(reasons)].sort());
  const header = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${layout.height}" width="${WIDTH}" height="${layout.height}" role="img" aria-labelledby="t d" font-family="Arial">`,
    '<!--',
    'Typography (SVG units)',
    'family = Arial',
    ...Object.entries(SIZE).map(([role, size]) => `${role} = ${size}`),
    '-->',
    `<title id="t">${escapeXml(frame.title)}</title>`,
    `<desc id="d">${escapeXml(frame.desc)}</desc>`,
    '<defs>',
    `<marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${COLOUR.ink}"/></marker>`,
    '</defs>',
    rect(0.5, 0.5, WIDTH - 1, layout.height - 1, { rx: '10', fill: COLOUR.white, stroke: COLOUR.line }),
  ];
  return [...header, ...layout.frameLines, ...blocks, '</svg>', ''].join('\n');
}

// ---------------------------------------------------------------------------------------------------------------------
// The files.

function kindOf(root: string): (path: string) => PathKind {
  return (path) => {
    if (path === '' || path.startsWith('/') || path.split('/').includes('..')) return undefined;
    const full = join(root, path);
    if (!existsSync(full)) return undefined;
    const stat = lstatSync(full);
    return stat.isFile() ? 'file' : stat.isDirectory() ? 'directory' : undefined;
  };
}

/** The sources of the image under `root`, read from its files. */
export function loadSources(root: string): Sources {
  const dir = join(root, ARCHITECTURE_DIR);
  const parse = (path: string): unknown => {
    const raw = readFileSync(path, 'utf8');
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return raw;
    }
  };
  const bricks = new Map<string, unknown>();
  for (const name of readdirSync(join(dir, 'bricks')).sort())
    bricks.set(name, parse(join(dir, 'bricks', name)));
  return {
    frame: parse(join(dir, 'frame.json')),
    bricks,
    roadmap: roadmapRows(readFileSync(join(root, ROADMAP_FILE), 'utf8')),
    kindOf: kindOf(root),
  };
}

/**
 * What `npm run diagram:architecture` does, under `root`: writes ARCHITECTURE_IMAGE whole from its sources, only if it
 * differs, and returns whether it wrote. It starts no process and writes no other file.
 */
export function writeArchitectureImage(root: string): boolean {
  const file = join(root, ARCHITECTURE_IMAGE);
  const next = architectureImage(loadSources(root));
  let current: string | undefined;
  try {
    current = readFileSync(file, 'utf8');
  } catch {
    current = undefined;
  }
  if (next === current) return false;
  writeFileSync(file, next);
  return true;
}
