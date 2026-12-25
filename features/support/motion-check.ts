import { enters, pathRuns, type Box, type Point } from './figure-geometry.js';

// What the moving marks of a figure pass over. The owner saw a still image of the picture the three repositories share
// where the dot of the request hid the number of the first station (journal §447). A picture is looked at whenever the
// reader stops, and a screenshot keeps one moment: so no mark may pass over a text at any moment of its motion.
//
// The group of class motion is read whole. A mark is a circle; its reach is its largest radius, animated or not, and half
// its outline. It stands where it is drawn, or goes along the path of its group, never along one of its own. It is held clear of every text along all
// of that path, the moments where it is not seen included, since nothing says what a still image keeps of them. Whatever
// else the group holds is refused by name.

/** A text of the figure at rest, and the room it takes. */
export interface Words extends Box {
  said: string;
}
interface Mark {
  x: number;
  y: number;
  /** Its largest radius, and half its outline. */
  r: number;
  half: number;
}
/** The way of one mark, from the top of the image. */
interface Trail {
  points: Point[];
  reach: number;
}
interface Group {
  down: number;
  marks: Mark[];
  ways: Point[][];
  /** The ways of the marks of the groups it holds. */
  held: Trail[];
}

const TIMED = ['keyTimes', 'calcMode', 'dur', 'repeatCount'];
const READ: Readonly<Record<string, readonly string[]>> = {
  g: ['class', 'transform'],
  circle: ['cx', 'cy', 'r', 'fill', 'stroke', 'stroke-width', 'opacity'],
  animate: ['attributeName', 'values', ...TIMED],
  animateMotion: ['path', 'keyPoints', ...TIMED],
};
const TAG = /<(\/?)([\w:-]+)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>\s*/gy;
const DOWN = /^translate\(0 (\d+(?:\.\d+)?)\)$/;
const NUMBERS = /^-?\d+(?:\.\d+)?(?:;-?\d+(?:\.\d+)?)*$/;

/** The largest number of a list written `a;b;c`; not a number when it is written otherwise. */
const largest = (list: string | undefined) =>
  NUMBERS.test(list ?? '') ? Math.max(...list!.split(';').map(Number)) : NaN;

/** The ways of the marks of a group once it is closed: along each of its paths, or where they stand. */
function trailsOf({ down, marks, ways }: Group): Trail[] {
  const along = ways.length > 0 ? ways : [[[0, 0] as const]];
  return marks.flatMap(({ x, y, r, half }) =>
    along.map((way) => ({
      reach: r + half,
      points: way.map(([dx, dy]) => [x + dx, y + dy + down] as const),
    })),
  );
}

/** Reads the group of the motion from its opening to its end: the way of each mark, and what it cannot read. */
class MotionReader {
  readonly defects: string[] = [];
  readonly trails: Trail[] = [];
  private readonly open: Group[] = [];
  /** The circle whose animations are being read. */
  private circle: Mark | undefined;

  private group(read: ReadonlyMap<string, string>): void {
    const placed = read.get('transform');
    const by = placed === undefined ? 0 : Number(DOWN.exec(placed)?.[1]);
    if (Number.isNaN(by)) this.defects.push('a g of the motion is placed in a way this check does not read');
    this.open.push({ down: (this.open.at(-1)?.down ?? 0) + (by || 0), marks: [], ways: [], held: [] });
  }

  private mark(read: ReadonlyMap<string, string>, alone: boolean): void {
    const half = read.has('stroke') ? largest(read.get('stroke-width')) / 2 : 0;
    const [x, y, r] = ['cx', 'cy', 'r'].map((key) => largest(read.get(key))) as [number, number, number];
    if (Number.isNaN(x + y + r + half))
      return void this.defects.push('a circle of the motion has no plain number for its place or its size');
    const mark = { x, y, r, half };
    this.open.at(-1)?.marks.push(mark);
    if (!alone) this.circle = mark;
  }

  private animate(read: ReadonlyMap<string, string>): void {
    if (read.get('attributeName') === 'opacity') return;
    const r = read.get('attributeName') === 'r' ? largest(read.get('values')) : NaN;
    if (this.circle && !Number.isNaN(r)) this.circle.r = Math.max(this.circle.r, r);
    else this.defects.push('the motion animates in a way this check does not read');
  }

  private move(read: ReadonlyMap<string, string>): void {
    if (this.circle)
      return void this.defects.push('a circle of the motion moves by itself, which this check does not read');
    const runs = pathRuns(read.get('path') ?? '');
    if (runs) this.open.at(-1)?.ways.push(...runs);
    else this.defects.push('a mark moves along a path this check does not read');
  }

  close(tag: string): void {
    if (tag === 'circle') this.circle = undefined;
    if (tag !== 'g') return;
    const group = this.open.pop();
    if (!group) return;
    if (group.ways.length > 0 && group.held.length > 0)
      this.defects.push('the motion moves a group in a group, which this check does not read');
    (this.open.at(-1)?.held ?? this.trails).push(...trailsOf(group), ...group.held);
  }

  element(tag: string, read: ReadonlyMap<string, string>, alone: boolean): void {
    const unread = [...read.keys()].find((key) => !READ[tag]?.includes(key));
    if (!READ[tag]) this.defects.push(`the motion holds "${tag}", which this check does not read`);
    else if (unread)
      this.defects.push(`a ${tag} of the motion holds "${unread}", which this check does not read`);
    else if (tag === 'g') this.group(read);
    else if (tag === 'circle') this.mark(read, alone);
    else if (tag === 'animate') this.animate(read);
    else this.move(read);
    if (alone && tag === 'g') this.close(tag);
  }
}

/** Every text of the figure a mark of `motion` passes over, nearer than `gap`, and what of it cannot be read. */
export function motionDefects(motion: string, texts: readonly Words[], gap: number): string[] {
  const reader = new MotionReader();
  let end = 0;
  for (const [whole, closing, tag, written, alone] of motion.matchAll(TAG)) {
    end += whole.length;
    const read = new Map([...written!.matchAll(/([\w:-]+)="([^"]*)"/g)].map((a) => [a[1]!, a[2]!]));
    if (closing) reader.close(tag!);
    else reader.element(tag!, read, alone !== '');
  }
  const [unread] = motion.slice(end).split('\n');
  if (unread) reader.defects.push(`this check does not read "${unread}" in the motion`);
  const over = texts.filter((t) =>
    reader.trails.some(({ points, reach }) => {
      const room = reach + gap;
      const near = { x1: t.x1 - room, y1: t.y1 - room, x2: t.x2 + room, y2: t.y2 + room };
      // From the first point to itself too: a mark may stand on a path of one point.
      return points.some((p, i) => enters(points[Math.max(0, i - 1)]!, p, near));
    }),
  );
  return [...reader.defects, ...over.map((t) => `a moving mark passes over "${t.said}"`)];
}
