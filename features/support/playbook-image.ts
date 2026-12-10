import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findCredential } from '@architect-os/sandbox';
import {
  ARCHITECTURE_DIR,
  ArchitectureRefused,
  ID,
  PRACTICES,
  Reader,
  credentialShapes,
  loadSources,
  readModel,
  type Brick,
  type Sources,
} from './architecture-files.js';
import {
  COLOUR,
  LOOK,
  SIZE,
  badge,
  badgeWidth,
  escapeXml,
  rect,
  svgHead,
  text,
  textWidth,
  type Look,
} from './svg-kit.js';

// docs/diagrams/playbook.svg: the view of architect-os in the structure of the standard it aligns to (journal §226).
// The nodes are the practices of Anthropic's AI-native SDLC playbook, the arrows the dependencies its figure 3 (p. 9)
// draws between them, both read from docs/diagrams/architecture/playbook.json, which holds no status. The coverage of
// each practice is computed from the brick files that cite it: covered when none of them is a gap, partial when one is,
// not applicable when every one is n/a; a practice no brick cites is refused rather than drawn in a colour. Each
// practice is one block of the image, opened by a comment no brick changes, and nothing outside the blocks reads a
// status, so a pull request that changes a brick changes the block of its practice alone.
//
// The columns are the depth of a practice over the required edges, entry points (nothing required before them) at the
// left; the row of a practice in its column is written in the file. Every arrow runs on straight segments: across a
// gutter between two columns, or along a row that no block of the columns it crosses holds, so no arrow crosses a
// block by construction; the drawing is checked anyway, and an arrow that crosses a block or runs on another one is
// refused by name, as is a text past its room.

export const PLAYBOOK_FILE = join(ARCHITECTURE_DIR, 'playbook.json');
export const PLAYBOOK_IMAGE = join('docs', 'diagrams', 'playbook.svg');

const WIDTH = 1400;
const LEFT = 24;
const RIGHT = 1376;
const NODE_W = 254;
const GUTTER = 112;
const NODE_H = 124;
const ROW_GAP = 22;
const PAD = 12;
const BAR = 6;
const ROOM = NODE_W - BAR - 10 - PAD;
const GRID_TOP = 196;
const LANE = 12;

export type EdgeKind = 'requires' | 'helps';
export const EDGE_KINDS: readonly EdgeKind[] = ['requires', 'helps'];
export type Coverage = 'covered' | 'partial' | 'not applicable';

export interface PlaybookPractice {
  id: string;
  name: string;
  pages: string;
  entry: boolean;
  /** Its row in its column; undefined for a practice the dependency graph does not draw. */
  row: number | undefined;
}

export interface PlaybookEdge {
  from: string;
  to: string;
  kind: EdgeKind;
}

export interface Playbook {
  title: string;
  subtitle: string;
  desc: string;
  figure: { number: number; title: string; page: string };
  outside: string;
  beyond: string;
  practices: PlaybookPractice[];
  edges: PlaybookEdge[];
}

/** What the bricks that cite one practice give it: every word of its block that is not its name or pages. */
export interface PracticeCoverage {
  coverage: Coverage;
  ready: number;
  /** The bricks that count: every brick of the practice but the n/a ones. */
  counted: number;
  next: number;
  na: number;
  gaps: string[];
}

const PAGES = /^p\. (\d+)(?:-(\d+))?$/;

/** The coverage of a practice from its bricks; undefined when no brick cites it. */
export function coverageOf(bricks: readonly Pick<Brick, 'status' | 'gap'>[]): PracticeCoverage | undefined {
  if (bricks.length === 0) return undefined;
  const count = (status: Brick['status']) => bricks.filter((b) => b.status === status).length;
  const gaps: string[] = [];
  for (const b of bricks) if (b.status === 'gap') for (const g of b.gap) if (!gaps.includes(g)) gaps.push(g);
  gaps.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const na = count('n/a');
  const coverage: Coverage =
    count('gap') > 0 ? 'partial' : na === bricks.length ? 'not applicable' : 'covered';
  return { coverage, ready: count('ready'), counted: bricks.length - na, next: count('next'), na, gaps };
}

const COVERAGE_LOOK: Record<Coverage, Look> = {
  covered: LOOK.ready,
  partial: LOOK.gap,
  'not applicable': LOOK['n/a'],
};

/** The words of a block under its pill: how many of its bricks are ready, then the next and n/a ones. */
export function readyWords(c: PracticeCoverage): string {
  return c.counted === 0 ? '' : `${c.ready} of ${c.counted} ready`;
}

export function otherWords(c: PracticeCoverage): string {
  return [c.next > 0 ? `${c.next} next` : '', c.na > 0 ? `${c.na} n/a` : '']
    .filter((w) => w !== '')
    .join(' · ');
}

function pageRange(pages: string): [number, number] | undefined {
  const m = PAGES.exec(pages);
  if (!m) return undefined;
  const first = Number(m[1]);
  return [first, m[2] === undefined ? first : Number(m[2])];
}

/** playbook.json read against its schema; every refusal goes to `reasons`, prefixed with the file. */
export function readPlaybook(value: unknown, reasons: string[]): Playbook {
  const r = new Reader('playbook.json', reasons);
  const root = r.object(value, 'the playbook', {
    required: ['title', 'subtitle', 'desc', 'figure', 'outside', 'beyond', 'practices', 'edges'],
  });
  const f = r.object(root['figure'], 'figure', { required: ['number', 'title', 'page'] });
  const figure = {
    number: r.integer(f['number'], 'figure.number', 1),
    title: r.string(f['title'], 'figure.title'),
    page: r.string(f['page'], 'figure.page'),
  };
  if (!/^p\. \d+$/.test(figure.page)) r.fail('figure.page is not p. N');
  const names = PRACTICES.filter((p) => p !== 'none');
  const practices = r.list(root['practices'], 'practices').map((item, i): PlaybookPractice => {
    const where = `practices[${i}]`;
    const o = r.object(item, where, { required: ['id', 'name', 'pages', 'entry'], optional: ['row'] });
    const id = r.string(o['id'], `${where}.id`);
    if (id !== '' && !ID.test(id)) r.fail(`${where}.id is not an identifier`);
    const pages = r.string(o['pages'], `${where}.pages`);
    if (pageRange(pages) === undefined) r.fail(`${where}.pages is not p. N or p. N-M`);
    if (typeof o['entry'] !== 'boolean') r.fail(`${where}.entry is not true or false`);
    return {
      id,
      name: r.oneOf(o['name'], `${where}.name`, names),
      pages,
      entry: o['entry'] === true,
      row: o['row'] === undefined ? undefined : r.integer(o['row'], `${where}.row`, 0),
    };
  });
  const edges = r.list(root['edges'], 'edges').map((item, i): PlaybookEdge => {
    const where = `edges[${i}]`;
    const o = r.object(item, where, { required: ['from', 'to', 'kind'] });
    return {
      from: r.string(o['from'], `${where}.from`),
      to: r.string(o['to'], `${where}.to`),
      kind: r.oneOf(o['kind'], `${where}.kind`, EDGE_KINDS),
    };
  });
  const playbook: Playbook = {
    title: r.string(root['title'], 'title'),
    subtitle: r.string(root['subtitle'], 'subtitle'),
    desc: r.string(root['desc'], 'desc'),
    figure,
    outside: r.string(root['outside'], 'outside'),
    beyond: r.string(root['beyond'], 'beyond'),
    practices,
    edges,
  };
  // The structure: each practice once, every practice of the closed list, each edge between two drawn practices.
  const byId = new Map<string, PlaybookPractice>();
  practices.forEach((p, i) => {
    if (byId.has(p.id)) r.fail(`practices[${i}].id ${p.id} is taken by another practice`);
    else byId.set(p.id, p);
    if (practices.findIndex((q) => q.name === p.name) !== i) r.fail(`practices[${i}] draws ${p.name} twice`);
  });
  for (const name of names)
    if (!practices.some((p) => p.name === name)) r.fail(`the practice ${name} of the closed list is no node`);
  const seen = new Set<string>();
  edges.forEach((e, i) => {
    for (const end of ['from', 'to'] as const) {
      const p = byId.get(e[end]);
      if (!p) r.fail(`edges[${i}].${end} names ${e[end]}, which is no practice`);
      else if (p.row === undefined) r.fail(`edges[${i}] joins ${p.name}, which the graph does not draw`);
    }
    if (e.from === e.to) r.fail(`edges[${i}] goes from ${e.from} to itself`);
    const key = `${e.from}>${e.to}`;
    if (seen.has(key)) r.fail(`edges[${i}] joins ${e.from} to ${e.to} twice`);
    seen.add(key);
  });
  const cycle = findCycle(practices, edges);
  if (cycle) r.fail(`the edges make a cycle: ${cycle.join(' -> ')}`);
  // An entry point is a practice nothing is required before; the flag is checked against the edges, never trusted.
  for (const p of practices) {
    const required = edges.find((e) => e.to === p.id && e.kind === 'requires');
    if (p.row === undefined) {
      if (p.entry) r.fail(`${p.name} is drawn outside the graph and marked entry`);
    } else if (p.entry && required)
      r.fail(`${p.name} is marked entry, and ${required.from} is required before it`);
    else if (!p.entry && !required)
      r.fail(`${p.name} is not marked entry, and nothing is required before it`);
  }
  return playbook;
}

function findCycle(practices: PlaybookPractice[], edges: PlaybookEdge[]): string[] | undefined {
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

/** The depth of each drawn practice: the longest chain of required edges that ends at it (entry points are 0). */
export function depths(playbook: Playbook): Map<string, number> {
  const out = new Map<string, number>();
  const of = (id: string, trail: Set<string>): number => {
    const known = out.get(id);
    if (known !== undefined) return known;
    if (trail.has(id)) return 0;
    trail.add(id);
    const before = playbook.edges.filter((e) => e.to === id && e.kind === 'requires');
    const depth = before.length === 0 ? 0 : Math.max(...before.map((e) => of(e.from, trail) + 1));
    trail.delete(id);
    out.set(id, depth);
    return depth;
  };
  for (const p of playbook.practices) if (p.row !== undefined) of(p.id, new Set());
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The routes of the arrows.

interface Box {
  id: string;
  x: number;
  y: number;
  column: number;
  row: number;
}

interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const colX = (c: number) => LEFT + c * (NODE_W + GUTTER);
const rowY = (r: number) => GRID_TOP + r * (NODE_H + ROW_GAP);
/** The left edge of the gutter after column `c`. */
const gutterX = (c: number) => colX(c) + NODE_W;

class Lanes {
  readonly horizontals: (Segment & { edge: number })[] = [];
  readonly verticals: (Segment & { edge: number })[] = [];

  /** Whether a horizontal of another edge runs at `y` over part of `xa`..`xb`. */
  private flatTaken(y: number, xa: number, xb: number, edge: number, near: number): boolean {
    const [lo, hi] = [Math.min(xa, xb), Math.max(xa, xb)];
    return this.horizontals.some(
      (h) =>
        h.edge !== edge &&
        Math.abs(h.y1 - y) < near &&
        Math.min(h.x1, h.x2) - 4 < hi &&
        lo < Math.max(h.x1, h.x2) + 4,
    );
  }

  /** A horizontal of `edge` at `y`, from `xa` to `xb`. */
  flat(y: number, xa: number, xb: number, edge: number): void {
    this.horizontals.push({ x1: xa, y1: y, x2: xb, y2: y, edge });
  }

  /**
   * A free x for a vertical in the gutter after column `g`, from `y1` to `y2`, with the short horizontals that join it
   * to a port at `x1` (at `y1`) and at `x2` (at `y2`), when its ends are ports.
   */
  vertical(g: number, y1: number, y2: number, edge: number, x1?: number, x2?: number): number | undefined {
    const centre = gutterX(g) + GUTTER / 2;
    const [lo, hi] = [Math.min(y1, y2), Math.max(y1, y2)];
    for (const k of [0, -1, 1, -2, 2, -3, 3, -4, 4]) {
      const x = centre + k * LANE;
      const taken =
        this.verticals.some(
          (v) =>
            v.edge !== edge &&
            Math.abs(v.x1 - x) < LANE / 2 &&
            Math.min(v.y1, v.y2) - 4 < hi &&
            lo < Math.max(v.y1, v.y2) + 4,
        ) ||
        (x1 !== undefined && this.flatTaken(y1, x1, x, edge, 3)) ||
        (x2 !== undefined && this.flatTaken(y2, x, x2, edge, 3));
      if (!taken) {
        this.verticals.push({ x1: x, y1, x2: x, y2, edge });
        if (x1 !== undefined) this.flat(y1, x1, x, edge);
        if (x2 !== undefined) this.flat(y2, x, x2, edge);
        return x;
      }
    }
    return undefined;
  }

  /** A free y for a horizontal in the band of `row`, from `x1` to `x2`. */
  horizontal(row: number, x1: number, x2: number, edge: number): number | undefined {
    const centre = rowY(row) + NODE_H / 2;
    for (const k of [0, -1, 1, -2, 2, -3, 3]) {
      const y = centre + k * 2 * LANE;
      if (!this.flatTaken(y, x1, x2, edge, LANE)) {
        this.flat(y, x1, x2, edge);
        return y;
      }
    }
    return undefined;
  }
}

interface Plan {
  edge: PlaybookEdge;
  index: number;
  from: Box;
  to: Box;
  /** The side each end leaves or enters by. */
  out: 'left' | 'right';
  in: 'left' | 'right';
  /** The row the arrow runs along across the columns between its ends, when there are any. */
  lane: number | undefined;
}

/** The points of each arrow, by its index in the file; the reasons an arrow has no route go to `reasons`. */
function routes(playbook: Playbook, boxes: Map<string, Box>, reasons: string[]): Map<number, number[][]> {
  const drawn = [...boxes.values()];
  const rows = Math.max(...drawn.map((b) => b.row)) + 1;
  const plans: Plan[] = playbook.edges.map((edge, index) => {
    const from = boxes.get(edge.from)!;
    const to = boxes.get(edge.to)!;
    const forward = to.column > from.column;
    const between = forward
      ? range(from.column + 1, to.column)
      : to.column < from.column
        ? range(to.column + 1, from.column)
        : [];
    let lane: number | undefined;
    if (between.length > 0) {
      const free = range(0, rows).filter(
        (r) => !drawn.some((b) => between.includes(b.column) && b.row === r),
      );
      free.sort((a, b) => cost(a) - cost(b) || a - b);
      lane = free[0];
      if (lane === undefined)
        reasons.push(
          `playbook.json: the edge ${edge.from} -> ${edge.to} finds no row free across its columns`,
        );
    }
    return {
      edge,
      index,
      from,
      to,
      out: forward ? 'right' : to.column === from.column ? 'right' : 'left',
      in: forward ? 'left' : 'right',
      lane,
    };
    function cost(r: number): number {
      return Math.abs(r - from.row) + Math.abs(r - to.row);
    }
  });
  // The ports: on each side of a block, one place per arrow, in the order of the height of the other end.
  const ports = new Map<string, number>();
  const sides = new Map<string, { plan: Plan; end: 'out' | 'in'; toward: number }[]>();
  for (const plan of plans) {
    const toward = (box: Box) => rowY(plan.lane ?? box.row) + NODE_H / 2;
    for (const [end, box, other] of [
      ['out', plan.from, plan.to],
      ['in', plan.to, plan.from],
    ] as const) {
      const key = `${box.id}:${plan[end]}`;
      sides.set(key, [
        ...(sides.get(key) ?? []),
        { plan, end, toward: toward(other) + (end === 'in' ? 0.5 : 0) },
      ]);
    }
  }
  for (const [key, list] of sides) {
    list.sort((a, b) => a.toward - b.toward || a.plan.index - b.plan.index);
    const box = [...boxes.values()].find((b) => key.startsWith(`${b.id}:`))!;
    list.forEach((item, i) =>
      ports.set(`${item.plan.index}:${item.end}`, Math.round(box.y + ((i + 1) * NODE_H) / (list.length + 1))),
    );
  }
  const lanes = new Lanes();
  const out = new Map<number, number[][]>();
  const edgeX = (box: Box, side: 'left' | 'right') => (side === 'left' ? box.x : box.x + NODE_W);
  const portsOf = (plan: Plan) => ({
    ys: ports.get(`${plan.index}:out`)!,
    yt: ports.get(`${plan.index}:in`)!,
    xs: edgeX(plan.from, plan.out),
    xt: edgeX(plan.to, plan.in),
  });
  /** The gutters an arrow turns in: by its source, and by its target. */
  const gutters = (plan: Plan): [number, number] => {
    if (plan.to.column > plan.from.column) return [plan.from.column, plan.to.column - 1];
    if (plan.to.column === plan.from.column) return [plan.from.column, plan.from.column];
    return [plan.from.column - 1, plan.to.column];
  };
  // First what is fixed: an arrow straight from port to port, and a row an arrow runs along at the port of one end.
  const along = new Map<number, number>();
  const atPort = (plan: Plan) => plan.lane === plan.from.row || plan.lane === plan.to.row;
  for (const plan of plans) {
    const { ys, yt, xs, xt } = portsOf(plan);
    const [g1, g2] = gutters(plan);
    if (plan.lane === undefined) {
      if (ys === yt) lanes.flat(ys, xs, xt, plan.index);
    } else if (atPort(plan)) {
      const y = plan.lane === plan.from.row ? ys : yt;
      const far = plan.lane === plan.from.row ? gutterX(g2) + GUTTER : gutterX(g1);
      lanes.flat(y, plan.lane === plan.from.row ? xs : xt, far, plan.index);
      along.set(plan.index, y);
    }
  }
  // Then a lane of its own in a row, for an arrow that runs along a row neither of its ends is in.
  for (const plan of plans) {
    if (plan.lane === undefined || atPort(plan)) continue;
    const [g1, g2] = gutters(plan);
    const y = lanes.horizontal(plan.lane, gutterX(g1) + GUTTER / 2, gutterX(g2) + GUTTER / 2, plan.index);
    if (y === undefined)
      reasons.push(
        `playbook.json: the edge ${plan.edge.from} -> ${plan.edge.to} finds no free lane in row ${plan.lane}`,
      );
    else along.set(plan.index, y);
  }
  // Last the verticals, each in a gutter, with the short horizontals that join it to its ports.
  for (const plan of plans) {
    const { ys, yt, xs, xt } = portsOf(plan);
    const [g1, g2] = gutters(plan);
    const turn = (g: number, y1: number, y2: number, x1?: number, x2?: number): number => {
      const x = lanes.vertical(g, y1, y2, plan.index, x1, x2);
      if (x === undefined)
        reasons.push(
          `playbook.json: the edge ${plan.edge.from} -> ${plan.edge.to} finds no free lane in its gutter`,
        );
      return x ?? 0;
    };
    const points: number[][] = [[xs, ys]];
    if (plan.lane === undefined) {
      if (ys !== yt) {
        const x = turn(g1, ys, yt, xs, xt);
        points.push([x, ys], [x, yt]);
      }
    } else {
      const y = along.get(plan.index) ?? ys;
      if (ys !== y) {
        const x = turn(g1, ys, y, xs);
        points.push([x, ys], [x, y]);
      }
      if (y !== yt) {
        const x = turn(g2, y, yt, undefined, xt);
        points.push([x, y], [x, yt]);
      }
    }
    points.push([xt, yt]);
    out.set(plan.index, points);
  }
  return out;
}

function range(from: number, to: number): number[] {
  const out: number[] = [];
  for (let i = from; i < to; i += 1) out.push(i);
  return out;
}

/** The reasons the drawn arrows are refused: one that crosses a block, two that run on each other. */
export function routeDefects(
  paths: { name: string; points: number[][] }[],
  boxes: { name: string; x: number; y: number; w: number; h: number }[],
): string[] {
  const reasons: string[] = [];
  const segments = paths.flatMap((p) =>
    p.points.slice(1).map((q, i) => ({ name: p.name, a: p.points[i]!, b: q })),
  );
  for (const s of segments)
    for (const box of boxes) {
      const [lx, hx] = [Math.min(s.a[0]!, s.b[0]!), Math.max(s.a[0]!, s.b[0]!)];
      const [ly, hy] = [Math.min(s.a[1]!, s.b[1]!), Math.max(s.a[1]!, s.b[1]!)];
      if (lx < box.x + box.w - 1 && hx > box.x + 1 && ly < box.y + box.h - 1 && hy > box.y + 1)
        reasons.push(`PLAYBOOK_EDGE_CROSSES_NODE: the edge ${s.name} crosses the block of ${box.name}`);
    }
  for (let i = 0; i < segments.length; i += 1)
    for (let j = i + 1; j < segments.length; j += 1) {
      const [s, t] = [segments[i]!, segments[j]!];
      if (s.name === t.name) continue;
      const flat = (u: typeof s) => u.a[1] === u.b[1];
      const upright = (u: typeof s) => u.a[0] === u.b[0];
      const overlap = (k: 0 | 1) =>
        Math.min(Math.max(s.a[k]!, s.b[k]!), Math.max(t.a[k]!, t.b[k]!)) -
          Math.max(Math.min(s.a[k]!, s.b[k]!), Math.min(t.a[k]!, t.b[k]!)) >
        2;
      if (
        (flat(s) && flat(t) && Math.abs(s.a[1]! - t.a[1]!) < 3 && overlap(0)) ||
        (upright(s) && upright(t) && Math.abs(s.a[0]! - t.a[0]!) < 3 && overlap(1))
      )
        reasons.push(`PLAYBOOK_EDGES_OVERLAP: the edges ${s.name} and ${t.name} run on each other`);
    }
  return [...new Set(reasons)];
}

// ---------------------------------------------------------------------------------------------------------------------
// The image.

/** The block of one practice: its frame, name and pages, and the words its bricks give it. */
function practiceBlock(
  p: PlaybookPractice,
  c: PracticeCoverage,
  x: number,
  y: number,
  reasons: string[],
): string[] {
  const look = COVERAGE_LOOK[c.coverage];
  const label = `${p.name}, ${p.pages}: ${c.coverage}${readyWords(c) ? `, ${readyWords(c)}` : ''}${c.gaps.length ? `, gap ${c.gaps.join(' ')}` : ''}`;
  const fit = (content: string, size: number, bold: boolean, room: number, what: string) => {
    const width = textWidth(content, size, bold);
    if (width > room)
      reasons.push(
        `playbook.json: ${what} of ${p.name} does not fit its block (${Math.ceil(width)} units, ${room} at most)`,
      );
  };
  const tx = x + BAR + 10;
  const lines = [
    `<!-- practice ${p.id} -->`,
    `<g id="practice-${p.id}" role="group" aria-label="${escapeXml(label)}" data-coverage="${c.coverage}">`,
    `<title>${escapeXml(label)}</title>`,
    rect(x, y, NODE_W, NODE_H, {
      rx: '8',
      fill: look.wash,
      stroke: look.stroke,
      'stroke-width': '2',
      'stroke-dasharray': look.dash,
    }),
  ];
  if (p.entry)
    lines.push(rect(x + 1, y + 1, BAR, NODE_H - 2, { rx: '3', fill: COLOUR.clay, stroke: 'none' }));
  fit(p.name, SIZE['brick-name'], true, ROOM, 'the name');
  lines.push(text(tx, y + 28, 'brick-name', p.name, { weight: true }));
  lines.push(text(tx, y + 50, 'legend', p.pages, { fill: COLOUR.muted }));
  const others = otherWords(c);
  fit(`${p.pages}   ${others}`, SIZE.legend, false, ROOM, 'the pages and the count of next and n/a bricks');
  if (others !== '')
    lines.push(text(x + NODE_W - PAD, y + 50, 'legend', others, { fill: COLOUR.muted, anchor: 'end' }));
  const pill = badge(tx, y + 44, c.coverage, look.stroke, COLOUR.white);
  lines.push(...pill.lines);
  const ready = readyWords(c);
  fit(ready, SIZE['brick-text'], false, ROOM - pill.width - 10, 'the count of ready bricks');
  if (ready !== '') lines.push(text(tx + pill.width + 10, y + 75, 'brick-text', ready));
  if (c.gaps.length > 0) {
    const gap = `gap ${c.gaps.join(' ')}`;
    if (badgeWidth(gap) > ROOM)
      reasons.push(
        `playbook.json: the gaps of ${p.name} do not fit their pill (${badgeWidth(gap)} units, ${ROOM} at most)`,
      );
    lines.push(...badge(tx, y + 76, gap, LOOK.gap.stroke, LOOK.gap.wash).lines);
  }
  lines.push('</g>');
  return lines;
}

/** The view, from the playbook and the bricks of the model; the reasons it is refused go to `reasons`. */
export function playbookImage(playbook: Playbook, bricks: readonly Brick[], reasons: string[]): string {
  const fit = (content: string, role: keyof typeof SIZE, room: number, bold: boolean, what: string) => {
    const width = textWidth(content, SIZE[role], bold);
    if (width > room)
      reasons.push(
        `playbook.json: ${what} does not fit its room (${Math.ceil(width)} units, ${room} at most)`,
      );
  };
  // Coverage, from the bricks alone.
  const coverage = new Map<string, PracticeCoverage>();
  for (const p of playbook.practices) {
    const own = bricks.filter((b) => b.practice.name === p.name);
    const c = coverageOf(own);
    if (!c) {
      reasons.push(
        `PLAYBOOK_PRACTICE_WITHOUT_BRICK: no brick cites ${p.name}, which cannot be drawn covered nor partial`,
      );
      continue;
    }
    coverage.set(p.id, c);
    const [first, last] = pageRange(p.pages) ?? [0, 0];
    for (const b of own) {
      const [bf, bl] = pageRange(b.practice.pages) ?? [0, 0];
      if (bf < first || bl > last)
        reasons.push(
          `bricks/${b.id}.json cites ${p.name} at ${b.practice.pages}, outside its pages in playbook.json, ${p.pages}`,
        );
    }
  }
  for (const b of bricks)
    if (b.practice.name !== 'none' && !playbook.practices.some((p) => p.name === b.practice.name))
      reasons.push(`bricks/${b.id}.json cites ${b.practice.name}, which playbook.json does not draw`);

  // The places: a column per depth, the row the file gives.
  const depth = depths(playbook);
  const boxes = new Map<string, Box>();
  const taken = new Map<string, string>();
  for (const p of playbook.practices) {
    if (p.row === undefined) continue;
    const column = depth.get(p.id) ?? 0;
    const key = `${column}#${p.row}`;
    const other = taken.get(key);
    if (other)
      reasons.push(`playbook.json: ${p.name} takes row ${p.row} of column ${column}, which ${other} holds`);
    taken.set(key, p.name);
    boxes.set(p.id, { id: p.id, x: colX(column), y: rowY(p.row), column, row: p.row });
  }
  const columns = Math.max(0, ...[...boxes.values()].map((b) => b.column)) + 1;
  if (colX(columns - 1) + NODE_W > RIGHT)
    reasons.push(
      `playbook.json: the graph is ${columns} practices deep, and ${Math.floor((RIGHT - LEFT + GUTTER) / (NODE_W + GUTTER))} columns fit`,
    );
  if (reasons.length > 0) return '';
  const rows = Math.max(...[...boxes.values()].map((b) => b.row)) + 1;
  const name = (id: string) => playbook.practices.find((p) => p.id === id)!.name;

  const lines: string[] = [];
  // Head: title, subtitle, legend. Nothing here reads a brick.
  fit(playbook.title, 'diagram-title', RIGHT - LEFT, true, 'the title');
  lines.push(text(LEFT, 40, 'diagram-title', playbook.title, { weight: true }));
  fit(playbook.subtitle, 'legend', RIGHT - LEFT, false, 'the subtitle');
  lines.push(text(LEFT, 66, 'legend', playbook.subtitle, { fill: COLOUR.muted }));
  let x = LEFT;
  const legend: string[] = ['<g id="legend" role="group" aria-label="Legend">'];
  const say = (at: number, words: string) => {
    legend.push(text(at, 105, 'legend', words, { fill: COLOUR.muted }));
    return at + Math.ceil(textWidth(words, SIZE.legend)) + 18;
  };
  for (const [c, words] of [
    ['covered', 'no brick is a gap'],
    ['partial', 'a brick is a gap'],
    ['not applicable', 'every brick is n/a'],
  ] as const) {
    const drawn = badge(x, 74, c, COVERAGE_LOOK[c].stroke, COVERAGE_LOOK[c].wash);
    legend.push(...drawn.lines);
    x = say(x + drawn.width + 6, words);
  }
  legend.push(rect(x, 92, BAR, 18, { rx: '3', fill: COLOUR.clay, stroke: 'none' }));
  x = say(x + BAR + 6, 'entry point');
  legend.push(
    `<path d="M${x} 99 H${x + 34}" fill="none" stroke="${COLOUR.ink}" stroke-width="1.5" marker-end="url(#a)"/>`,
  );
  x = say(x + 40, 'required before');
  legend.push(
    `<path d="M${x} 99 H${x + 34}" fill="none" stroke="${COLOUR.muted}" stroke-width="1.5" stroke-dasharray="4 4" marker-end="url(#a)"/>`,
  );
  x = say(x + 40, 'helps, not required');
  if (x - 18 > RIGHT)
    reasons.push(`playbook.json: the legend does not fit its line (${x - 18} units, ${RIGHT} at most)`);
  legend.push('</g>');
  lines.push(...legend);

  // The columns, by depth, under a heading each.
  const heading = `Figure ${playbook.figure.number} of the playbook, ${playbook.figure.page}: ${playbook.figure.title}`;
  fit(heading, 'section-title', RIGHT - LEFT, true, 'the heading of the figure');
  lines.push(text(LEFT, 146, 'section-title', heading, { weight: true }));
  for (let c = 0; c < columns; c += 1) {
    const words =
      c === 0 ? 'Entry points: nothing required' : `After ${c} required practice${c > 1 ? 's' : ''}`;
    fit(words, 'legend', NODE_W, false, `the heading of column ${c}`);
    lines.push(text(colX(c), 180, 'legend', words, { fill: COLOUR.muted }));
  }

  // The arrows, then the blocks over them.
  const points = routes(playbook, boxes, reasons);
  const drawnPaths: { name: string; points: number[][] }[] = [];
  playbook.edges.forEach((e, i) => {
    const pts = points.get(i)!;
    const label = `${name(e.from)}, then ${name(e.to)}: ${e.kind === 'requires' ? 'required before' : 'helps, not required'}`;
    drawnPaths.push({ name: `${e.from} -> ${e.to}`, points: pts });
    lines.push(`<!-- edge ${e.from} ${e.to} -->`);
    lines.push(
      `<g id="edge-${e.from}-${e.to}" role="group" aria-label="${escapeXml(label)}" data-from="${e.from}" data-to="${e.to}">`,
    );
    const d = pts.map((p, j) => `${j === 0 ? 'M' : 'L'}${p[0]} ${p[1]}`).join(' ');
    lines.push(
      e.kind === 'requires'
        ? `<path d="${d}" fill="none" stroke="${COLOUR.ink}" stroke-width="1.5" marker-end="url(#a)"/>`
        : `<path d="${d}" fill="none" stroke="${COLOUR.muted}" stroke-width="1.5" stroke-dasharray="4 4" marker-end="url(#a)"/>`,
    );
    lines.push('</g>');
  });
  reasons.push(
    ...routeDefects(
      drawnPaths,
      [...boxes.values()].map((b) => ({ name: name(b.id), x: b.x, y: b.y, w: NODE_W, h: NODE_H })),
    ),
  );
  for (const p of playbook.practices) {
    const box = boxes.get(p.id);
    if (box) lines.push(...practiceBlock(p, coverage.get(p.id)!, box.x, box.y, reasons));
  }

  // The practices the graph does not draw, in a band of their own.
  const outside = playbook.practices.filter((p) => p.row === undefined);
  let bottom = rowY(rows) - ROW_GAP;
  if (outside.length > 0) {
    const top = bottom + 26;
    const h = NODE_H + 60;
    lines.push(`<g id="outside" role="group" aria-label="${escapeXml(playbook.outside)}">`);
    lines.push(rect(LEFT, top, RIGHT - LEFT, h, { rx: '10', fill: COLOUR.wash, stroke: COLOUR.line }));
    fit(playbook.outside, 'section-title', RIGHT - LEFT - 2 * PAD, true, 'outside');
    lines.push(text(LEFT + PAD, top + 34, 'section-title', playbook.outside, { weight: true }));
    lines.push('</g>');
    if (outside.length > columns)
      reasons.push(`playbook.json: ${outside.length} practices outside the graph, ${columns} fit its band`);
    outside.forEach((p, i) =>
      lines.push(...practiceBlock(p, coverage.get(p.id)!, colX(i), top + 46, reasons)),
    );
    bottom = top + h;
  }
  const none = bricks.filter((b) => b.practice.name === 'none').length;
  const footnote = `Beyond the playbook: ${none} ${playbook.beyond}.`;
  fit(footnote, 'legend', RIGHT - LEFT, false, 'the footnote');
  lines.push(text(LEFT, bottom + 34, 'legend', footnote, { fill: COLOUR.muted }));
  const total = bottom + 54;
  return [...svgHead(WIDTH, total, playbook.title, playbook.desc), ...lines, '</svg>', ''].join('\n');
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

/** playbook.json under `root`, parsed, or its text when it is not JSON (refused by the schema). */
export function loadPlaybook(root: string): unknown {
  const raw = readFileSync(join(root, PLAYBOOK_FILE), 'utf8');
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

/**
 * What `npm run diagram:architecture` does for this view, under `root`: writes docs/diagrams/playbook.svg whole, only if
 * it differs, and returns the paths it wrote. It starts no process and writes no other file.
 */
export function writePlaybookImage(root: string): string[] {
  const next = playbookView(loadSources(root), loadPlaybook(root));
  const file = join(root, PLAYBOOK_IMAGE);
  let current: string | undefined;
  try {
    current = readFileSync(file, 'utf8');
  } catch {
    current = undefined;
  }
  if (next === current) return [];
  writeFileSync(file, next);
  return [PLAYBOOK_IMAGE];
}

/**
 * The reading of a drawn view against the bricks: each practice has its block, and the coverage and gaps its block says
 * are those its bricks give. A practice with a gap drawn covered is refused here whatever else holds.
 */
export function playbookHonesty(svg: string, playbook: Playbook, bricks: readonly Brick[]): string[] {
  const reasons: string[] = [];
  for (const p of playbook.practices) {
    const c = coverageOf(bricks.filter((b) => b.practice.name === p.name));
    const open = svg.indexOf(`<g id="practice-${p.id}" `);
    if (open === -1 || !c) {
      reasons.push(`${PLAYBOOK_IMAGE}: ${p.name} has no block`);
      continue;
    }
    const block = svg.slice(open, svg.indexOf('</g>', open));
    const drawn = /data-coverage="([^"]*)"/.exec(block)?.[1];
    if (drawn !== c.coverage)
      reasons.push(`${PLAYBOOK_IMAGE}: ${p.name} is drawn ${drawn}, and its bricks make it ${c.coverage}`);
    const frame = /<rect [^>]*stroke="(#[0-9a-f]{6})"/.exec(block)?.[1];
    if (frame !== COVERAGE_LOOK[c.coverage].stroke)
      reasons.push(`${PLAYBOOK_IMAGE}: ${p.name} is framed ${frame}, and its bricks make it ${c.coverage}`);
    const pill = [...block.matchAll(/data-type-role="badge"[^>]*>([^<]*)</g)].map((m) => m[1]!);
    if (pill[0] !== c.coverage)
      reasons.push(`${PLAYBOOK_IMAGE}: ${p.name} says ${pill[0]}, and its bricks make it ${c.coverage}`);
    const gaps = pill.find((t) => t.startsWith('gap ')) ?? '';
    const wanted = c.gaps.length > 0 ? `gap ${c.gaps.join(' ')}` : '';
    if (gaps !== wanted)
      reasons.push(`${PLAYBOOK_IMAGE}: ${p.name} names "${gaps}", and its bricks hold "${wanted}"`);
  }
  return reasons;
}
