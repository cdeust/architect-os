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
  type Reading,
  type RoadmapRow,
  type Sources,
} from './architecture-reader.js';
import { FACTS_FILE, capital, inWords, readFacts } from './view-facts.js';
import { readExplanation, wordsOf, type Explanation } from './explanation-file.js';
import { overviewTexts, readOverview, type Overview } from './overview-file.js';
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
  /** The sentence that opens the image of the bricks of a part, that of the ledger, and the index of the images. */
  leads: { bricks: string; ledger: string; index: string };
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
const ANCHOR_ROWS_MAX = 4;
export const SLOTS_PER_ROW = 3;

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

function readFrame(value: unknown, { sources, facts, scripts, reasons }: Reading): Frame {
  const r = new Reader('frame.json', reasons, facts);
  const root = r.object(value, 'the frame', {
    required: ['kicker', 'title', 'subtitle', 'desc', 'anchors', 'legend', 'leads', 'footer'],
  });
  const legendRecord = r.object(root['legend'] ?? {}, 'legend', { required: [...STATUSES, 'beyond'] });
  const legend = Object.fromEntries(
    [...STATUSES, 'beyond'].map((key) => [key, r.string(legendRecord[key] ?? '', `legend.${key}`)]),
  ) as Record<Status | 'beyond', string>;
  const leads = r.object(root['leads'] ?? {}, 'leads', { required: ['bricks', 'ledger', 'index'] });
  const anchors = r.list(root['anchors'], 'anchors').map((a, i): Anchor => {
    const where = `anchors[${i}]`;
    const o = r.object(a, where, {
      required: ['id', 'kind', 'number', 'name', 'commands', 'owners', 'practices', 'rows'],
    });
    const id = r.string(o['id'], `${where}.id`);
    if (!ID.test(id)) r.fail(`${where}.id "${id}" is not an identifier`);
    const commands = r.strings(o['commands'] ?? [], `${where}.commands`);
    for (const command of commands)
      if (!scripts.has(command))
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
    leads: {
      bricks: r.string(leads['bricks'], 'leads.bricks'),
      ledger: r.string(leads['ledger'], 'leads.ledger'),
      index: r.string(leads['index'], 'leads.index'),
    },
    footer: r.string(root['footer'], 'footer'),
  };
}

/** A component is a top-level directory of the shape COMPONENT of .dependency-cruiser.cjs names, or one of packages/*. */
const COMPONENT = /^(gateway|data|(services|modules|tools|packages)\/[a-z][a-z0-9-]*)$/;

/** A scenario of a feature file, as Gherkin opens one: the proof of a ready brick, which an emptied file is not. */
const SCENARIO = /^\s*(?:Scenario|Scenario Outline|Example):/m;

function readBrick(
  name: string,
  value: unknown,
  frame: Frame,
  { sources, facts, reasons }: Reading,
): Brick | undefined {
  const file = `bricks/${name}`;
  const r = new Reader(file, reasons, facts);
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
    roadmap: o['roadmap'] === undefined ? [] : r.strings(o['roadmap'], 'roadmap', 'label'),
    gap: o['gap'] === undefined ? [] : r.strings(o['gap'], 'gap'),
    reason: o['reason'] === undefined ? '' : r.string(o['reason'], 'reason'),
    beyond: o['beyond'] === undefined ? undefined : readBeyond(o['beyond'], r),
  };
  if (brick.beyond && brick.status !== 'ready') r.fail('beyond is said of a brick that is not ready');
  checkProof(brick, r);
  checkNames(brick, sources, r);
  checkWords(brick, r);
  return brick;
}

function readBeyond(value: unknown, r: Reader): Brick['beyond'] {
  const b = r.object(value, 'beyond', { required: ['slot', 'playbook', 'ours'] });
  return {
    slot: r.integer(b['slot'], 'beyond.slot', 0),
    playbook: r.practice(b['playbook'], 'beyond.playbook', false),
    ours: r.string(b['ours'], 'beyond.ours'),
  };
}

/** The proof each mark asks for, and nothing that belongs to another mark. */
function checkProof(brick: Brick, r: Reader): void {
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
}

/** Every file, component and row of the roadmap a brick names is there. */
function checkNames(brick: Brick, sources: Sources, r: Reader): void {
  for (const path of brick.evidence)
    if (!path.endsWith('.feature') || sources.kindOf(path) !== 'file')
      r.fail(`evidence names ${path}, which is not a .feature file of the tree`);
    else if (!SCENARIO.test(sources.readText(path) ?? ''))
      r.fail(`evidence names ${path}, which holds no scenario`);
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
}

/** The sentences of a brick hold no fact that moves, and cite no page. */
function checkWords(brick: Brick, r: Reader): void {
  for (const [key, content] of [
    ['title', brick.title],
    ['text', brick.text],
    ['beyond', brick.beyond ? brick.beyond.ours : ''],
  ] as const) {
    movingFacts(r, key, content);
    if (PAGE.test(content)) r.fail(`${key} cites a page of the playbook; a page belongs to practice`);
  }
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
  for (const t of overviewTexts(model.overview)) out.push(['overview.json', t]);
  for (const e of model.explanations) for (const t of wordsOf(e)) out.push([`explain/${e.id}.json`, t]);
  for (const t of [
    model.frame.kicker,
    model.frame.title,
    model.frame.subtitle,
    model.frame.desc,
    model.frame.footer,
    ...Object.values(model.frame.legend),
    ...Object.values(model.frame.leads),
  ])
    out.push(['frame.json', t]);
  return out;
}

const byName = ([a]: [string, unknown], [b]: [string, unknown]) => (a < b ? -1 : a > b ? 1 : 0);

/** What each reader is given: the facts of the code, the counts of the parts of the frame, the scripts of package.json. */
function readingOf(sources: Sources, reasons: string[]): Reading {
  let scripts = new Set<string>();
  try {
    const { scripts: held } = JSON.parse(sources.readText(PACKAGE_FILE) ?? '') as { scripts: object };
    scripts = new Set(Object.keys(held));
  } catch {
    reasons.push(`${PACKAGE_FILE} cannot be read`);
  }
  const parts = (Object(sources.frame) as { anchors?: { kind?: unknown }[] }).anchors ?? [];
  const count = (kind: string) => inWords(parts.filter((part) => Object(part).kind === kind).length);
  const facts = readFacts(sources.facts, sources, reasons).and({
    Parts: capital(inWords(parts.length)),
    Stations: capital(count('station')),
    Bands: capital(count('band')),
  });
  return { sources, facts, scripts, reasons };
}

/** The model of the three views, from the sources; refused, with every reason, when one of them is broken. */
export function readModel(sources: Sources): Model {
  const reasons: string[] = [];
  const reading = readingOf(sources, reasons);
  const frame = readFrame(sources.frame, reading);
  const bricks: Brick[] = [];
  for (const [name, value] of [...sources.bricks.entries()].sort(byName)) {
    const brick = readBrick(name, value, frame, reading);
    if (brick) bricks.push(brick);
  }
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
  const stations = frame.anchors.filter((a) => a.kind !== 'ledger').map((a) => a.id);
  const overview = readOverview(sources.overview, stations, reading);
  const explanations: Explanation[] = [];
  for (const [name, value] of [...sources.explanations.entries()].sort(byName)) {
    const e = readExplanation(name, value, reading);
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
    facts: parse(join(root, FACTS_FILE)),
    explanations: folder('explain'),
    roadmap: roadmapRows(readFileSync(join(root, ROADMAP_FILE), 'utf8')),
    ...treeReader(root),
  };
}
