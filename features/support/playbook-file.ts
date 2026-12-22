import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ARCHITECTURE_DIR, ID, PRACTICES, Reader } from './architecture-files.js';

// docs/diagrams/architecture/playbook.json, read against its schema: the practices of Anthropic's AI-native SDLC
// playbook, their pages and entry flags, and the dependencies its figure 3 (p. 9) draws between them (journal §226). It
// holds no status: playbook-coverage.ts computes the coverage of each practice from the bricks that cite it.

const PLAYBOOK_FILE = join(ARCHITECTURE_DIR, 'playbook.json');

export type EdgeKind = 'requires' | 'helps';
export const EDGE_KINDS: readonly EdgeKind[] = ['requires', 'helps'];

export interface PlaybookPractice {
  id: string;
  name: string;
  pages: string;
  entry: boolean;
  /** The playbook names it, and no dependency graph of the playbook draws it. */
  outside: boolean;
}

interface PlaybookEdge {
  from: string;
  to: string;
  kind: EdgeKind;
}

export interface Playbook {
  title: string;
  subtitle: string;
  desc: string;
  figure: { number: number; page: string };
  outside: string;
  beyond: string;
  practices: PlaybookPractice[];
  edges: PlaybookEdge[];
}

/** The closed list of the practices a brick may cite, but none. */
const NAMES = PRACTICES.filter((p) => p !== 'none');
const PAGES = /^p\. (\d+)(?:-(\d+))?$/;

/** The first and the last page `pages` gives; undefined when it is not p. N or p. N-M. */
export function pageRange(pages: string): [number, number] | undefined {
  const m = PAGES.exec(pages);
  if (!m) return undefined;
  const first = Number(m[1]);
  return [first, m[2] === undefined ? first : Number(m[2])];
}

function readPractice(r: Reader, item: unknown, where: string): PlaybookPractice {
  const o = r.object(item, where, { required: ['id', 'name', 'pages', 'entry'], optional: ['outside'] });
  const id = r.string(o['id'], `${where}.id`);
  if (id !== '' && !ID.test(id)) r.fail(`${where}.id is not an identifier`);
  const pages = r.string(o['pages'], `${where}.pages`);
  if (pageRange(pages) === undefined) r.fail(`${where}.pages is not p. N or p. N-M`);
  if (typeof o['entry'] !== 'boolean') r.fail(`${where}.entry is not true or false`);
  if (o['outside'] !== undefined && o['outside'] !== true) r.fail(`${where}.outside is not true`);
  return {
    id,
    name: r.oneOf(o['name'], `${where}.name`, NAMES),
    pages,
    entry: o['entry'] === true,
    outside: o['outside'] === true,
  };
}

function readEdge(r: Reader, item: unknown, where: string): PlaybookEdge {
  const o = r.object(item, where, { required: ['from', 'to', 'kind'] });
  return {
    from: r.string(o['from'], `${where}.from`),
    to: r.string(o['to'], `${where}.to`),
    kind: r.oneOf(o['kind'], `${where}.kind`, EDGE_KINDS),
  };
}

/** Each practice of the closed list once, each under an id of its own. */
function checkPractices(r: Reader, practices: readonly PlaybookPractice[]): void {
  practices.forEach((p, i) => {
    if (practices.findIndex((q) => q.id === p.id) !== i)
      r.fail(`practices[${i}].id ${p.id} is taken by another practice`);
    if (practices.findIndex((q) => q.name === p.name) !== i) r.fail(`practices[${i}] draws ${p.name} twice`);
  });
  for (const name of NAMES)
    if (!practices.some((p) => p.name === name))
      r.fail(`the practice ${name} of the closed list has no card`);
}

/** Each edge once, between two practices of the graph. */
function checkEdges(r: Reader, { practices, edges }: Playbook): void {
  edges.forEach((e, i) => {
    for (const end of ['from', 'to'] as const) {
      const p = practices.find((q) => q.id === e[end]);
      if (!p) r.fail(`edges[${i}].${end} names ${e[end]}, which is no practice`);
      else if (p.outside) r.fail(`edges[${i}] joins ${p.name}, which the graph does not draw`);
    }
    if (e.from === e.to) r.fail(`edges[${i}] goes from ${e.from} to itself`);
    if (edges.findIndex((x) => x.from === e.from && x.to === e.to) !== i)
      r.fail(`edges[${i}] joins ${e.from} to ${e.to} twice`);
  });
  const cycle = findCycle(practices, edges);
  if (cycle) r.fail(`the edges make a cycle: ${cycle.join(' -> ')}`);
}

/** An entry point is a practice nothing is required before; the flag is checked against the edges, never trusted. */
function checkEntries(r: Reader, { practices, edges }: Playbook): void {
  if (!practices.some((p) => p.entry)) r.fail('no practice is an entry point');
  for (const p of practices) {
    const required = edges.find((e) => e.to === p.id && e.kind === 'requires');
    if (p.outside) {
      if (p.entry) r.fail(`${p.name} is drawn outside the graph and marked entry`);
    } else if (p.entry && required)
      r.fail(`${p.name} is marked entry, and ${required.from} is required before it`);
    else if (!p.entry && !required)
      r.fail(`${p.name} is not marked entry, and nothing is required before it`);
  }
}

/** playbook.json read against its schema; every refusal goes to `reasons`, prefixed with the file. */
export function readPlaybook(value: unknown, reasons: string[]): Playbook {
  const r = new Reader('playbook.json', reasons);
  const root = r.object(value, 'the playbook', {
    required: ['title', 'subtitle', 'desc', 'figure', 'outside', 'beyond', 'practices', 'edges'],
  });
  const f = r.object(root['figure'], 'figure', { required: ['number', 'page'] });
  const figure = {
    number: r.integer(f['number'], 'figure.number', 1),
    page: r.string(f['page'], 'figure.page'),
  };
  if (!/^p\. \d+$/.test(figure.page)) r.fail('figure.page is not p. N');
  const playbook: Playbook = {
    title: r.string(root['title'], 'title'),
    subtitle: r.string(root['subtitle'], 'subtitle'),
    desc: r.string(root['desc'], 'desc'),
    figure,
    outside: r.string(root['outside'], 'outside'),
    beyond: r.string(root['beyond'], 'beyond'),
    practices: r
      .list(root['practices'], 'practices')
      .map((item, i) => readPractice(r, item, `practices[${i}]`)),
    edges: r.list(root['edges'], 'edges').map((item, i) => readEdge(r, item, `edges[${i}]`)),
  };
  checkPractices(r, playbook.practices);
  checkEdges(r, playbook);
  checkEntries(r, playbook);
  return playbook;
}

function findCycle(
  practices: readonly PlaybookPractice[],
  edges: readonly PlaybookEdge[],
): string[] | undefined {
  const state = new Map<string, 'open' | 'done'>();
  const path: string[] = [];
  const visit = (id: string): string[] | undefined => {
    if (state.get(id) === 'done') return undefined;
    if (state.get(id) === 'open') return [...path.slice(path.indexOf(id)), id];
    state.set(id, 'open');
    path.push(id);
    for (const e of edges.filter((x) => x.from === id)) {
      const found = visit(e.to);
      if (found) return found;
    }
    path.pop();
    state.set(id, 'done');
    return undefined;
  };
  for (const p of practices) {
    const found = visit(p.id);
    if (found) return found;
  }
  return undefined;
}

/** The practices that stand together: how many required steps come before them; undefined outside the graph. */
export interface Rank {
  depth: number | undefined;
  practices: PlaybookPractice[];
}

/**
 * The practices in the order they are read: by depth, the longest chain of required edges that ends at each (an entry
 * point is at 0), then those outside the graph; the order of the file inside each rank. `playbook` holds no cycle:
 * readPlaybook refuses one.
 */
export function ranksOf({ practices, edges }: Playbook): Rank[] {
  const depth = (id: string): number =>
    Math.max(0, ...edges.filter((e) => e.to === id && e.kind === 'requires').map((e) => depth(e.from) + 1));
  const ranks: Rank[] = [];
  for (const p of practices) {
    const at = p.outside ? undefined : depth(p.id);
    const rank = ranks.find((x) => x.depth === at);
    if (rank) rank.practices.push(p);
    else ranks.push({ depth: at, practices: [p] });
  }
  return ranks.sort((a, b) => (a.depth ?? Infinity) - (b.depth ?? Infinity));
}

/** The number of the card of each practice, by its id, in the order they are read. */
export const cardNumbers = (playbook: Playbook): ReadonlyMap<string, number> =>
  new Map(
    ranksOf(playbook)
      .flatMap((r) => r.practices)
      .map((p, i) => [p.id, i + 1]),
  );

/** playbook.json under `root`, parsed, or its text when it is not JSON (refused by the schema). */
export function loadPlaybook(root: string): unknown {
  const raw = readFileSync(join(root, PLAYBOOK_FILE), 'utf8');
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}
