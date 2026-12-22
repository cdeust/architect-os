// What an image draws, read from its own text and never from the function that produced it: its texts, its sheets, and
// the words of each.

/** The text of an element of an image, as a reader reads it: the five escapes of XML undone. */
export const unescaped = (text: string) =>
  text
    .replaceAll('&apos;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');

/** The texts of a role in a piece of an image, in their order: their words and their ink. */
export function textsIn(svg: string, role: string): { words: string; ink: string }[] {
  return [
    ...svg.matchAll(new RegExp(`<text [^>]*data-type-role="${role}"[^>]*fill="([^"]+)">([^<]*)</text>`, 'g')),
  ].map((m) => ({ words: unescaped(m[2]!), ink: m[1]! }));
}

/** A text as the image draws it: its role, its words, its ink, and the point it stands on. */
export interface DrawnText {
  role: string;
  words: string;
  ink: string;
  x: number;
  y: number;
}

export function drawnTexts(svg: string): DrawnText[] {
  return [...svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)].map((m) => {
    const attribute = (name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(m[1]!)?.[1] ?? '';
    return {
      role: attribute('data-type-role'),
      words: unescaped(m[2]!),
      ink: attribute('fill'),
      x: Number(attribute('x')),
      y: Number(attribute('y')),
    };
  });
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The box of a path of straight and quadratic pieces: the least and the greatest of its points, control points included. */
export function boxOf(d: string): Box {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [, command, args] of d.matchAll(/([MLHVQZ])([^MLHVQZ]*)/g)) {
    const numbers =
      args!.trim() === ''
        ? []
        : args!
            .trim()
            .split(/[\s,]+/)
            .map(Number);
    if (command === 'H') xs.push(...numbers);
    else if (command === 'V') ys.push(...numbers);
    else numbers.forEach((n, i) => (i % 2 === 0 ? xs : ys).push(n));
  }
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/**
 * The sheets of a piece of an image, in their order: each path drawn with a hairline or a dashed outline (a shadow has
 * none), its box, its fill and its dash, and the texts that stand inside its box, in the order a reader reads them.
 */
export interface DrawnSheet {
  box: Box;
  fill: string;
  dash: string;
  texts: DrawnText[];
}

export function drawnSheets(piece: string): { sheets: DrawnSheet[]; outside: DrawnText[] } {
  const sheets: DrawnSheet[] = [
    ...piece.matchAll(
      /<path d="([^"]+)" fill="([^"]+)" stroke="[^"]+"(?: stroke-width="[^"]+")?(?: stroke-dasharray="([^"]+)")?\/>/g,
    ),
  ].map((m) => ({ box: boxOf(m[1]!), fill: m[2]!, dash: m[3] ?? '', texts: [] }));
  const outside: DrawnText[] = [];
  for (const t of drawnTexts(piece)) {
    const home = sheets.find(
      ({ box }) => t.x >= box.x && t.x <= box.x + box.w && t.y >= box.y && t.y <= box.y + box.h,
    );
    (home ? home.texts : outside).push(t);
  }
  for (const s of sheets) s.texts.sort((a, b) => a.y - b.y || a.x - b.x);
  return { sheets, outside };
}

/** The roles whose words may run on several lines: a title, a name, a text. */
const RUNS = ['section-title', 'brick-name', 'brick-text'];

/** Texts in the order a reader reads them, a title or a text of several lines read as one. */
export function readingOf(texts: readonly DrawnText[]): string[] {
  const out: string[] = [];
  texts.forEach((t, i) => {
    const joined = RUNS.includes(t.role) && texts[i - 1]?.role === t.role;
    if (joined) out[out.length - 1] += ` ${t.words}`;
    else out.push(`${t.role}: ${t.words}`);
  });
  return out;
}

/** A sentence as the lines of an image give it back: its words, one space between two. */
export const wordsOf = (sentence: string) =>
  sentence
    .split(/\s+/)
    .filter((w) => w !== '')
    .join(' ');
