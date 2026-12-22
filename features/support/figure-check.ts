import { measure, type PaperRole, type Scale } from './paper-kit.js';

// What a reader sees go wrong in a figure, read from the geometry the SVG holds and the measure of its fonts, with no
// browser: two texts that touch, a line that runs on a text, a shape drawn over a text, a text that leaves the frame it
// sits in or the image, and a text too small on a phone. The founder saw a label on a dashed line in a mockup that
// every other check accepted (journal §409); this reads the figure the way that eye did.
//
// It reads what the views of the portrait scale write: text, rect, circle and path, the paths in absolute M, L, H, V, Q,
// C and Z, no transform but the one that turns a text upward. Anything else is refused, never skipped. The group of
// class motion is left out: it comes and goes, and holds no text (features/scripts/architecture-loop.py). The width of
// a text is the widest of the fonts of its stack, so what holds here holds in each of them; its height takes the
// capital and the descender of those fonts.

/** The screen of the phone the founder reads the README on, in px, and the smallest text it must show. */
export const PHONE = { width: 390, floor: 10 };
const ASCENT = 0.74;
const DESCENT = 0.22;
/** The least distance between two texts, a line and a text, and a text and the side of its frame, in units. */
const GAP = 3;

interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}
type Point = readonly [number, number];
interface Text extends Box {
  said: string;
  at: number;
  upward: boolean;
}
interface Shape {
  at: number;
  name: string;
  box: Box;
  points: Point[];
  filled: boolean;
  /** Half the width of its outline; undefined when it draws none. */
  half: number | undefined;
}

const touch = (a: Box, b: Box, gap: number) =>
  a.x1 < b.x2 + gap && b.x1 < a.x2 + gap && a.y1 < b.y2 + gap && b.y1 < a.y2 + gap;

const boxOf = (points: readonly Point[]): Box => ({
  x1: Math.min(...points.map((p) => p[0])),
  y1: Math.min(...points.map((p) => p[1])),
  x2: Math.max(...points.map((p) => p[0])),
  y2: Math.max(...points.map((p) => p[1])),
});

/** Whether the segment from `a` to `b` enters `box` (Liang-Barsky). */
function enters(a: Point, b: Point, box: Box): boolean {
  let from = 0;
  let to = 1;
  const sides = [
    [a[0] - b[0], a[0] - box.x1],
    [b[0] - a[0], box.x2 - a[0]],
    [a[1] - b[1], a[1] - box.y1],
    [b[1] - a[1], box.y2 - a[1]],
  ] as const;
  for (const [step, room] of sides) {
    if (step === 0) {
      if (room < 0) return false;
      continue;
    }
    if (step < 0) from = Math.max(from, room / step);
    else to = Math.min(to, room / step);
  }
  return from <= to;
}

const CURVE_STEPS = 16;
const PATH = /([MLHVQCZ])([^MLHVQCZ]*)/g;
const ARITY: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, Q: 4, C: 6, Z: 0 };

/** The strokes of a path, each a run of points; undefined when it holds a command this file does not read. */
function pathRuns(d: string): Point[][] | undefined {
  if (!/^M[-\d. MLHVQCZ]*$/.test(d)) return undefined;
  const runs: Point[][] = [];
  let run: Point[] = [];
  for (const [, command, written] of d.matchAll(PATH)) {
    const n = written!
      .split(/\s+/)
      .filter((w) => w !== '')
      .map(Number);
    const arity = ARITY[command!]!;
    if (n.some(Number.isNaN) || n.length !== arity) return undefined;
    const last = run.at(-1) ?? ([0, 0] as const);
    if (command === 'M') runs.push((run = [[n[0]!, n[1]!]]));
    else if (command === 'L') run.push([n[0]!, n[1]!]);
    else if (command === 'H') run.push([n[0]!, last[1]]);
    else if (command === 'V') run.push([last[0], n[0]!]);
    else if (command === 'Z') run.push(run[0]!);
    else {
      const points: Point[] = [last];
      for (let i = 0; i < n.length; i += 2) points.push([n[i]!, n[i + 1]!]);
      for (let i = 1; i <= CURVE_STEPS; i += 1) run.push(onCurve(points, i / CURVE_STEPS));
    }
  }
  return runs;
}

/** The point of a Bézier curve of any degree at `u` (de Casteljau). */
function onCurve(points: readonly Point[], u: number): Point {
  if (points.length === 1) return points[0]!;
  return onCurve(
    points
      .slice(1)
      .map((p, i) => [points[i]![0] * (1 - u) + p[0] * u, points[i]![1] * (1 - u) + p[1] * u] as const),
    u,
  );
}

const unescape = (text: string) =>
  text.replace(/&(lt|gt|quot|apos|#39|amp);/g, (_, name: string) => {
    return { lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", amp: '&' }[name]!;
  });

/** Every defect of the figure `svg`, drawn in `scale`; an empty list when a reader sees none of them. */
export function figureDefects(svg: string, scale: Scale): string[] {
  const defects: string[] = [];
  const view = /viewBox="0 0 (\d+) (\d+)"/.exec(svg);
  if (!view) return ['the figure has no viewBox from 0 0'];
  const image: Box = { x1: 0, y1: 0, x2: Number(view[1]), y2: Number(view[2]) };
  const still = svg.replace(/<defs>[\s\S]*?<\/defs>/, '').replace(/<g class="motion">[\s\S]*?\n<\/g>/, '');
  const texts: Text[] = [];
  const shapes: Shape[] = [];
  for (const m of still.matchAll(/<(text|rect|circle|path|line|polyline|g)\b([^>]*)>([^<]*)/g)) {
    const [, tag, written, content] = m;
    const read = new Map([...written!.matchAll(/([\w:-]+)="([^"]*)"/g)].map((a) => [a[1]!, a[2]!]));
    if (tag === 'g') {
      if (read.has('transform')) defects.push('a group is moved, which this check does not read');
    } else if (tag === 'text') {
      const text = readText(read, unescape(content!), m.index, scale);
      if (typeof text === 'string') defects.push(text);
      else texts.push(text);
    } else {
      const shape = readShape(tag!, read, m.index);
      if (typeof shape === 'string') defects.push(shape);
      else shapes.push(...shape);
    }
  }
  const smallest = Math.min(...Object.values(scale).map((t) => t.size));
  const seen = (smallest * PHONE.width) / image.x2;
  if (seen < PHONE.floor)
    defects.push(`the smallest text is ${seen.toFixed(1)} px on a phone, ${PHONE.floor} px at least`);
  texts.forEach((t, i) => defects.push(...textDefects(t, texts.slice(i + 1), shapes, image)));
  return defects;
}

function readText(read: ReadonlyMap<string, string>, said: string, at: number, scale: Scale): Text | string {
  const role = read.get('data-type-role') as PaperRole;
  const width = role in scale ? measure(said, role, scale) : undefined;
  if (width === undefined) return `"${said}" cannot be measured`;
  const [x, y] = [Number(read.get('x')), Number(read.get('y'))];
  const anchor = read.get('text-anchor');
  const before = anchor === 'middle' ? width / 2 : anchor === 'end' ? width : 0;
  const { size } = scale[role];
  const turn = read.get('transform');
  if (turn !== undefined && turn !== `rotate(-90 ${x} ${y})`)
    return `"${said}" is turned in a way this check does not read`;
  return turn === undefined
    ? {
        said,
        at,
        upward: false,
        x1: x - before,
        y1: y - ASCENT * size,
        x2: x - before + width,
        y2: y + DESCENT * size,
      }
    : {
        said,
        at,
        upward: true,
        x1: x - ASCENT * size,
        y1: y + before - width,
        x2: x + DESCENT * size,
        y2: y + before,
      };
}

function readShape(tag: string, read: ReadonlyMap<string, string>, at: number): Shape[] | string {
  const n = (key: string) => Number(read.get(key) ?? 0);
  if (read.has('transform')) return `a ${tag} is moved, which this check does not read`;
  const stroke = read.get('stroke') ?? 'none';
  const half = stroke === 'none' ? undefined : Number(read.get('stroke-width') ?? 1) / 2;
  const filled = (read.get('fill') ?? '#000000') !== 'none';
  let runs: Point[][] | undefined;
  if (tag === 'rect') {
    const [x, y, w, h] = [n('x'), n('y'), n('width'), n('height')];
    runs = [
      [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
        [x, y],
      ],
    ];
  } else if (tag === 'circle') {
    const turn = Array.from({ length: 33 }, (_, i) => (i * Math.PI) / 16);
    runs = [turn.map((a) => [n('cx') + n('r') * Math.cos(a), n('cy') + n('r') * Math.sin(a)] as const)];
  } else if (tag === 'path') runs = pathRuns(read.get('d') ?? '');
  if (!runs) return `a ${tag} is drawn in a way this check does not read`;
  return runs.map((points) => ({ at, name: tag, box: boxOf(points), points, filled, half }));
}

function textDefects(t: Text, others: readonly Text[], shapes: readonly Shape[], image: Box): string[] {
  const out: string[] = [];
  const where = `"${t.said}"`;
  for (const o of others) if (touch(t, o, GAP)) out.push(`${where} touches "${o.said}"`);
  if (t.x1 < GAP || t.y1 < GAP || t.x2 > image.x2 - GAP || t.y2 > image.y2 - GAP)
    out.push(`${where} leaves the image`);
  for (const s of shapes) {
    const { half } = s;
    if (half !== undefined) {
      const near = { x1: t.x1 - half - GAP, y1: t.y1 - half, x2: t.x2 + half + GAP, y2: t.y2 + half };
      if (s.points.some((p, i) => i > 0 && enters(s.points[i - 1]!, p, near)))
        out.push(`a line of a ${s.name} runs on ${where}`);
    }
    if (s.filled && s.at > t.at && touch(t, s.box, 0)) out.push(`a ${s.name} is drawn over ${where}`);
  }
  const middle: Point = [(t.x1 + t.x2) / 2, (t.y1 + t.y2) / 2];
  const frame = shapes
    .filter((s) => s.name === 'rect' && s.filled && enters(middle, middle, s.box))
    .sort((a, b) => area(a.box) - area(b.box))[0]?.box;
  if (frame && (t.x1 < frame.x1 + GAP || t.x2 > frame.x2 - GAP || t.y1 < frame.y1 || t.y2 > frame.y2))
    out.push(`${where} leaves its frame`);
  return out;
}

const area = (b: Box) => (b.x2 - b.x1) * (b.y2 - b.y1);
