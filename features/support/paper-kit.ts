// The paper look of the README's images (journal §258): the light theme of the maquettes the owner chose on
// 16 December 2026 — a cream desk, sheets of paper, a terracotta accent, serif titles, sans text, monospace labels,
// colour only from data, and a quiet motion that a reader who asks for less motion does not see. A view drawn with this
// kit holds only what features/scripts/architecture-loop.py admits: literal colours, presentation attributes, one
// constant style sheet that hides the motion, and SMIL animations of opacity, radius, dash offset and motion along a
// path. Nothing here fetches a font: GitHub serves the images under `default-src 'none'`, and a font embedded in each
// image would weigh on every pull request that regenerates one. Each family is a stack of fonts a reader's system
// holds, and each text is measured at the widest advance of the fonts of its stack, so a text that fits its room in the
// measure fits it in each of those fonts.

import { escapeXml, type Status } from './svg-kit.js';

/**
 * The light tokens of the maquettes (oklch, tasks/maquette-overview/kit.py), as opaque sRGB: a wash is its colour laid
 * over the desk or the sheet at the alpha the maquette gave it, so no element needs an opacity to look the same.
 */
export const PAPER = {
  desk: '#f1eee7',
  sheet: '#f8f7f2',
  chip: '#e6e1d7',
  title: '#261d17',
  text: '#4b4038',
  quiet: '#61554e',
  hair: '#dad5ce',
  rule: '#c2bdb6',
  shadow: '#e2ddd6',
  accent: '#cf6e39',
  accentInk: '#a53e00',
  accentWash: '#eddccf',
  operatorWash: '#efe4d9',
  host: '#61554e',
  isolated: '#006a66',
  isolatedWash: '#dee4dd',
  isolatedSheet: '#e4ebe7',
  github: '#006894',
  githubWash: '#dee3e0',
  githubSheet: '#e4ebeb',
  provider: '#674f8d',
  providerWash: '#e8e3e1',
  repository: '#4f5f32',
  repositoryWash: '#e4e3d9',
  ground: '#e9e6df',
  groundDeep: '#e2ded7',
  ready: '#0a693c',
  readyWash: '#dce6dc',
  next: '#61554e',
  gap: '#845b00',
  gapWash: '#eae4d5',
  na: '#84786f',
  naWash: '#eae7e2',
} as const;

/** A zone of the loop: where a station runs, the colour of its ink and of its sheet. */
export const ZONE = {
  host: { word: 'HOST', ink: PAPER.host, sheet: PAPER.sheet },
  sandbox: { word: 'ISOLATED', ink: PAPER.isolated, sheet: PAPER.isolatedSheet },
  github: { word: 'GITHUB', ink: PAPER.github, sheet: PAPER.githubSheet },
} as const;
export type Zone = keyof typeof ZONE;
export const ZONES = Object.keys(ZONE) as Zone[];

export interface PaperLook {
  stroke: string;
  wash: string;
  dash: string | undefined;
  /** The ink of the word of the mark. */
  word: string;
}

/**
 * The look of each mark: filled when ready, amber for a gap, a dashed outline when next, grey for n/a. The word of a
 * mark is in its colour, but for n/a: its grey reads at 3.29:1 on the grey of its sheet and 3.70:1 on the desk, under
 * the 4.5:1 WCAG asks of text; the word is in the quiet ink (5.52:1 on the grey, 6.21:1 on the desk), the square keeps
 * the grey (journal §270).
 */
export const PAPER_LOOK: Record<Status, PaperLook> = {
  ready: { stroke: PAPER.ready, wash: PAPER.readyWash, dash: undefined, word: PAPER.ready },
  next: { stroke: PAPER.next, wash: PAPER.sheet, dash: '3 2.5', word: PAPER.next },
  gap: { stroke: PAPER.gap, wash: PAPER.gapWash, dash: undefined, word: PAPER.gap },
  'n/a': { stroke: PAPER.na, wash: PAPER.naWash, dash: undefined, word: PAPER.quiet },
};

/**
 * The three families. Each is a stack of fonts that systems hold; the measure of a family is, for each character, the
 * widest advance among the fonts it was read from, so the measure is never narrower than a font of the stack draws.
 * Read on 16 December 2026 from macOS 27 (/System/Library/Fonts/Supplemental and /System/Library/Fonts), through each
 * font's `head`, `hhea`, `cmap` (format 4) and `hmtx` tables, in thousandths of an em, characters 32 to 126:
 * - serif: Georgia.ttf (SHA-256 4f54eb299fccea7f…) and Times New Roman.ttf (f3b4ffff71c2a0c7…), and their Bold
 *   (1cfa9abd55be746c…, 50f5b1f27b7d3462…); Liberation Serif, the font Linux puts for Times New Roman, has its metrics.
 * - sans: Arial.ttf (525979822591a344…) and Arial Bold.ttf (d72db21f9242aedd…), read on 9 December 2026 for the
 *   views of §204; Liberation Sans has its metrics.
 * - mono: Menlo.ttc (f2d400484a6aace6…, every glyph 1233/2048), Courier New.ttf (c886ca3172d8ce91…, 600), the
 *   metrics of DejaVu Sans Mono (Menlo's) and of Liberation Mono (Courier New's); Consolas draws 550. One advance.
 * A font outside these stacks that a renderer substitutes can draw wider than the measure, and no scenario can say it.
 */
const GEORGIA =
  '241,331,412,643,610,817,710,215,375,375,472,643,270,374,270,469,614,430,559,552,565,528,566,502,596,566,312,312,643,643,643,479,929,671,654,642,749,653,599,725,815,390,518,694,604,927,767,744,610,744,702,561,619,756,667,976,710,615,602,375,469,375,643,643,500,504,560,454,574,483,325,509,582,293,292,536,286,881,591,539,571,560,410,432,345,575,497,737,505,492,444,430,375,430,643';
const GEORGIA_BOLD =
  '254,376,510,703,641,879,799,269,447,447,482,703,328,379,328,472,701,490,626,625,649,599,648,554,676,648,367,367,703,703,703,548,967,758,757,715,834,721,671,807,913,446,595,817,686,1023,839,820,701,820,797,649,684,833,762,1126,809,732,689,447,472,447,703,703,500,596,646,531,663,572,393,577,680,354,346,632,344,1016,690,636,658,648,520,513,397,677,567,863,588,562,525,500,388,500,703';
const TIMES =
  '250,333,408,500,500,833,778,180,333,333,500,564,250,333,250,278,500,500,500,500,500,500,500,500,500,500,278,278,564,564,564,444,921,722,667,667,722,611,556,722,722,333,389,722,611,889,722,722,556,722,667,556,611,722,722,944,722,722,611,333,278,333,469,500,333,444,500,444,500,444,333,500,500,278,278,500,278,778,500,500,500,500,333,389,278,500,500,722,500,500,444,480,200,480,541';
const TIMES_BOLD =
  '250,333,555,500,500,1000,833,278,333,333,500,570,250,333,250,278,500,500,500,500,500,500,500,500,500,500,333,333,570,570,570,500,930,722,667,722,722,667,611,778,778,389,500,778,667,944,722,778,611,778,722,556,667,722,722,1000,722,722,667,333,278,333,581,500,333,500,556,444,556,444,333,500,556,278,333,556,278,833,556,500,556,556,444,389,333,556,500,722,500,500,444,394,220,394,520';
const ARIAL =
  '278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584';
const ARIAL_BOLD =
  '278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584';
const MONO_ADVANCE = 603;

const numbers = (table: string) => table.split(',').map(Number);
const widest = (a: string, b: string) => numbers(a).map((v, i) => Math.max(v, numbers(b)[i]!));

/**
 * The characters past 126 a text may hold, with their widest advance in each family and weight (same fonts). A text
 * with any other character is refused: a character the measure does not hold cannot be said to fit.
 */
const EXTRA: Record<string, { serif: [number, number]; sans: [number, number] }> = {
  '·': { serif: [333, 338], sans: [333, 333] },
  '→': { serif: [1000, 1000], sans: [1000, 1000] },
  '’': { serif: [333, 333], sans: [222, 278] },
  '—': { serif: [1000, 1000], sans: [1000, 1000] },
  '–': { serif: [643, 703], sans: [556, 556] },
  '…': { serif: [1000, 1000], sans: [1000, 1000] },
  '§': { serif: [500, 563], sans: [556, 556] },
};

/**
 * The characters past 126 that the monospace stack alone draws, each at its one advance: `▲`, the badge of a brick that
 * holds more than its practice (the catalogue). Read on 17 December 2026 through the `cmap` and `hmtx` tables of the
 * same files: Menlo.ttc maps U+25B2 to glyph 2414 at 1233/2048, Courier New.ttf and Courier New Bold.ttf to glyph 376
 * at 600; Georgia.ttf has no glyph for it, so no serif or sans text may hold it.
 */
const MONO_ONLY = new Set(['▲']);

export const FAMILY = {
  serif: 'Georgia, Times New Roman, serif',
  sans: 'Arial, Liberation Sans, sans-serif',
  mono: 'Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace',
} as const;
export type Family = keyof typeof FAMILY;

const ADVANCES: Record<'serif' | 'sans', [number[], number[]]> = {
  serif: [widest(GEORGIA, TIMES), widest(GEORGIA_BOLD, TIMES_BOLD)],
  sans: [numbers(ARIAL), numbers(ARIAL_BOLD)],
};

/** The scale: each role has one family, one size and one weight; five sizes in all. */
export const TYPE = {
  'diagram-title': { family: 'serif', size: 40, bold: true },
  'section-title': { family: 'serif', size: 24, bold: true },
  'brick-name': { family: 'sans', size: 17, bold: true },
  'brick-text': { family: 'sans', size: 15, bold: false },
  badge: { family: 'mono', size: 12, bold: true },
  legend: { family: 'sans', size: 12, bold: false },
  label: { family: 'mono', size: 12, bold: false },
} as const satisfies Record<string, { family: Family; size: number; bold: boolean }>;
export type PaperRole = keyof typeof TYPE;
export type Scale = Readonly<Record<PaperRole, { family: Family; size: number; bold: boolean }>>;

/**
 * The scale of a view drawn for a phone: 720 units wide, so one unit is 390 / 720 px on a screen of 390 px and the
 * smallest role, 19 units, is read at 10.29 px. The views of TYPE are 1400 to 1600 wide: their 12 units are 3 px there.
 */
export const PORTRAIT: Scale = {
  'diagram-title': { family: 'serif', size: 50, bold: true },
  'section-title': { family: 'serif', size: 32, bold: true },
  'brick-name': { family: 'serif', size: 24, bold: true },
  'brick-text': { family: 'sans', size: 20, bold: false },
  badge: { family: 'mono', size: 19, bold: true },
  legend: { family: 'sans', size: 20, bold: true },
  label: { family: 'mono', size: 19, bold: false },
};

/** The width of `content` drawn in the role's family, size and weight; undefined when it holds a character the measure lacks. */
export function measure(content: string, role: PaperRole, scale: Scale = TYPE): number | undefined {
  const { family, size, bold } = scale[role];
  let total = 0;
  for (const ch of content) {
    const code = ch.codePointAt(0)!;
    if (family === 'mono') {
      if ((code < 32 || code > 126) && !(ch in EXTRA) && !MONO_ONLY.has(ch)) return undefined;
      total += MONO_ADVANCE;
      continue;
    }
    if (code >= 32 && code <= 126) total += ADVANCES[family][bold ? 1 : 0][code - 32]!;
    else if (ch in EXTRA) total += EXTRA[ch]![family][bold ? 1 : 0];
    else return undefined;
  }
  return (total * size) / 1000;
}

/** Wrap `content` in lines no wider than `room`, words kept whole; undefined when a word alone does not fit or cannot be measured. */
export function wrapRole(
  content: string,
  room: number,
  role: PaperRole,
  scale: Scale = TYPE,
): string[] | undefined {
  const lines: string[] = [];
  let line = '';
  for (const word of content.split(/\s+/).filter((w) => w !== '')) {
    const alone = measure(word, role, scale);
    if (alone === undefined || alone > room) return undefined;
    const candidate = line === '' ? word : `${line} ${word}`;
    if (measure(candidate, role, scale)! <= room) line = candidate;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line !== '') lines.push(line);
  return lines;
}

/**
 * The check of a text against its room, for the file that holds it: a text the measure cannot hold is refused by name,
 * never dropped, and a text wider than its room is refused with its width. Each reason goes to `reasons`.
 */
export function fitter(reasons: string[], file: string) {
  return (content: string, role: PaperRole, room: number, where: string): void => {
    const width = measure(content, role);
    if (width === undefined)
      reasons.push(`${file}: ${where} holds a character the measure of its font does not hold`);
    else if (width > room)
      reasons.push(`${file}: ${where} does not fit its room (${Math.ceil(width)} units, ${room} at most)`);
  };
}

/** The length of the accent rule under the title of a lockup, from the left edge of its view, and its dot past its end. */
const ACCENT_RULE = 116;
const ACCENT_DOT = 6;

/**
 * The lockup that opens each paper view, as the maquettes draw it: the kicker in quiet labels, the title, then the
 * accent rule and its dot. Its texts are checked against their room by the view, which knows the file that holds them.
 */
export function lockup(left: number, kicker: string, title: string): string[] {
  const end = left + ACCENT_RULE;
  return [
    say(left, 70, 'label', kicker, { fill: PAPER.quiet }),
    say(left, 124, 'diagram-title', title),
    `<path d="M${left} 146H${end}" fill="none" stroke="${PAPER.accent}" stroke-width="2"/>`,
    `<circle cx="${end + ACCENT_DOT}" cy="146" r="3" fill="${PAPER.accent}"/>`,
  ];
}

/** A text in its role: the family is written only where it is not the root's (sans). */
export function say(
  x: number,
  y: number,
  role: PaperRole,
  content: string,
  extra: { fill?: string; anchor?: 'middle' | 'end'; id?: string; upward?: boolean } = {},
  scale: Scale = TYPE,
): string {
  const { family, size, bold } = scale[role];
  const attributes = [
    extra.id ? `id="${extra.id}"` : '',
    `x="${round(x)}"`,
    `y="${round(y)}"`,
    `data-type-role="${role}"`,
    family === 'sans' ? '' : `font-family="${FAMILY[family]}"`,
    `font-size="${size}"`,
    bold ? 'font-weight="600"' : '',
    extra.anchor ? `text-anchor="${extra.anchor}"` : '',
    extra.upward ? `transform="rotate(-90 ${round(x)} ${round(y)})"` : '',
    `fill="${extra.fill ?? PAPER.title}"`,
  ].filter((a) => a !== '');
  return `<text ${attributes.join(' ')}>${escapeXml(content)}</text>`;
}

/** A number as the image writes it: at most one decimal, no trailing zero. */
export function round(n: number): string {
  return String(Math.round(n * 10) / 10);
}

/** The one style sheet an image may hold: it hides the motion from a reader who asks for less. */
export const MOTION_STYLE = '@media (prefers-reduced-motion:reduce){.motion{display:none}}';

/** The arrowheads of the paper look, open and round, by id: in the accent (`p`) and in the rule (`q`) by default. */
export const PAPER_INKS: Readonly<Record<string, string>> = { p: PAPER.accent, q: PAPER.quiet };

const paperMarker = (id: string, ink: string) =>
  `<marker id="${id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M1 1L9 5L1 9" fill="none" stroke="${ink}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></marker>`;

/**
 * The head of a paper image: its root, the typography comment the checks read first, title, desc, style, the
 * arrowheads of `inks`, desk.
 */
export function paperHead(
  width: number,
  height: number,
  title: string,
  desc: string,
  inks: Readonly<Record<string, string>> = PAPER_INKS,
  scale: Scale = TYPE,
): string[] {
  const families = (['serif', 'mono'] as const).map((f) => `family ${f} = ${FAMILY[f]}`);
  const roles = Object.entries(scale).map(
    ([role, t]) => `${role} = ${t.size}${t.family === 'sans' ? '' : ` ${t.family}`}`,
  );
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="t d" font-family="${FAMILY.sans}">`,
    '<!--',
    'Typography (SVG units)',
    `family = ${FAMILY.sans}`,
    ...families,
    ...roles,
    '-->',
    `<title id="t">${escapeXml(title)}</title>`,
    `<desc id="d">${escapeXml(desc)}</desc>`,
    `<style>${MOTION_STYLE}</style>`,
    '<defs>',
    ...Object.entries(inks).map(([id, ink]) => paperMarker(id, ink)),
    '</defs>',
    `<rect x="0" y="0" width="${width}" height="${height}" fill="${PAPER.desk}"/>`,
  ];
}

/** A path for a rectangle whose four corners each have their own radius (top left, top right, bottom right, bottom left). */
export function sheetPath(
  x: number,
  y: number,
  w: number,
  h: number,
  [tl, tr, br, bl]: readonly [number, number, number, number],
): string {
  const n = round;
  return (
    `M${n(x + tl)} ${n(y)}H${n(x + w - tr)}Q${n(x + w)} ${n(y)} ${n(x + w)} ${n(y + tr)}V${n(y + h - br)}` +
    `Q${n(x + w)} ${n(y + h)} ${n(x + w - br)} ${n(y + h)}H${n(x + bl)}Q${n(x)} ${n(y + h)} ${n(x)} ${n(y + h - bl)}` +
    `V${n(y + tl)}Q${n(x)} ${n(y)} ${n(x + tl)} ${n(y)}Z`
  );
}

/** A sheet of paper: its shadow, a hand's breadth under it, then the sheet in its colour with a hairline. */
export function sheet(
  x: number,
  y: number,
  w: number,
  h: number,
  radii: readonly [number, number, number, number],
  fill: string = PAPER.sheet,
): string[] {
  return [
    `<path d="${sheetPath(x + 2, y + 6, w, h, radii)}" fill="${PAPER.shadow}"/>`,
    `<path d="${sheetPath(x, y, w, h, radii)}" fill="${fill}" stroke="${PAPER.hair}"/>`,
  ];
}

export type Point = readonly [number, number];
export type Cubic = readonly [Point, Point, Point, Point];

/** The cubics of a closed Catmull-Rom spline through `points`: the soft outline of a terrain. */
export function closedCubics(points: readonly Point[], k = 0.5): Cubic[] {
  const n = points.length;
  const cubics: Cubic[] = [];
  for (let i = 0; i < n; i += 1) {
    const p0 = points[(i - 1 + n) % n]!;
    const p1 = points[i]!;
    const p2 = points[(i + 1) % n]!;
    const p3 = points[(i + 2) % n]!;
    const c1: Point = [p1[0] + ((p2[0] - p0[0]) * k) / 3, p1[1] + ((p2[1] - p0[1]) * k) / 3];
    const c2: Point = [p2[0] - ((p3[0] - p1[0]) * k) / 3, p2[1] - ((p3[1] - p1[1]) * k) / 3];
    cubics.push([p1, c1, c2, p2]);
  }
  return cubics;
}

/** A closed Catmull-Rom spline through `points`, as cubic Béziers: the soft outline of a terrain. */
export function smoothClosed(points: readonly Point[], k = 0.5): string {
  const d = closedCubics(points, k)
    .map(
      ([, c1, c2, p2]) =>
        `C${round(c1[0])} ${round(c1[1])} ${round(c2[0])} ${round(c2[1])} ${round(p2[0])} ${round(p2[1])}`,
    )
    .join('');
  return `M${round(points[0]![0])} ${round(points[0]![1])}${d}Z`;
}

/** The point of a cubic at `u`, from 0 to 1. */
export function bezier([p0, c1, c2, p3]: Cubic, u: number): Point {
  const a = [(1 - u) ** 3, 3 * (1 - u) ** 2 * u, 3 * (1 - u) * u * u, u ** 3] as const;
  return [
    a[0] * p0[0] + a[1] * c1[0] + a[2] * c2[0] + a[3] * p3[0],
    a[0] * p0[1] + a[1] * c1[1] + a[2] * c2[1] + a[3] * p3[1],
  ];
}

/**
 * The length of a cubic by its chords at 400 steps, as features/scripts/architecture-loop.py measures a lit path: a
 * length the cubic is never shorter than.
 */
export function cubicLength(cubic: Cubic): number {
  let total = 0;
  let last = cubic[0];
  for (let i = 1; i <= 400; i += 1) {
    const p = bezier(cubic, i / 400);
    total += Math.hypot(p[0] - last[0], p[1] - last[1]);
    last = p;
  }
  return total;
}

/** Points along cubics, `per` to each, the first point of each included: what a check of where a curve runs reads. */
export function along(cubics: readonly Cubic[], per = 48): Point[] {
  return cubics.flatMap((c) => Array.from({ length: per }, (_, i) => bezier(c, i / per)));
}

/** Whether `p` lies inside the polygon `ring` (even-odd rule). */
export function inside(p: Point, ring: readonly Point[]): boolean {
  let within = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) within = !within;
  }
  return within;
}

/** The square of a brick: filled green when ready, amber for a gap, a dashed outline when next. */
export function square(x: number, y: number, status: Status): string {
  const look = PAPER_LOOK[status];
  const fill = status === 'next' ? 'none' : look.stroke;
  return `<rect x="${round(x)}" y="${round(y)}" width="12" height="14" rx="3" fill="${fill}" stroke="${look.stroke}"${look.dash ? ` stroke-dasharray="${look.dash}"` : ''}/>`;
}

/** The marks of the legend: ready, next and gap, each its square and its words; returns the lines and the width. */
export function paperLegend(x: number, y: number): { lines: string[]; width: number } {
  const words: [Status, string][] = [
    ['ready', 'ready, on main with its scenarios'],
    ['next', 'next, on the roadmap'],
    ['gap', 'gap, a practice we lack'],
  ];
  const lines: string[] = [];
  let at = x;
  for (const [status, word] of words) {
    lines.push(square(at, y - 11, status));
    lines.push(say(at + 18, y, 'legend', word, { fill: PAPER.quiet }));
    at += 18 + measure(word, 'legend')! + 28;
  }
  return { lines, width: at - x };
}
