import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { findCredential, parseCredentialShapes, type CredentialShape } from '@architect-os/sandbox';
import {
  ID,
  PAGE,
  Reader,
  movingFacts,
  type PathKind,
  type Practice,
  type RoadmapRow,
  type Sources,
} from './architecture-reader.js';
import { readExplanation, wordsOf, type Explanation } from './explanation-file.js';
import { STATUSES, type Status } from './svg-kit.js';

// The descriptive files of the three views of docs/diagrams/ (journal §205), read and checked whole before any image is
// drawn: docs/diagrams/architecture/frame.json (our loop, its stations and bands), one file per brick under bricks/,
// overview.json (the one-page view) and one file per explanation under explain/; with the roadmap of
// docs/technical-reference.md (« What comes next ») and the files of the tree the literal checks read. Every refusal
// names its file and what is wrong; the generator draws nothing until there is none.
//
// Status has one source: a brick file. Neither overview.json nor an explanation holds a status or a gap id: their
// schema has no such key, so one typed again there is refused as an unknown key, and every mark they show is computed
// from the brick it names. The playbook enters a file only as a practice of a closed list with its pages, never as a
// sentence: a title or a text that cites a page is refused.

export {
  ID,
  PRACTICES,
  Reader,
  practiceWords,
  type PathKind,
  type Practice,
  type PracticeName,
  type RoadmapRow,
  type Sources,
} from './architecture-reader.js';

export const ARCHITECTURE_DIR = join('docs', 'diagrams', 'architecture');
export const ROADMAP_FILE = join('docs', 'technical-reference.md');
export const CREDENTIAL_SHAPES = '.github/claude-review/credential-shapes.json';
export const PACKAGE_FILE = 'package.json';
export const REGENERATE = 'npm run diagram:architecture';

export interface Anchor {
  id: string;
  kind: 'station' | 'band' | 'ledger';
  number: number;
  name: string;
  commands: string[];
  owners: string[];
  practices: Practice[];
  rows: number;
}
export interface Frame {
  /** The line over the title of the catalogue, in quiet labels. */
  kicker: string;
  title: string;
  subtitle: string;
  desc: string;
  anchors: Anchor[];
  legend: Record<Status | 'beyond', string>;
  footer: string;
}
export interface Beyond {
  slot: number;
  playbook: Practice;
  ours: string;
}
export interface Brick {
  id: string;
  anchor: string;
  slot: number;
  title: string;
  status: Status;
  text: string;
  practice: Practice;
  components: string[];
  paths: string[];
  evidence: string[];
  roadmap: string[];
  gap: string[];
  reason: string;
  beyond: Beyond | undefined;
}

/** An anchor of frame.json holds at most four rows of three slots: the most bricks any card of any view must place. */
export const ANCHOR_ROWS_MAX = 4;
export const SLOTS_PER_ROW = 3;
export const ANCHOR_SLOTS_MAX = ANCHOR_ROWS_MAX * SLOTS_PER_ROW;

export const OVERVIEW_ZONES = ['host', 'sandbox', 'github'] as const;
export type OverviewZone = (typeof OVERVIEW_ZONES)[number];
export interface OverviewStation {
  anchor: string;
  core: string;
  zone: OverviewZone;
  operator: string;
  carries: string;
  lines: string[];
}
export type Point = [number, number];
/** Where the overview draws each thing (journal §258): data, checked by the generator for overlap and room. */
export interface OverviewLayout {
  width: number;
  ground: number;
  nodes: Point[];
  tangents: Point[];
  end: Point;
  cards: { x: number; y: number; w: number; radii: [number, number, number, number] }[];
  via: Point;
  reflect: Point;
  host: Point;
  terrain: { zone: 'sandbox' | 'github'; word: Point; points: Point[] }[];
}
export interface OverviewItem {
  brick: string;
  label: string;
}
export interface Overview {
  kicker: string;
  title: string;
  lead: string[];
  desc: string;
  zones: Record<OverviewZone, string>;
  layout: OverviewLayout;
  stations: OverviewStation[];
  readers: { station: string; call: string; files: { path: string; station: string; label: string }[] };
  reflect: { anchor: string; core: string; from: string; to: string; merged: string; lines: string[] };
  foundation: { anchor: string; items: OverviewItem[] };
  platform: { anchor: string; items: OverviewItem[]; note: string };
  legend: string;
}

export interface Model {
  frame: Frame;
  bricks: Brick[];
  overview: Overview;
  explanations: Explanation[];
}

export class ArchitectureRefused extends Error {
  constructor(readonly reasons: string[]) {
    super(`the views of the architecture are refused:\n${reasons.join('\n')}`);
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

function readFrame(value: unknown, reasons: string[], packageScripts: Set<string>, sources: Sources): Frame {
  const r = new Reader('frame.json', reasons);
  const root = r.object(value, 'the frame', {
    required: ['kicker', 'title', 'subtitle', 'desc', 'anchors', 'legend', 'footer'],
  });
  const legendRecord = r.object(root['legend'] ?? {}, 'legend', { required: [...STATUSES, 'beyond'] });
  const legend = Object.fromEntries(
    [...STATUSES, 'beyond'].map((key) => [key, r.string(legendRecord[key] ?? '', `legend.${key}`)]),
  ) as Record<Status | 'beyond', string>;
  const anchors = r.list(root['anchors'], 'anchors').map((a, i): Anchor => {
    const where = `anchors[${i}]`;
    const o = r.object(a, where, {
      required: ['id', 'kind', 'number', 'name', 'commands', 'owners', 'practices', 'rows'],
    });
    const id = r.string(o['id'], `${where}.id`);
    if (!ID.test(id)) r.fail(`${where}.id "${id}" is not an identifier`);
    const commands = r.strings(o['commands'] ?? [], `${where}.commands`);
    for (const command of commands)
      if (!packageScripts.has(command))
        r.fail(`${where}.commands names ${command}, which is no script of package.json`);
    const owners = r.strings(o['owners'] ?? [], `${where}.owners`);
    for (const owner of owners)
      if (sources.kindOf(owner.replace(/\/$/, '')) === undefined)
        r.fail(`${where}.owners names ${owner}, which the tree does not hold`);
    return {
      id,
      kind: r.oneOf(o['kind'], `${where}.kind`, ['station', 'band', 'ledger'] as const),
      number: r.integer(o['number'], `${where}.number`, 1),
      name: r.string(o['name'], `${where}.name`),
      commands,
      owners,
      practices: r
        .list(o['practices'] ?? [], `${where}.practices`)
        .map((p, j) => r.practice(p, `${where}.practices[${j}]`, true)),
      rows: r.integer(o['rows'], `${where}.rows`, 1),
    };
  });
  const ids = anchors.map((a) => a.id);
  for (const id of new Set(ids))
    if (ids.filter((x) => x === id).length > 1) r.fail(`the anchor ${id} is named twice`);
  anchors.forEach((a, i) => {
    if (a.number !== i + 1) r.fail(`anchors[${i}] is numbered ${a.number}, not ${i + 1}`);
    if (a.rows > ANCHOR_ROWS_MAX)
      r.fail(`anchors[${i}] has ${a.rows} rows of slots, ${ANCHOR_ROWS_MAX} at most`);
  });
  if (anchors.filter((a) => a.kind === 'ledger').length !== 1)
    r.fail('the frame holds exactly one ledger anchor');
  return {
    kicker: r.string(root['kicker'], 'kicker'),
    title: r.string(root['title'], 'title'),
    subtitle: r.string(root['subtitle'], 'subtitle'),
    desc: r.string(root['desc'], 'desc'),
    anchors,
    legend,
    footer: r.string(root['footer'], 'footer'),
  };
}

/** A component is a top-level directory of the shape COMPONENT of .dependency-cruiser.cjs names, or one of packages/*. */
const COMPONENT = /^(gateway|data|(services|modules|tools|packages)\/[a-z][a-z0-9-]*)$/;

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
    required: ['anchor', 'slot', 'title', 'status', 'text', 'practice'],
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
    practice:
      o['practice'] === undefined
        ? { name: 'none', pages: '', reason: '' }
        : r.practice(o['practice'], 'practice', true),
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
      playbook: r.practice(b['playbook'], 'beyond.playbook', false),
      ours: r.string(b['ours'], 'beyond.ours'),
    };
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
    if (status === brick.status && !present) r.fail(`a brick marked ${status} gives no ${key}`);
    if (status !== brick.status && present)
      r.fail(`a brick marked ${brick.status} gives ${key}, which belongs to ${status}`);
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
  for (const [key, content] of [
    ['title', brick.title],
    ['text', brick.text],
    ['beyond', brick.beyond ? brick.beyond.ours : ''],
  ] as const) {
    movingFacts(r, key, content);
    if (PAGE.test(content)) r.fail(`${key} cites a page of the playbook; a page belongs to practice`);
  }
  return brick;
}

/** A point of the layout: two numbers, each at least 0. */
function point(r: Reader, value: unknown, where: string): Point {
  const list = r.list(value, where);
  if (list.length !== 2 || !list.every((v) => typeof v === 'number' && Number.isFinite(v))) {
    r.fail(`${where} is not a point of two numbers`);
    return [0, 0];
  }
  return [list[0] as number, list[1] as number];
}

function readLayout(r: Reader, value: unknown, stations: number): OverviewLayout {
  const o = r.object(value, 'layout', {
    required: ['width', 'ground', 'nodes', 'tangents', 'end', 'cards', 'via', 'reflect', 'host', 'terrain'],
  });
  const points = (v: unknown, where: string, count?: number) => {
    const list = r.list(v, where).map((p, i) => point(r, p, `${where}[${i}]`));
    if (count !== undefined && list.length !== count)
      r.fail(`${where} holds ${list.length} points, one per station: ${count}`);
    return list;
  };
  const cards = r.list(o['cards'], 'layout.cards').map((c, i) => {
    const where = `layout.cards[${i}]`;
    const co = r.object(c, where, { required: ['x', 'y', 'w', 'radii'] });
    const radii = r
      .list(co['radii'], `${where}.radii`)
      .map((v, j) => r.integer(v, `${where}.radii[${j}]`, 0));
    if (radii.length !== 4) r.fail(`${where}.radii holds the four radii of a sheet`);
    return {
      x: r.integer(co['x'], `${where}.x`, 0),
      y: r.integer(co['y'], `${where}.y`, 0),
      w: r.integer(co['w'], `${where}.w`, 1),
      radii: [radii[0] ?? 0, radii[1] ?? 0, radii[2] ?? 0, radii[3] ?? 0] as [number, number, number, number],
    };
  });
  if (cards.length !== stations)
    r.fail(`layout.cards holds ${cards.length} sheets, one per station: ${stations}`);
  return {
    width: r.integer(o['width'], 'layout.width', 1),
    ground: r.integer(o['ground'], 'layout.ground', 1),
    nodes: points(o['nodes'], 'layout.nodes', stations),
    tangents: points(o['tangents'], 'layout.tangents', stations),
    end: point(r, o['end'], 'layout.end'),
    cards,
    via: point(r, o['via'], 'layout.via'),
    reflect: point(r, o['reflect'], 'layout.reflect'),
    host: point(r, o['host'], 'layout.host'),
    terrain: r.list(o['terrain'], 'layout.terrain').map((t, i) => {
      const where = `layout.terrain[${i}]`;
      const to = r.object(t, where, { required: ['zone', 'word', 'points'] });
      const pts = points(to['points'], `${where}.points`);
      if (pts.length < 4) r.fail(`${where}.points holds fewer than four points`);
      return {
        zone: r.oneOf(to['zone'], `${where}.zone`, ['sandbox', 'github'] as const),
        word: point(r, to['word'], `${where}.word`),
        points: pts,
      };
    }),
  };
}

function readOverview(
  value: unknown,
  frame: Frame,
  bricks: Map<string, Brick>,
  sources: Sources,
  reasons: string[],
): Overview {
  const r = new Reader('overview.json', reasons);
  const root = r.object(value, 'the overview', {
    required: [
      'kicker',
      'title',
      'lead',
      'desc',
      'zones',
      'layout',
      'stations',
      'readers',
      'reflect',
      'foundation',
      'platform',
      'legend',
    ],
  });
  const brickId = (v: unknown, where: string): string => {
    const id = r.string(v, where);
    if (id !== '' && !bricks.has(id)) r.fail(`${where} names the brick ${id}, which no brick file holds`);
    return id;
  };
  const stationAnchors = frame.anchors.filter((a) => a.kind === 'station');
  const stations = r.list(root['stations'], 'stations').map((s, i): OverviewStation => {
    const where = `stations[${i}]`;
    const o = r.object(s, where, { required: ['anchor', 'core', 'zone', 'operator', 'carries', 'lines'] });
    const anchor = r.string(o['anchor'], `${where}.anchor`);
    if (stationAnchors[i]?.id !== anchor)
      r.fail(
        `${where}.anchor is ${anchor}, and station ${i + 1} of the frame is ${stationAnchors[i]?.id ?? 'none'}`,
      );
    const core = brickId(o['core'], `${where}.core`);
    if (bricks.get(core) && bricks.get(core)!.anchor !== anchor)
      r.fail(`${where}.core is the brick ${core}, which is not a brick of ${anchor}`);
    const lines = r.strings(o['lines'], `${where}.lines`);
    if (lines.length > 3) r.fail(`${where}.lines holds more than 3 lines`);
    return {
      anchor,
      core,
      zone: r.oneOf(o['zone'], `${where}.zone`, OVERVIEW_ZONES),
      operator: r.string(o['operator'], `${where}.operator`),
      carries: r.string(o['carries'], `${where}.carries`),
      lines,
    };
  });
  if (stations.length !== 6) r.fail('stations holds the six stations of the band, no more, no fewer');
  const readersRecord = r.object(root['readers'], 'readers', { required: ['station', 'call', 'files'] });
  const stationIds = stations.map((s) => s.anchor);
  const readers = {
    station: r.oneOf(readersRecord['station'], 'readers.station', stationIds),
    call: r.string(readersRecord['call'], 'readers.call'),
    files: r.list(readersRecord['files'], 'readers.files').map((f, i) => {
      const o = r.object(f, `readers.files[${i}]`, { required: ['path', 'station', 'label'] });
      return {
        path: r.string(o['path'], `readers.files[${i}].path`),
        station: r.oneOf(o['station'], `readers.files[${i}].station`, stationIds),
        label: r.string(o['label'], `readers.files[${i}].label`),
      };
    }),
  };
  // The rings of the readers are a literal check: each file drawn calls the reader of a sealed receipt, and each file of the
  // sources of packages/ and tools/ that calls it is drawn, but for its own module and the issuer.
  const calls = (path: string) => (sources.readText(path) ?? '').includes(readers.call);
  for (const f of readers.files)
    if (!calls(f.path)) r.fail(`readers.files names ${f.path}, which does not call ${readers.call}`);
  const drawn = new Set(readers.files.map((f) => f.path));
  const exempt = new Set([
    'packages/sandbox/src/step-admission.ts',
    'packages/sandbox/src/step-admission-issuer.ts',
  ]);
  for (const dir of ['packages', 'tools'])
    for (const path of sources.listFiles(dir))
      if (/\/src\/.*\.ts$/.test(path) && !exempt.has(path) && !drawn.has(path) && calls(path))
        r.fail(`${path} calls ${readers.call}, and readers.files does not draw it`);
  const ref = r.object(root['reflect'], 'reflect', {
    required: ['anchor', 'core', 'from', 'to', 'merged', 'lines'],
  });
  const reflectAnchor = r.string(ref['anchor'], 'reflect.anchor');
  if (stationAnchors[6]?.id !== reflectAnchor)
    r.fail(
      `reflect.anchor is ${reflectAnchor}, and station 7 of the frame is ${stationAnchors[6]?.id ?? 'none'}`,
    );
  const reflectLines = r.strings(ref['lines'], 'reflect.lines');
  if (reflectLines.length > 3) r.fail('reflect.lines holds more than 3 lines');
  const reflect = {
    anchor: reflectAnchor,
    core: brickId(ref['core'], 'reflect.core'),
    from: r.oneOf(ref['from'], 'reflect.from', stationIds),
    to: r.oneOf(ref['to'], 'reflect.to', stationIds),
    merged: r.oneOf(ref['merged'], 'reflect.merged', stationIds),
    lines: reflectLines,
  };
  const band = (key: 'foundation' | 'platform', extra: string[]) => {
    const o = r.object(root[key], key, { required: ['anchor', 'items', ...extra] });
    const anchor = r.string(o['anchor'], `${key}.anchor`);
    const frameAnchor = frame.anchors.find((a) => a.id === anchor);
    if (!frameAnchor || frameAnchor.kind !== 'band')
      r.fail(`${key}.anchor is ${anchor}, which is no band of the frame`);
    const items = r.list(o['items'], `${key}.items`).map((item, i): OverviewItem => {
      const io = r.object(item, `${key}.items[${i}]`, { required: ['brick', 'label'] });
      const id = brickId(io['brick'], `${key}.items[${i}].brick`);
      if (bricks.get(id) && bricks.get(id)!.anchor !== anchor)
        r.fail(`${key}.items[${i}] is the brick ${id}, which is not a brick of ${anchor}`);
      return { brick: id, label: r.string(io['label'], `${key}.items[${i}].label`) };
    });
    const ids = items.map((i) => i.brick);
    if (new Set(ids).size !== ids.length) r.fail(`${key}.items names a brick twice`);
    return { anchor, items, o };
  };
  const foundation = band('foundation', []);
  const platform = band('platform', ['note']);
  const lead = r.strings(root['lead'], 'lead');
  if (lead.length < 1 || lead.length > 2) r.fail('lead holds one or two lines');
  const zonesRecord = r.object(root['zones'], 'zones', { required: [...OVERVIEW_ZONES] });
  const overview: Overview = {
    kicker: r.string(root['kicker'], 'kicker'),
    title: r.string(root['title'], 'title'),
    lead,
    desc: r.string(root['desc'], 'desc'),
    zones: {
      host: r.string(zonesRecord['host'], 'zones.host'),
      sandbox: r.string(zonesRecord['sandbox'], 'zones.sandbox'),
      github: r.string(zonesRecord['github'], 'zones.github'),
    },
    layout: readLayout(r, root['layout'], stations.length),
    stations,
    readers,
    reflect,
    foundation: { anchor: foundation.anchor, items: foundation.items },
    platform: {
      anchor: platform.anchor,
      items: platform.items,
      note: r.string(platform.o['note'], 'platform.note'),
    },
    legend: r.string(root['legend'], 'legend'),
  };
  for (const content of [
    overview.kicker,
    overview.title,
    ...overview.lead,
    ...Object.values(overview.zones),
    ...stations.flatMap((s) => [s.operator, s.carries, ...s.lines]),
    ...reflect.lines,
    overview.platform.note,
  ]) {
    movingFacts(r, 'a text', content);
    if (PAGE.test(content))
      r.fail(`a text cites a page of the playbook; a page belongs to the frame: "${content}"`);
  }
  return overview;
}

/**
 * The shapes of a credential no text of a view may hold: the one descriptive file that writes them, read by the reader
 * of packages/sandbox (its schema, its normalisation), never by a second reader here.
 */
export function credentialShapes(sources: Sources, reasons: string[]): readonly CredentialShape[] {
  try {
    return parseCredentialShapes(JSON.parse(sources.readText(CREDENTIAL_SHAPES) ?? '') as unknown);
  } catch {
    reasons.push(`${CREDENTIAL_SHAPES} cannot be read`);
    return [];
  }
}

/** Every text a file gives an image, by its file, for the checks that read them all. */
function textsOf(model: Model): [string, string][] {
  const out: [string, string][] = [];
  for (const b of model.bricks)
    for (const t of [b.title, b.text, b.reason, b.beyond?.ours ?? '']) out.push([`bricks/${b.id}.json`, t]);
  const o = model.overview;
  for (const t of [
    o.kicker,
    o.title,
    ...o.lead,
    o.desc,
    ...Object.values(o.zones),
    o.legend,
    o.platform.note,
    ...o.reflect.lines,
    ...o.stations.flatMap((s) => [s.operator, s.carries, ...s.lines]),
  ])
    out.push(['overview.json', t]);
  for (const e of model.explanations) for (const t of wordsOf(e)) out.push([`explain/${e.id}.json`, t]);
  for (const t of [
    model.frame.kicker,
    model.frame.title,
    model.frame.subtitle,
    model.frame.desc,
    model.frame.footer,
  ])
    out.push(['frame.json', t]);
  return out;
}

const byName = ([a]: [string, unknown], [b]: [string, unknown]) => (a < b ? -1 : a > b ? 1 : 0);

/** The model of the three views, from the sources; refused, with every reason, when one of them is broken. */
export function readModel(sources: Sources): Model {
  const reasons: string[] = [];
  let scripts = new Set<string>();
  try {
    scripts = new Set(
      Object.keys(
        (JSON.parse(sources.readText(PACKAGE_FILE) ?? '') as { scripts: Record<string, string> }).scripts,
      ),
    );
  } catch {
    reasons.push(`${PACKAGE_FILE} cannot be read`);
  }
  const frame = readFrame(sources.frame, reasons, scripts, sources);
  const bricks: Brick[] = [];
  for (const [name, value] of [...sources.bricks.entries()].sort(byName)) {
    const brick = readBrick(name, value, frame, sources, reasons);
    if (brick) bricks.push(brick);
  }
  const index = new Map(bricks.map((b) => [b.id, b]));
  // Each slot holds one brick, inside the capacity of its anchor; each component is held by one brick.
  const taken = new Map<string, string>();
  const ledger = frame.anchors.find((a) => a.kind === 'ledger');
  for (const brick of bricks) {
    const anchor = frame.anchors.find((a) => a.id === brick.anchor);
    if (!anchor) continue;
    if (brick.slot >= anchor.rows * SLOTS_PER_ROW)
      reasons.push(
        `bricks/${brick.id}.json: slot ${brick.slot} is past the capacity of ${anchor.id} (${anchor.rows * SLOTS_PER_ROW} slots)`,
      );
    const key = `${brick.anchor}#${brick.slot}`;
    const other = taken.get(key);
    if (other)
      reasons.push(
        `bricks/${brick.id}.json: slot ${brick.slot} of ${brick.anchor} is taken by bricks/${other}.json`,
      );
    else taken.set(key, brick.id);
    if (brick.beyond && ledger) {
      if (brick.beyond.slot >= ledger.rows * SLOTS_PER_ROW)
        reasons.push(
          `bricks/${brick.id}.json: beyond.slot ${brick.beyond.slot} is past the capacity of ${ledger.id} (${ledger.rows * SLOTS_PER_ROW} slots)`,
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
  // Every row the roadmap marks is drawn by a brick of that mark.
  for (const row of sources.roadmap) {
    if (row.mark === 'next' && !bricks.some((b) => b.status === 'next' && b.roadmap.includes(row.label)))
      reasons.push(`What comes next holds the next row "${row.label}", which no brick names`);
    if (row.mark === 'gap' && !bricks.some((b) => b.status === 'gap' && b.gap.includes(row.id)))
      reasons.push(`What comes next holds the gap row ${row.id}, which no brick names`);
  }
  const overview = readOverview(sources.overview, frame, index, sources, reasons);
  const explanations: Explanation[] = [];
  for (const [name, value] of [...sources.explanations.entries()].sort(byName)) {
    const e = readExplanation(name, value, scripts, sources, reasons);
    if (e) explanations.push(e);
  }
  const numbers = explanations.map((e) => e.number).sort((a, b) => a - b);
  if (numbers.some((n, i) => n !== i + 1))
    reasons.push('explain/: the explanations are numbered from 1 without a gap');
  const model = { frame, bricks, overview, explanations };
  const shapes = credentialShapes(sources, reasons);
  for (const [file, content] of textsOf(model)) {
    const shape = findCredential(content, shapes);
    if (shape !== undefined) reasons.push(`${file}: a text holds the shape of a credential, ${shape}`);
  }
  if (reasons.length > 0) throw new ArchitectureRefused([...new Set(reasons)].sort());
  return model;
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

/** The reading of the tree under `root` that the checks use: text of a regular file, regular files under a directory. */
export function treeReader(root: string): Pick<Sources, 'kindOf' | 'readText' | 'listFiles'> {
  const kind = kindOf(root);
  const listFiles = (dir: string): string[] => {
    if (kind(dir) !== 'directory') return [];
    const out: string[] = [];
    for (const name of readdirSync(join(root, dir)).sort()) {
      if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue;
      const path = `${dir}/${name}`;
      const k = kind(path);
      if (k === 'directory') out.push(...listFiles(path));
      else if (k === 'file') out.push(path);
    }
    return out;
  };
  return {
    kindOf: kind,
    readText: (path) => (kind(path) === 'file' ? readFileSync(join(root, path), 'utf8') : undefined),
    listFiles,
  };
}

/** The sources of the views under `root`, read from its files. */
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
  const folder = (name: string) => {
    const out = new Map<string, unknown>();
    for (const file of readdirSync(join(dir, name)).sort()) out.set(file, parse(join(dir, name, file)));
    return out;
  };
  return {
    frame: parse(join(dir, 'frame.json')),
    bricks: folder('bricks'),
    overview: parse(join(dir, 'overview.json')),
    explanations: folder('explain'),
    roadmap: roadmapRows(readFileSync(join(root, ROADMAP_FILE), 'utf8')),
    ...treeReader(root),
  };
}
