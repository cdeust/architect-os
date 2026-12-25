// The plane geometry of the reading of a figure: boxes, segments and the paths an SVG writes in absolute M, L, H, V, Q, C
// and Z. figure-check.ts asks it what touches a text at rest, motion-check.ts what a moving mark passes over.

export interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}
export type Point = readonly [number, number];
export const touch = (a: Box, b: Box, gap: number) =>
  a.x1 < b.x2 + gap && b.x1 < a.x2 + gap && a.y1 < b.y2 + gap && b.y1 < a.y2 + gap;

export const boxOf = (points: readonly Point[]): Box => ({
  x1: Math.min(...points.map((p) => p[0])),
  y1: Math.min(...points.map((p) => p[1])),
  x2: Math.max(...points.map((p) => p[0])),
  y2: Math.max(...points.map((p) => p[1])),
});

/** Whether the segment from `a` to `b` enters `box` (Liang-Barsky). */
export function enters(a: Point, b: Point, box: Box): boolean {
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
export function pathRuns(d: string): Point[][] | undefined {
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
