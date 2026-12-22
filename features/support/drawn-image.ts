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

/**
 * The sheets of a piece of an image, in their order: each rectangle drawn with an outline (a shadow has none) that holds
 * a text, its box, its colours and its dash, and the texts that stand inside it, in the order a reader reads them.
 */
export interface DrawnSheet {
  box: Box;
  fill: string;
  stroke: string;
  dash: string;
  texts: DrawnText[];
}

/** The rectangles of a piece of an image that have an outline, in their order. */
export function outlinesOf(piece: string): Omit<DrawnSheet, 'texts'>[] {
  return [...piece.matchAll(/<rect ([^>]*)\/>/g)].flatMap(([, attributes]) => {
    const said = (name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes!)?.[1] ?? '';
    const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((name) => Number(said(name)));
    return said('stroke') === ''
      ? []
      : [
          {
            box: { x: x!, y: y!, w: w!, h: h! },
            fill: said('fill'),
            stroke: said('stroke'),
            dash: said('stroke-dasharray'),
          },
        ];
  });
}

export function drawnSheets(piece: string): { sheets: DrawnSheet[]; outside: DrawnText[] } {
  const drawn: DrawnSheet[] = outlinesOf(piece).map((outline) => ({ ...outline, texts: [] }));
  const outside: DrawnText[] = [];
  for (const t of drawnTexts(piece)) {
    const home = drawn.find(
      ({ box }) => t.x >= box.x && t.x <= box.x + box.w && t.y >= box.y && t.y <= box.y + box.h,
    );
    (home ? home.texts : outside).push(t);
  }
  for (const s of drawn) s.texts.sort((a, b) => a.y - b.y || a.x - b.x);
  return { sheets: drawn.filter((s) => s.texts.length > 0), outside };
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
