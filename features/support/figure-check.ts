import { boxOf, enters, pathRuns, touch, type Box, type Point } from './figure-geometry.js';
import { motionDefects } from './motion-check.js';
import { MOTION_STYLE, measure, type PaperRole, type Scale } from './paper-kit.js';

// What a reader sees go wrong in a figure, read from the geometry the SVG holds and the measure of its fonts, with no
// browser: two texts that touch, an edge that runs on a text (a line, or the side of the frame it leaves), a shape drawn
// over a text, a text that leaves the image, and a text too small where it is read. The founder saw a label on a dashed line
// in a mockup that every other check accepted (journal §409); this reads the figure the way that eye did.
//
// It reads the elements and the attributes that READ names, their numbers written plainly, and the paths in absolute M,
// L, H, V, Q, C and Z. Anything else is refused by name, never skipped. Three parts are left out, once each and where they
// stand: the defs and the one style sheet, held by features/scripts/architecture-loop.py, and the group of class motion,
// which motion-check.ts reads: a text in it is refused, and so is a mark that passes over a text. The width of a text is
// the widest of the fonts of its stack, so what holds here holds in each of them; its height takes the capital and the
// descender of those fonts. A round corner is read as a square one.

/** Where a figure is read: how wide it is shown, in px, the smallest text it must show there, and how a reason says it. */
export interface Reading {
  screen: number;
  floor: number;
  on: string;
}
/** The phone the founder reads the pages of docs/ on. */
export const PHONE: Reading = { screen: 390, floor: 10, on: 'on a phone' };
const ASCENT = 0.74;
const DESCENT = 0.22;
/** The least distance between two texts, an edge and a text, and a text and the side of the image, in units. */
const GAP = 3;

interface Text extends Box {
  said: string;
  at: number;
}
interface Shape {
  at: number;
  name: string;
  box: Box;
  points: Point[];
  filled: boolean;
  /** Half the width of its outline; 0 when it draws none, for its edge is still seen where its colour ends. */
  half: number;
}

/** The attributes this check reads or that change no place, by element. */
const SHAPE = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray'];
const FONT = ['data-type-role', 'font-family', 'font-size', 'font-weight'];
const READ: Readonly<Record<string, readonly string[]>> = {
  svg: ['xmlns', 'viewBox', 'width', 'height', 'role', 'aria-labelledby', 'font-family'],
  title: ['id'],
  desc: ['id'],
  g: ['id', 'role', 'aria-label', 'data-status', 'data-components', 'transform'],
  text: ['id', 'x', 'y', 'fill', 'text-anchor', 'transform', ...FONT],
  rect: ['x', 'y', 'width', 'height', 'rx', ...SHAPE],
  circle: ['cx', 'cy', 'r', ...SHAPE],
  path: ['d', ...SHAPE],
};
/** What is left out: a comment, or one of the three parts, by its opening. */
const ASIDE = [
  /<!--[\s\S]*?-->/,
  new RegExp(`<style>${MOTION_STYLE.replace(/[^\w:-]/g, '\\$&')}</style>`),
  /<defs>[\s\S]*?<\/defs>/,
  /<g class="motion">[\s\S]*?\n<\/g>/,
].map((part) => part.source);
/** What is left out, or a tag and the text after it, each read where the one before it ends. */
const TOKEN = new RegExp(
  `(${ASIDE.join('|')})\\s*|<(/?)([\\w:-]+)((?:\\s+[\\w:-]+="[^"]*")*)\\s*(/?)>([^<]*)`,
  'gy',
);
/** The one way a group may be placed: down the image, whole. */
const DOWN = /^translate\(0 (\d+(?:\.\d+)?)\)$/;
const NUMBER = /^-?\d+(\.\d+)?$/;

const unescape = (text: string) =>
  text.replace(/&(lt|gt|quot|apos|#39|amp);/g, (_, name: string) => {
    return { lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", amp: '&' }[name]!;
  });

/** Every defect of the figure `svg`, drawn in `scale`; an empty list when a reader sees none of them where it is read. */
export function figureDefects(svg: string, scale: Scale, { screen, floor, on }: Reading = PHONE): string[] {
  const view = /^<svg [^>]*viewBox="0 0 (\d+) (\d+)"/.exec(svg);
  if (!view) return ['the figure has no viewBox from 0 0'];
  const image: Box = { x1: 0, y1: 0, x2: Number(view[1]), y2: Number(view[2]) };
  const defects: string[] = [];
  const texts: Text[] = [];
  const shapes: Shape[] = [];
  let end = 0;
  /** How far down each open group stands, the innermost last. */
  const down: number[] = [];
  const asides: string[] = [];
  for (const m of svg.matchAll(TOKEN)) {
    const [whole, aside, closing, tag, written, alone, content] = m as unknown as [
      string,
      string | undefined,
      string,
      string,
      string,
      string,
      string,
    ];
    end += whole.length;
    if (aside !== undefined) {
      asides.push(aside);
      continue;
    }
    if (closing) {
      if (tag === 'g') down.pop();
      continue;
    }
    const read = new Map([...written.matchAll(/([\w:-]+)="([^"]*)"/g)].map((a) => [a[1]!, a[2]!]));
    const known = tag === 'svg' && m.index > 0 ? undefined : READ[tag];
    const unread = known && [...read.keys()].find((key) => !known.includes(key));
    if (!known) defects.push(`the figure holds "${tag}", which this check does not read`);
    else if (unread) defects.push(`a ${tag} holds "${unread}", which this check does not read`);
    else if (tag === 'text') {
      const text = readText(read, unescape(content), m.index, scale);
      if (typeof text === 'string') defects.push(text);
      else texts.push({ ...text, ...lowered(text, down.at(-1) ?? 0) });
    } else if (tag in PLACE) {
      const shape = readShape(tag, read, m.index);
      if (typeof shape === 'string') defects.push(shape);
      else shapes.push(...shape.map((s) => loweredShape(s, down.at(-1) ?? 0)));
    } else if (tag === 'g') {
      const placed = read.get('transform');
      const by = placed === undefined ? 0 : Number(DOWN.exec(placed)?.[1]);
      if (Number.isNaN(by)) defects.push('a g is placed in a way this check does not read');
      if (alone === '') down.push((down.at(-1) ?? 0) + (Number.isNaN(by) ? 0 : by));
    }
  }
  if (end !== svg.length) defects.push(`this check does not read "${svg.slice(end, end + 40)}"`);
  defects.push(...asideDefects(asides));
  const smallest = Math.min(...Object.values(scale).map((t) => t.size));
  const seen = (smallest * screen) / image.x2;
  if (seen < floor) defects.push(`the smallest text is ${seen.toFixed(1)} px ${on}, ${floor} px at least`);
  texts.forEach((t, i) => defects.push(...textDefects(t, texts.slice(i + 1), shapes, image)));
  const motions = asides.filter((aside) => aside.startsWith('<g '));
  defects.push(...motions.flatMap((motion) => motionDefects(motion, texts, GAP)));
  return defects;
}

/** The parts left out that hold what a reader could see: one of the three written twice, or a motion with a text. */
function asideDefects(asides: readonly string[]): string[] {
  const parts = asides.filter((aside) => !aside.startsWith('<!--'));
  const openings = parts.map((part) => part.slice(0, part.indexOf('>') + 1));
  const twice = openings.filter((opening, i) => openings.indexOf(opening) !== i);
  return [
    ...twice.map((opening) => `the figure holds ${opening} twice`),
    ...parts.filter((part) => /^<g .*<text/s.test(part)).map(() => 'the motion holds a text'),
  ];
}

const lowered = (b: Box, by: number): Box => ({ x1: b.x1, y1: b.y1 + by, x2: b.x2, y2: b.y2 + by });
const loweredShape = (s: Shape, by: number): Shape => ({
  ...s,
  box: lowered(s.box, by),
  points: s.points.map(([x, y]) => [x, y + by] as const),
});

/** The first of `keys` that `read` does not give as a plain number, or undefined. */
const notNumber = (read: ReadonlyMap<string, string>, keys: readonly string[]) =>
  keys.find((key) => !NUMBER.test(read.get(key) ?? ''));

/** The part of a text that stands before its x, by its anchor. */
const SHARE = new Map([
  ['start', 0],
  ['middle', 0.5],
  ['end', 1],
]);

function readText(read: ReadonlyMap<string, string>, said: string, at: number, scale: Scale): Text | string {
  const role = read.get('data-type-role') as PaperRole;
  const width = role in scale ? measure(said, role, scale) : undefined;
  if (width === undefined) return `"${said}" cannot be measured`;
  const missing = notNumber(read, ['x', 'y']);
  if (missing) return `"${said}" has no plain number for "${missing}"`;
  const { size } = scale[role];
  if (read.get('font-size') !== String(size)) return `"${said}" is not in the size of its role`;
  const [x, y] = [Number(read.get('x')), Number(read.get('y'))];
  const anchor = read.get('text-anchor') ?? 'start';
  const share = SHARE.get(anchor);
  if (share === undefined) return `"${said}" is anchored in a way this check does not read`;
  const before = share * width;
  const [up, down] = [ASCENT * size, DESCENT * size];
  const turn = read.get('transform');
  if (turn === undefined)
    return { said, at, x1: x - before, y1: y - up, x2: x - before + width, y2: y + down };
  if (turn !== `rotate(-90 ${read.get('x')} ${read.get('y')})`)
    return `"${said}" is turned in a way this check does not read`;
  return { said, at, x1: x - up, y1: y + before - width, x2: x + down, y2: y + before };
}

/** The numbers that place each shape. */
const PLACE: Readonly<Record<string, readonly string[]>> = {
  rect: ['x', 'y', 'width', 'height'],
  circle: ['cx', 'cy', 'r'],
  path: [],
};

/** The runs of points of the edge of a shape; undefined when it is drawn in a way this check does not read. */
function edges(tag: string, read: ReadonlyMap<string, string>): Point[][] | undefined {
  const n = PLACE[tag]!.map((key) => Number(read.get(key)));
  if (tag === 'path') return pathRuns(read.get('d') ?? '');
  if (tag === 'circle') {
    const [cx, cy, r] = n as [number, number, number];
    const turn = Array.from({ length: 33 }, (_, i) => (i * Math.PI) / 16);
    return [turn.map((a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)] as const)];
  }
  const [x, y, w, h] = n as [number, number, number, number];
  return [
    [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
      [x, y],
    ],
  ];
}

function readShape(tag: string, read: ReadonlyMap<string, string>, at: number): Shape[] | string {
  const drawn = (read.get('stroke') ?? 'none') !== 'none';
  const missing = notNumber(read, [...PLACE[tag]!, ...(drawn ? ['stroke-width'] : [])]);
  if (missing) return `a ${tag} has no plain number for "${missing}"`;
  const runs = edges(tag, read);
  if (!runs) return `a ${tag} is drawn in a way this check does not read`;
  const filled = read.get('fill') !== 'none';
  const half = drawn ? Number(read.get('stroke-width')) / 2 : 0;
  // A colour closes the run it fills, whether the path says Z or not.
  return runs.map((run) => {
    const points = filled ? [...run, run[0]!] : run;
    return { at, name: tag, box: boxOf(points), points, filled, half };
  });
}

function textDefects(t: Text, others: readonly Text[], shapes: readonly Shape[], image: Box): string[] {
  const out: string[] = [];
  const where = `"${t.said}"`;
  for (const o of others) if (touch(t, o, GAP)) out.push(`${where} touches "${o.said}"`);
  if (t.x1 < GAP || t.y1 < GAP || t.x2 > image.x2 - GAP || t.y2 > image.y2 - GAP)
    out.push(`${where} leaves the image`);
  for (const s of shapes) {
    const room = s.half + GAP;
    const near = { x1: t.x1 - room, y1: t.y1 - room, x2: t.x2 + room, y2: t.y2 + room };
    if (s.points.some((p, i) => i > 0 && enters(s.points[i - 1]!, p, near)))
      out.push(`an edge of a ${s.name} runs on ${where}`);
    else if (s.filled && s.at > t.at && touch(t, s.box, 0)) out.push(`a ${s.name} is drawn over ${where}`);
  }
  return out;
}
