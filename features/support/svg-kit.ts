// The drawing vocabulary every generated image of docs/diagrams/ shares (journal §204, §205): Arial widths, the wrap of
// a text into a room, the typography scale, the palette and the look of each mark. The catalogue, the overview and the
// explanations draw with it alone, so the four marks look the same in each, and features/scripts/architecture-loop.py
// and architecture_typography.py read every image with the same rules.

export type Status = 'ready' | 'next' | 'gap' | 'n/a';
export const STATUSES: readonly Status[] = ['ready', 'next', 'gap', 'n/a'];

/**
 * Advance widths of Arial, in thousandths of an em, for the characters 32 to 126, read from the `hmtx` table of the
 * fonts of macOS (/System/Library/Fonts/Supplemental/Arial.ttf, SHA-256 525979822591a344…, and Arial Bold.ttf,
 * d72db21f9242aedd…, on 9 December 2026, through their `cmap` format 4). Any other character counts as one em, the
 * widest advance of the two tables, so a text of letters outside the table is measured wider than it draws. A renderer
 * that substitutes a wider family than Arial draws past the room, and no scenario can say it.
 */
const ARIAL =
  '278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584';
const ARIAL_BOLD =
  '278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584';
const ADVANCE = { regular: ARIAL.split(',').map(Number), bold: ARIAL_BOLD.split(',').map(Number) };

/** The width of `text` in units of the image, drawn in Arial at `size`. */
export function textWidth(text: string, size: number, bold = false): number {
  const table = bold ? ADVANCE.bold : ADVANCE.regular;
  let total = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    total += code >= 32 && code <= 126 ? table[code - 32]! : 1000;
  }
  return (total * size) / 1000;
}

/** The typography of every image: one family on the root, one size per role (features/scripts/architecture_typography.py). */
export const SIZE = {
  'diagram-title': 32,
  'section-title': 25,
  'brick-name': 20,
  'brick-text': 17,
  badge: 17,
  legend: 17,
} as const;
export type Role = keyof typeof SIZE;

/** Wrap `text` in lines no wider than `room`, words kept whole; undefined when a word alone is wider. */
export function wrap(text: string, room: number, size: number, bold = false): string[] | undefined {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter((w) => w !== '')) {
    if (textWidth(word, size, bold) > room) return undefined;
    const candidate = line === '' ? word : `${line} ${word}`;
    if (textWidth(candidate, size, bold) <= room) line = candidate;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line !== '') lines.push(line);
  return lines;
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** The palette: grey for the host, amber for isolated work, blue for GitHub, violet for the model provider. */
export const COLOUR = {
  ink: '#1f2328',
  muted: '#57606a',
  line: '#d0d7de',
  wash: '#f6f8fa',
  clay: '#c15f3c',
  clayWash: '#fbeee8',
  dark: '#1f2328',
  white: '#ffffff',
  column: '#f3f1ec',
  ready: '#1a7f37',
  readyWash: '#dafbe1',
  next: '#0969da',
  nextWash: '#ddf4ff',
  gap: '#9a6700',
  gapWash: '#fff8c5',
  na: '#6e7781',
  naWash: '#eaeef2',
  beyond: '#8250df',
  beyondWash: '#fbefff',
  hostWash: '#eef1f4',
  isolatedWash: '#fdf3e1',
  isolated: '#bf8700',
  githubWash: '#e7f0fb',
  github: '#0969da',
  providerWash: '#f2ecfb',
  provider: '#8250df',
} as const;

export interface Look {
  stroke: string;
  wash: string;
  dash: string | undefined;
  width: string;
}

export const LOOK: Record<Status, Look> = {
  ready: { stroke: COLOUR.ready, wash: COLOUR.readyWash, dash: undefined, width: '1.5' },
  next: { stroke: COLOUR.next, wash: COLOUR.nextWash, dash: '5 4', width: '1.5' },
  gap: { stroke: COLOUR.gap, wash: COLOUR.gapWash, dash: '2 3', width: '1.5' },
  'n/a': { stroke: COLOUR.na, wash: COLOUR.naWash, dash: undefined, width: '1' },
};

export function text(
  x: number,
  y: number,
  role: Role,
  content: string,
  extra: { fill?: string; weight?: boolean; anchor?: 'middle' | 'end'; id?: string } = {},
): string {
  const attributes = [
    extra.id ? `id="${extra.id}"` : '',
    `x="${x}"`,
    `y="${y}"`,
    `data-type-role="${role}"`,
    `font-size="${SIZE[role]}"`,
    extra.weight ? 'font-weight="600"' : '',
    extra.anchor ? `text-anchor="${extra.anchor}"` : '',
    `fill="${extra.fill ?? COLOUR.ink}"`,
  ].filter((a) => a !== '');
  return `<text ${attributes.join(' ')}>${escapeXml(content)}</text>`;
}

export function rect(
  x: number,
  y: number,
  w: number,
  h: number,
  look: Record<string, string | undefined>,
): string {
  const attributes = Object.entries(look)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}="${v}"`);
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${attributes.join(' ')}/>`;
}

export function line(x1: number, y1: number, x2: number, y2: number, stroke: string = COLOUR.line): string {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}"/>`;
}

/** The width a badge of `label` takes. */
export function badgeWidth(label: string): number {
  return Math.ceil(textWidth(label, SIZE.badge, true)) + 20;
}

/** A badge: its pill and its word, starting at x; returns its lines and its width. */
export function badge(
  x: number,
  y: number,
  label: string,
  stroke: string,
  wash: string,
): { lines: string[]; width: number } {
  const width = badgeWidth(label);
  return {
    lines: [
      rect(x, y + 12, width, 26, { rx: '13', fill: wash, stroke }),
      text(x + width / 2, y + 31, 'badge', label, { fill: stroke, weight: true, anchor: 'middle' }),
    ],
    width,
  };
}

/** The word of a mark on its badge: `gap` with its ids, any other status as it is. */
export function badgeLabel(brick: { status: Status; gap: readonly string[] }): string {
  return brick.status === 'gap' ? `gap ${brick.gap.join(' ')}` : brick.status;
}

/** The arrowheads every image may reference: `a` in ink, `h` in clay (an operator's act), `r` in the colour of a gap. */
export const MARKERS = [
  `<marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${COLOUR.ink}"/></marker>`,
  `<marker id="h" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${COLOUR.clay}"/></marker>`,
  `<marker id="r" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${COLOUR.gap}"/></marker>`,
];

/** The head of an image: its root, the typography comment the checks read first, its title, its description. */
export function svgHead(width: number, height: number, title: string, desc: string): string[] {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="t d" font-family="Arial">`,
    '<!--',
    'Typography (SVG units)',
    'family = Arial',
    ...Object.entries(SIZE).map(([role, size]) => `${role} = ${size}`),
    '-->',
    `<title id="t">${escapeXml(title)}</title>`,
    `<desc id="d">${escapeXml(desc)}</desc>`,
    '<defs>',
    ...MARKERS,
    '</defs>',
    rect(0.5, 0.5, width - 1, height - 1, { rx: '10', fill: COLOUR.white, stroke: COLOUR.line }),
  ];
}

/** Words whose count changes with every pull request: no image states one (docs/readme-facts.json holds them). */
export const MOVING_COUNT = /\b\d[\d,.]*\s+(scenarios?|mutants?|tests?|commits?|files?|lines?|sections?)\b/i;
export const COMMIT_HASH = /\b[0-9a-f]{7,40}\b/;
