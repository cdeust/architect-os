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
  PAPER,
  PAPER_LOOK,
  measure,
  paperHead,
  paperLegend,
  round,
  say,
  sheet,
  square,
  wrapRole,
  type PaperRole,
} from './paper-kit.js';
import { badgeLabel, escapeXml, type Status } from './svg-kit.js';

// docs/diagrams/playbook.svg: the view of architect-os in the structure of the standard it aligns to (journal §226),
// drawn in the paper look of its maquette (journal §264). The nodes are the practices of Anthropic's AI-native SDLC
// playbook, the arrows the dependencies its figure 3 (p. 9) draws between them, both read from
// docs/diagrams/architecture/playbook.json, which holds no status. The coverage of each practice is computed from the
// brick files that cite it: covered when none of them is a gap, partial when one is, not applicable when every one is
// n/a; a practice no brick cites is refused rather than drawn in a colour. Each practice is one block of the image (a
// sheet in the wash of its coverage, a square per brick, the count of its ready bricks and its gap ids), opened by a
// comment no brick changes, and nothing outside the blocks reads a status, so a pull request that changes a brick
// changes the block of its practice alone; two that change two bricks of one practice both change its count, and
// conflict rather than merge into a wrong one.
//
// The ranks, from the top, are the depth of a practice over the required edges: entry points (nothing required before
// them) first. The slot of a practice in its rank, from the left, is written in the file. Every arrow runs on straight
// segments, its corners rounded: across a band between two ranks, or down a slot that no block of the ranks it crosses
// holds, so no arrow crosses a block by construction; the drawing is checked anyway on its straight segments, and an
// arrow that crosses a block or runs on another one is refused by name, as is a text past its room.

export const PLAYBOOK_FILE = join(ARCHITECTURE_DIR, 'playbook.json');
export const PLAYBOOK_IMAGE = join('docs', 'diagrams', 'playbook.svg');

const WIDTH = 1600;
const LEFT = 64;
/** The slots of a rank: six, a block each, from the left margin to the right one. */
export const SLOTS = 6;
const PITCH = 248;
const CARD_W = 238;
const TEXT_PAD = 18;
const ROOM = CARD_W - TEXT_PAD - 14;
/** The height of a block whose name holds one line; each line more of the longest name of a rank adds one to its blocks. */
const CARD_H = 160;
const NAME_LINE = 28;
/** The band between two ranks, where the arrows turn, and the step between two of its lanes. */
const BAND = 112;
const LANE = 12;
/** The step between two arrows that run down one slot. */
const CHANNEL = 24;
const SQUARE_STEP = 16;
const CORNER = 14;

export type EdgeKind = 'requires' | 'helps';
export const EDGE_KINDS: readonly EdgeKind[] = ['requires', 'helps'];
export type Coverage = 'covered' | 'partial' | 'not applicable';

export interface PlaybookPractice {
  id: string;
  name: string;
  pages: string;
  entry: boolean;
  /** Its slot in its rank, from the left; undefined for a practice the dependency graph does not draw. */
  slot: number | undefined;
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
  figure: { number: number; page: string };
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

/** The word of each coverage on its block, and the wash of its sheet. */
export const COVERAGE_WORD: Record<Coverage, string> = {
  covered: 'COVERED',
  partial: 'PARTIAL',
  'not applicable': 'N/A',
};
export const COVERAGE_WASH: Record<Coverage, string> = {
  covered: PAPER.readyWash,
  partial: PAPER.gapWash,
  'not applicable': PAPER.naWash,
};
const COVERAGE_INK: Record<Coverage, string> = {
  covered: PAPER.ready,
  partial: PAPER.gap,
  'not applicable': PAPER.quiet,
};

/** The count line of a block: how many of its counted bricks are ready, then its n/a ones; next is told by its squares. */
export function countWords(c: PracticeCoverage): string {
  return [c.counted === 0 ? '' : `${c.ready} of ${c.counted} ready`, c.na > 0 ? `${c.na} n/a` : '']
    .filter((w) => w !== '')
    .join(' · ');
}

/**
 * How the label of a block names one of its bricks: its title, its id and its status with its gap ids. These are every
 * field of a brick the block reads (its practice puts it in the block, its id orders its square), and the id alone is
 * unique: two bricks may share a title (journal §267).
 */
const brickWords = (b: Brick): string => `${b.title} (${b.id}) · ${badgeLabel(b)}`;

/** The order of the squares of a block: ready, gap, next, then n/a. */
const SQUARE_ORDER: readonly Status[] = ['ready', 'gap', 'next', 'n/a'];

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
  const f = r.object(root['figure'], 'figure', { required: ['number', 'page'] });
  const figure = {
    number: r.integer(f['number'], 'figure.number', 1),
    page: r.string(f['page'], 'figure.page'),
  };
  if (!/^p\. \d+$/.test(figure.page)) r.fail('figure.page is not p. N');
  const names = PRACTICES.filter((p) => p !== 'none');
  const practices = r.list(root['practices'], 'practices').map((item, i): PlaybookPractice => {
    const where = `practices[${i}]`;
    const o = r.object(item, where, { required: ['id', 'name', 'pages', 'entry'], optional: ['slot'] });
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
      slot: o['slot'] === undefined ? undefined : r.integer(o['slot'], `${where}.slot`, 0),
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
      else if (p.slot === undefined) r.fail(`edges[${i}] joins ${p.name}, which the graph does not draw`);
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
    if (p.slot === undefined) {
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
  for (const p of playbook.practices) if (p.slot !== undefined) of(p.id, new Set());
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The routes of the arrows.

interface Box {
  id: string;
  x: number;
  y: number;
  rank: number;
  slot: number;
}

interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const slotX = (s: number) => LEFT + s * PITCH;

/** Where the ranks stand: the top of the first, and the height of the blocks of each rank. */
interface Grid {
  top: number;
  heights: readonly number[];
}

const rankY = (g: Grid, r: number) => g.top + g.heights.slice(0, r).reduce((sum, h) => sum + h + BAND, 0);
/** The top of the band under rank `r`. */
const bandTop = (g: Grid, r: number) => rankY(g, r) + g.heights[r]!;

class Lanes {
  /** The segments in the bands, across. */
  readonly across: (Segment & { edge: number })[] = [];
  /** The segments down the slots, and the short ones that join a port to its band. */
  readonly down: (Segment & { edge: number })[] = [];

  constructor(private readonly grid: Grid) {}

  /** Whether a segment down of another edge runs at `x` over part of `ya`..`yb`. */
  private downTaken(x: number, ya: number, yb: number, edge: number, near: number): boolean {
    const [lo, hi] = [Math.min(ya, yb), Math.max(ya, yb)];
    return this.down.some(
      (v) =>
        v.edge !== edge &&
        Math.abs(v.x1 - x) < near &&
        Math.min(v.y1, v.y2) - 4 < hi &&
        lo < Math.max(v.y1, v.y2) + 4,
    );
  }

  /** A segment down of `edge` at `x`, from `ya` to `yb`. */
  straight(x: number, ya: number, yb: number, edge: number): void {
    this.down.push({ x1: x, y1: ya, x2: x, y2: yb, edge });
  }

  /**
   * A free y for a segment across the band under rank `g`, from `x1` to `x2`, with the short segments down that join
   * it to a port at `y1` (at `x1`) and at `y2` (at `x2`), when its ends are ports.
   */
  turn(g: number, x1: number, x2: number, edge: number, y1?: number, y2?: number): number | undefined {
    const centre = bandTop(this.grid, g) + BAND / 2;
    const [lo, hi] = [Math.min(x1, x2), Math.max(x1, x2)];
    for (const k of [0, -1, 1, -2, 2, -3, 3, -4, 4]) {
      const y = centre + k * LANE;
      const taken =
        this.across.some(
          (h) =>
            h.edge !== edge &&
            Math.abs(h.y1 - y) < LANE / 2 &&
            Math.min(h.x1, h.x2) - 4 < hi &&
            lo < Math.max(h.x1, h.x2) + 4,
        ) ||
        (y1 !== undefined && this.downTaken(x1, y1, y, edge, 3)) ||
        (y2 !== undefined && this.downTaken(x2, y, y2, edge, 3));
      if (!taken) {
        this.across.push({ x1, y1: y, x2, y2: y, edge });
        if (y1 !== undefined) this.straight(x1, y1, y, edge);
        if (y2 !== undefined) this.straight(x2, y, y2, edge);
        return y;
      }
    }
    return undefined;
  }

  /** A free x for a segment down slot `slot`, from `y1` to `y2`. */
  channel(slot: number, y1: number, y2: number, edge: number): number | undefined {
    const centre = slotX(slot) + CARD_W / 2;
    for (const k of [0, -1, 1, -2, 2, -3, 3]) {
      const x = centre + k * CHANNEL;
      if (!this.downTaken(x, y1, y2, edge, LANE)) {
        this.straight(x, y1, y2, edge);
        return x;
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
  out: 'top' | 'bottom';
  in: 'top' | 'bottom';
  /** The slot the arrow runs down across the ranks between its ends, when there are any. */
  lane: number | undefined;
}

/** The points of each arrow, by its index in the file; the reasons an arrow has no route go to `reasons`. */
function routes(
  playbook: Playbook,
  boxes: Map<string, Box>,
  grid: Grid,
  reasons: string[],
): Map<number, number[][]> {
  const drawn = [...boxes.values()];
  const plans: Plan[] = playbook.edges.map((edge, index) => {
    const from = boxes.get(edge.from)!;
    const to = boxes.get(edge.to)!;
    const forward = to.rank > from.rank;
    const between = forward
      ? range(from.rank + 1, to.rank)
      : to.rank < from.rank
        ? range(to.rank + 1, from.rank)
        : [];
    let lane: number | undefined;
    if (between.length > 0) {
      const free = range(0, SLOTS).filter(
        (s) => !drawn.some((b) => between.includes(b.rank) && b.slot === s),
      );
      free.sort((a, b) => cost(a) - cost(b) || a - b);
      lane = free[0];
      if (lane === undefined)
        reasons.push(
          `playbook.json: the edge ${edge.from} -> ${edge.to} finds no slot free across its ranks`,
        );
    }
    return {
      edge,
      index,
      from,
      to,
      out: forward || to.rank === from.rank ? 'bottom' : 'top',
      in: forward ? 'top' : 'bottom',
      lane,
    };
    function cost(s: number): number {
      return Math.abs(s - from.slot) + Math.abs(s - to.slot);
    }
  });
  // The ports: on each side of a block, one place per arrow, in the order of the slot of the other end.
  const ports = new Map<string, number>();
  const sides = new Map<string, { plan: Plan; end: 'out' | 'in'; toward: number }[]>();
  for (const plan of plans) {
    const toward = (box: Box) => slotX(plan.lane ?? box.slot) + CARD_W / 2;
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
    const box = drawn.find((b) => key.startsWith(`${b.id}:`))!;
    list.forEach((item, i) =>
      ports.set(`${item.plan.index}:${item.end}`, Math.round(box.x + ((i + 1) * CARD_W) / (list.length + 1))),
    );
  }
  const lanes = new Lanes(grid);
  const out = new Map<number, number[][]>();
  const edgeY = (box: Box, side: 'top' | 'bottom') => (side === 'top' ? box.y : bandTop(grid, box.rank));
  const portsOf = (plan: Plan) => ({
    xs: ports.get(`${plan.index}:out`)!,
    xt: ports.get(`${plan.index}:in`)!,
    ys: edgeY(plan.from, plan.out),
    yt: edgeY(plan.to, plan.in),
  });
  /** The bands an arrow turns in: by its source, and by its target. */
  const bands = (plan: Plan): [number, number] => {
    if (plan.to.rank > plan.from.rank) return [plan.from.rank, plan.to.rank - 1];
    if (plan.to.rank === plan.from.rank) return [plan.from.rank, plan.from.rank];
    return [plan.from.rank - 1, plan.to.rank];
  };
  // First what is fixed: an arrow straight from port to port, and a slot an arrow runs down at the port of one end.
  const downAt = new Map<number, number>();
  const atPort = (plan: Plan) => plan.lane === plan.from.slot || plan.lane === plan.to.slot;
  for (const plan of plans) {
    const { xs, xt, ys, yt } = portsOf(plan);
    const [g1, g2] = bands(plan);
    if (plan.lane === undefined) {
      if (xs === xt) lanes.straight(xs, ys, yt, plan.index);
    } else if (atPort(plan)) {
      const x = plan.lane === plan.from.slot ? xs : xt;
      const far = plan.lane === plan.from.slot ? bandTop(grid, g2) + BAND : bandTop(grid, g1);
      lanes.straight(x, plan.lane === plan.from.slot ? ys : yt, far, plan.index);
      downAt.set(plan.index, x);
    }
  }
  // Then a lane of its own down a slot, for an arrow that runs down a slot neither of its ends is in.
  for (const plan of plans) {
    if (plan.lane === undefined || atPort(plan)) continue;
    const [g1, g2] = bands(plan);
    const x = lanes.channel(
      plan.lane,
      bandTop(grid, g1) + BAND / 2,
      bandTop(grid, g2) + BAND / 2,
      plan.index,
    );
    if (x === undefined)
      reasons.push(
        `playbook.json: the edge ${plan.edge.from} -> ${plan.edge.to} finds no free lane in slot ${plan.lane}`,
      );
    else downAt.set(plan.index, x);
  }
  // Last the turns, each across a band, with the short segments that join it to its ports.
  for (const plan of plans) {
    const { xs, xt, ys, yt } = portsOf(plan);
    const [g1, g2] = bands(plan);
    const turn = (g: number, x1: number, x2: number, y1?: number, y2?: number): number => {
      const y = lanes.turn(g, x1, x2, plan.index, y1, y2);
      if (y === undefined)
        reasons.push(
          `playbook.json: the edge ${plan.edge.from} -> ${plan.edge.to} finds no free lane in its band`,
        );
      return y ?? 0;
    };
    const points: number[][] = [[xs, ys]];
    if (plan.lane === undefined) {
      if (xs !== xt) {
        const y = turn(g1, xs, xt, ys, yt);
        points.push([xs, y], [xt, y]);
      }
    } else {
      const x = downAt.get(plan.index) ?? xs;
      if (xs !== x) {
        const y = turn(g1, xs, x, ys);
        points.push([xs, y], [x, y]);
      }
      if (x !== xt) {
        const y = turn(g2, x, xt, undefined, yt);
        points.push([x, y], [xt, y]);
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

/**
 * The path through `points`, straight segments whose corners are rounded: each corner is a quadratic of radius
 * CORNER, or half the shorter of its two segments, which stays inside the corner the straight segments make.
 */
export function roundedPath(points: readonly number[][]): string {
  const p = points.map(([x, y]) => [x!, y!] as const);
  let d = `M${round(p[0]![0])} ${round(p[0]![1])}`;
  for (let i = 1; i < p.length - 1; i += 1) {
    const [a, b, c] = [p[i - 1]!, p[i]!, p[i + 1]!];
    const inLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const outLen = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const r = Math.min(CORNER, inLen / 2, outLen / 2);
    const before = [b[0] - ((b[0] - a[0]) / inLen) * r, b[1] - ((b[1] - a[1]) / inLen) * r];
    const after = [b[0] + ((c[0] - b[0]) / outLen) * r, b[1] + ((c[1] - b[1]) / outLen) * r];
    d += `L${round(before[0]!)} ${round(before[1]!)}Q${round(b[0])} ${round(b[1])} ${round(after[0]!)} ${round(after[1]!)}`;
  }
  const last = p[p.length - 1]!;
  return `${d}L${round(last[0])} ${round(last[1])}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// The image.

/**
 * The lines of a practice's name in the serif of the section titles, wrapped in the room of a block; undefined when a
 * word of it is wider than the block. The names are the closed list of architecture-files.ts, so only a change of that
 * list can make a name fail; the blocks of a rank are all as tall as the name of the most lines among them asks.
 */
function practiceNameLines(name: string): string[] | undefined {
  return wrapRole(name, ROOM, 'section-title');
}

/** The block of one practice: its sheet, name and pages, a square per brick, its count and its gaps. */
function practiceBlock(
  p: PlaybookPractice,
  own: readonly Brick[],
  c: PracticeCoverage,
  x: number,
  y: number,
  h: number,
  reasons: string[],
): string[] {
  // The label names each brick by its id with its status, in the order of the model (journals §266, §267). Every other
  // word of the block (its count, coverage, wash, squares and gap ids) is computed from all its bricks at once, so two
  // pull requests that change or add two of its bricks can draw it alike; this line alone then differs, and git stops
  // on it with a conflict instead of merging one drawing into a block the merged files do not give. Regenerating
  // resolves it.
  const named = own.map(brickWords).join('; ');
  const label = `${p.name}, ${p.pages}: ${c.coverage}${countWords(c) ? `, ${countWords(c)}` : ''}${c.gaps.length ? `, gap ${c.gaps.join(' ')}` : ''}. ${named}`;
  const fit = (content: string, role: PaperRole, what: string) => {
    const w = measure(content, role);
    if (w === undefined)
      reasons.push(
        `playbook.json: ${what} of ${p.name} holds a character the measure of its font does not hold`,
      );
    else if (w > ROOM)
      reasons.push(
        `playbook.json: ${what} of ${p.name} does not fit its block (${Math.ceil(w)} units, ${ROOM} at most)`,
      );
  };
  const tx = x + TEXT_PAD;
  const lines = [
    `<!-- practice ${p.id} -->`,
    `<g id="practice-${p.id}" role="group" aria-label="${escapeXml(label)}" data-coverage="${c.coverage}">`,
    `<title>${escapeXml(label)}</title>`,
    ...sheet(x, y, CARD_W, h, [14, 10, 14, 10], COVERAGE_WASH[c.coverage]),
  ];
  if (p.entry)
    lines.push(
      `<rect x="${x + 7}" y="${y + 18}" width="3" height="${h - 36}" rx="1.5" fill="${PAPER.accent}"/>`,
    );
  const name = practiceNameLines(p.name);
  if (!name) reasons.push(`playbook.json: the name of ${p.name} does not fit its block`);
  (name ?? []).forEach((part, i) => lines.push(say(tx, y + 40 + i * NAME_LINE, 'section-title', part)));
  const e = Math.max((name ?? []).length - 1, 0) * NAME_LINE;
  const word = COVERAGE_WORD[c.coverage];
  fit(`${word}  ${p.pages}`, 'label', 'the line of the coverage and the pages');
  lines.push(say(tx, y + 68 + e, 'badge', word, { fill: COVERAGE_INK[c.coverage] }));
  lines.push(say(x + CARD_W - 14, y + 68 + e, 'label', p.pages, { fill: PAPER.quiet, anchor: 'end' }));
  const ordered = [...own].sort(
    (a, b) => SQUARE_ORDER.indexOf(a.status) - SQUARE_ORDER.indexOf(b.status) || a.id.localeCompare(b.id),
  );
  const row = ordered.length * SQUARE_STEP - 4;
  if (row > ROOM)
    reasons.push(
      `playbook.json: the squares of ${p.name} do not fit its block (${ordered.length} bricks, ${Math.floor((ROOM + 4) / SQUARE_STEP)} at most)`,
    );
  ordered.forEach((b, i) => lines.push(square(tx + i * SQUARE_STEP, y + 80 + e, b.status)));
  // The count needs no room of its own: at most 13 bricks (the squares above), so at most 22 characters of label,
  // "12 of 12 ready · 1 n/a".
  const count = countWords(c);
  lines.push(say(tx, y + 116 + e, 'label', count, { fill: PAPER.quiet }));
  if (c.gaps.length > 0) {
    const gap = `gap ${c.gaps.join(' ')}`;
    fit(gap, 'badge', 'the line of the gaps');
    lines.push(say(tx, y + 138 + e, 'badge', gap, { fill: PAPER.gap }));
  }
  lines.push('</g>');
  return lines;
}

/** The view, from the playbook and the bricks of the model; the reasons it is refused go to `reasons`. */
export function playbookImage(playbook: Playbook, bricks: readonly Brick[], reasons: string[]): string {
  const fit = (content: string, role: PaperRole, room: number, what: string) => {
    const w = measure(content, role);
    if (w === undefined)
      reasons.push(`playbook.json: ${what} holds a character the measure of its font does not hold`);
    else if (w > room)
      reasons.push(`playbook.json: ${what} does not fit its room (${Math.ceil(w)} units, ${room} at most)`);
  };
  // Coverage, from the bricks alone.
  const coverage = new Map<string, PracticeCoverage>();
  const ownOf = (p: PlaybookPractice) => bricks.filter((b) => b.practice.name === p.name);
  for (const p of playbook.practices) {
    const own = ownOf(p);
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

  // The head: kicker, title, accent rule, subtitle. Nothing here reads a brick.
  const lines: string[] = [];
  lines.push(
    say(
      LEFT,
      70,
      'label',
      `ARCHITECT-OS · FIGURE ${playbook.figure.number} OF THE PLAYBOOK, ${playbook.figure.page.toUpperCase()}`,
      { fill: PAPER.quiet },
    ),
  );
  fit(playbook.title, 'diagram-title', WIDTH - 2 * LEFT, 'the title');
  lines.push(say(LEFT, 124, 'diagram-title', playbook.title));
  lines.push(
    `<path d="M${LEFT} 146H180" fill="none" stroke="${PAPER.accent}" stroke-width="2"/>`,
    `<circle cx="186" cy="146" r="3" fill="${PAPER.accent}"/>`,
  );
  const subtitle = wrapRole(playbook.subtitle, 860, 'brick-text');
  if (!subtitle || subtitle.length > 2)
    reasons.push('playbook.json: the subtitle does not fit its two lines');
  const said = (subtitle ?? []).slice(0, 2);
  said.forEach((s, i) => lines.push(say(LEFT, 180 + i * 24, 'brick-text', s, { fill: PAPER.text })));

  // The places: a rank per depth, the slot the file gives.
  const drawnPractices = playbook.practices.filter((p) => p.slot !== undefined);
  const depth = depths(playbook);
  // A rank is as tall as the longest name of its blocks asks; a name comes from the file, never from a brick.
  const heightOf = (practices: readonly PlaybookPractice[]) =>
    CARD_H + (Math.max(1, ...practices.map((p) => practiceNameLines(p.name)?.length ?? 1)) - 1) * NAME_LINE;
  const rankCount = Math.max(0, ...drawnPractices.map((p) => depth.get(p.id) ?? 0)) + 1;
  const grid: Grid = {
    top: 180 + Math.max(said.length - 1, 0) * 24 + 110,
    heights: range(0, rankCount).map((r) => heightOf(drawnPractices.filter((p) => depth.get(p.id) === r))),
  };
  const boxes = new Map<string, Box>();
  const taken = new Map<string, string>();
  for (const p of drawnPractices) {
    const slot = p.slot!;
    const rank = depth.get(p.id) ?? 0;
    if (slot >= SLOTS)
      reasons.push(`playbook.json: ${p.name} takes slot ${slot}, and ${SLOTS} slots fit, 0 to ${SLOTS - 1}`);
    const key = `${rank}#${slot}`;
    const other = taken.get(key);
    if (other)
      reasons.push(`playbook.json: ${p.name} takes slot ${slot} at depth ${rank}, which ${other} holds`);
    taken.set(key, p.name);
    boxes.set(p.id, { id: p.id, x: slotX(slot), y: rankY(grid, rank), rank, slot });
  }
  const outside = playbook.practices.filter((p) => p.slot === undefined);
  const OUTSIDE_FIT = 3;
  if (outside.length > OUTSIDE_FIT)
    reasons.push(`playbook.json: ${outside.length} practices outside the graph, ${OUTSIDE_FIT} fit its band`);
  if (reasons.length > 0) return '';
  const name = (id: string) => playbook.practices.find((p) => p.id === id)!.name;

  // The arrows, then the blocks over them.
  const points = routes(playbook, boxes, grid, reasons);
  const drawnPaths: { name: string; points: number[][] }[] = [];
  playbook.edges.forEach((e, i) => {
    const pts = points.get(i)!;
    const label = `${name(e.from)}, then ${name(e.to)}: ${e.kind === 'requires' ? 'required before' : 'helps, not required'}`;
    drawnPaths.push({ name: `${e.from} -> ${e.to}`, points: pts });
    lines.push(`<!-- edge ${e.from} ${e.to} -->`);
    lines.push(
      `<g id="edge-${e.from}-${e.to}" role="group" aria-label="${escapeXml(label)}" data-from="${e.from}" data-to="${e.to}">`,
    );
    const d = roundedPath(pts);
    lines.push(
      e.kind === 'requires'
        ? `<path d="${d}" fill="none" stroke="${PAPER.text}" stroke-width="1.4" marker-end="url(#k)"/>`
        : `<path d="${d}" fill="none" stroke="${PAPER.quiet}" stroke-width="1.3" stroke-dasharray="4 4" marker-end="url(#q)"/>`,
    );
    lines.push('</g>');
  });
  reasons.push(
    ...routeDefects(
      drawnPaths,
      [...boxes.values()].map((b) => ({
        name: name(b.id),
        x: b.x,
        y: b.y,
        w: CARD_W,
        h: grid.heights[b.rank]!,
      })),
    ),
  );
  for (const p of drawnPractices) {
    const box = boxes.get(p.id)!;
    lines.push(
      ...practiceBlock(p, ownOf(p), coverage.get(p.id)!, box.x, box.y, grid.heights[box.rank]!, reasons),
    );
  }

  // The ground: the practices the graph does not draw, what lies beyond the playbook, and the legend.
  const groundTop = bandTop(grid, rankCount - 1) + 60;
  const outsideTop = groundTop + 84;
  const outsideH = heightOf(outside);
  const legendY = outsideTop + outsideH + 64;
  const total = legendY + 34;
  lines.push(
    `<path d="M0 ${groundTop + 6}Q${WIDTH / 2} ${groundTop - 8} ${WIDTH} ${groundTop + 6}V${total}H0Z" fill="${PAPER.ground}"/>`,
  );
  lines.push(`<g id="outside" role="group" aria-label="${escapeXml(playbook.outside)}">`);
  fit(playbook.outside, 'section-title', WIDTH - 2 * LEFT, 'outside');
  lines.push(say(LEFT, groundTop + 50, 'section-title', playbook.outside));
  lines.push('</g>');
  outside.forEach((p, i) =>
    lines.push(...practiceBlock(p, ownOf(p), coverage.get(p.id)!, slotX(i), outsideTop, outsideH, reasons)),
  );
  const none = bricks.filter((b) => b.practice.name === 'none').length;
  const footnote = `${none} ${playbook.beyond}.`;
  const beyondX = slotX(OUTSIDE_FIT);
  lines.push(say(beyondX, outsideTop + 40, 'brick-name', 'Beyond the playbook'));
  const beyond = wrapRole(footnote, slotX(SLOTS - 1) + CARD_W - beyondX, 'brick-text');
  if (!beyond || beyond.length > 3) reasons.push('playbook.json: the footnote does not fit its three lines');
  (beyond ?? [])
    .slice(0, 3)
    .forEach((part, i) =>
      lines.push(say(beyondX, outsideTop + 68 + i * 22, 'brick-text', part, { fill: PAPER.text })),
    );

  const legend = paperLegend(LEFT, legendY);
  lines.push('<g id="legend" role="group" aria-label="Legend">', ...legend.lines);
  let x = LEFT + legend.width;
  lines.push(
    `<path d="M${x} ${legendY - 4}H${x + 34}" fill="none" stroke="${PAPER.text}" stroke-width="1.4" marker-end="url(#k)"/>`,
    say(x + 42, legendY, 'legend', 'required before', { fill: PAPER.quiet }),
  );
  x += 42 + Math.ceil(measure('required before', 'legend')!) + 28;
  lines.push(
    `<path d="M${x} ${legendY - 4}H${x + 34}" fill="none" stroke="${PAPER.quiet}" stroke-width="1.3" stroke-dasharray="4 4" marker-end="url(#q)"/>`,
    say(x + 42, legendY, 'legend', 'helps, not required', { fill: PAPER.quiet }),
  );
  x += 42 + Math.ceil(measure('helps, not required', 'legend')!) + 28;
  lines.push(
    `<rect x="${x}" y="${legendY - 13}" width="3" height="16" rx="1.5" fill="${PAPER.accent}"/>`,
    say(x + 12, legendY, 'legend', 'entry point, nothing required before it', { fill: PAPER.quiet }),
  );
  // The legend is the same in every view: no file can push it past its line, so none is refused for it.
  lines.push('</g>');

  return [
    ...paperHead(WIDTH, total, playbook.title, playbook.desc, { k: PAPER.text, q: PAPER.quiet }),
    ...lines,
    '</svg>',
    '',
  ].join('\n');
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

/** The status each square of a block is drawn in, read from its fill and its outline. */
const SQUARE_STATUS = new Map<string, Status>(
  (['ready', 'gap', 'next', 'n/a'] as const).map((s) => [
    `${s === 'next' ? 'none' : PAPER_LOOK[s].stroke}|${PAPER_LOOK[s].stroke}`,
    s,
  ]),
);

/**
 * The reading of a drawn view against the bricks: each practice has its block, and the coverage, wash, word, squares
 * and gaps its block draws are those its bricks give. A practice with a gap drawn covered is refused here whatever else
 * holds.
 */
export function playbookHonesty(svg: string, playbook: Playbook, bricks: readonly Brick[]): string[] {
  const reasons: string[] = [];
  for (const p of playbook.practices) {
    const own = bricks.filter((b) => b.practice.name === p.name);
    const c = coverageOf(own);
    const open = svg.indexOf(`<g id="practice-${p.id}" `);
    if (open === -1 || !c) {
      reasons.push(`${PLAYBOOK_IMAGE}: ${p.name} has no block`);
      continue;
    }
    const block = svg.slice(open, svg.indexOf('</g>', open));
    const drawn = /data-coverage="([^"]*)"/.exec(block)?.[1];
    if (drawn !== c.coverage)
      reasons.push(`${PLAYBOOK_IMAGE}: ${p.name} is drawn ${drawn}, and its bricks make it ${c.coverage}`);
    // The sheet is the second path of the block: the first is its shadow.
    const wash = [...block.matchAll(/<path [^>]*fill="(#[0-9a-f]{6})"/g)][1]?.[1];
    if (wash !== COVERAGE_WASH[c.coverage])
      reasons.push(`${PLAYBOOK_IMAGE}: ${p.name} is washed ${wash}, and its bricks make it ${c.coverage}`);
    const badges = [...block.matchAll(/data-type-role="badge"[^>]*>([^<]*)</g)].map((m) => m[1]!);
    if (badges[0] !== COVERAGE_WORD[c.coverage])
      reasons.push(`${PLAYBOOK_IMAGE}: ${p.name} says ${badges[0]}, and its bricks make it ${c.coverage}`);
    const gaps = badges.find((t) => t.startsWith('gap ')) ?? '';
    const wanted = c.gaps.length > 0 ? `gap ${c.gaps.join(' ')}` : '';
    if (gaps !== wanted)
      reasons.push(`${PLAYBOOK_IMAGE}: ${p.name} names "${gaps}", and its bricks hold "${wanted}"`);
    // The label is what keeps two pull requests on two bricks of the practice from merging into a wrong block: it must
    // name each brick with its status.
    const label = /<title>([^<]*)<\/title>/.exec(block)?.[1] ?? '';
    for (const b of own)
      if (!label.includes(escapeXml(brickWords(b))))
        reasons.push(`${PLAYBOOK_IMAGE}: ${p.name} does not name "${brickWords(b)}" in its label`);
    const squares = [
      ...block.matchAll(/<rect [^>]*width="12" height="14" rx="3" fill="([^"]+)" stroke="([^"]+)"/g),
    ]
      .map((m) => SQUARE_STATUS.get(`${m[1]}|${m[2]}`) ?? 'unknown')
      .sort()
      .join(' ');
    const held = own
      .map((b) => b.status)
      .sort()
      .join(' ');
    if (squares !== held)
      reasons.push(
        `${PLAYBOOK_IMAGE}: ${p.name} draws the squares "${squares}", and its bricks are "${held}"`,
      );
  }
  return reasons;
}
