// The two normalisations of docs/design/evidence-desk.md §5. A text is normalised by pieces: a replacement over a whole
// text keeps every match of it, and 64 MiB of plain text already took more than the 1.5 GiB of heap it was given
// (measured on 23 December 2026, Node 26.11.1).

/**
 * The size of a piece, in UTF-16 units: that of a read of a file stream of Node (`highWaterMark`,
 * https://nodejs.org/api/fs.html#fscreatereadstreampath-options). It bounds no text.
 */
const PIECE = 65_536;

/**
 * `parts`, joined then cut again into pieces of `size` to twice `size` units. A piece starts with an ASCII character or
 * an ideograph: neither composes with what is before it, so the forms of two pieces, one after the other, are the form of
 * both (Unicode Standard Annex #15, "Stable Code Points" and the concatenation of normalised strings,
 * https://www.unicode.org/reports/tr15/). A run of `size` units without such a character is cut where it stands.
 */
function* cut(parts: Iterable<string>, size: number): Generator<string> {
  let waiting = '';
  for (const part of parts) {
    for (let rest = part; rest !== ''; rest = rest.slice(size)) {
      waiting += rest.slice(0, size);
      if (waiting.length > size) {
        const start = waiting.slice(size).search(/[\0-\x7F\p{Unified_Ideograph}]/u);
        const end = size + Math.max(0, start);
        yield waiting.slice(0, end);
        waiting = waiting.slice(end);
      }
    }
  }
  yield waiting;
}

/** What is outside the tags. A tag goes from a `<` to the next `>`; a `<` that nothing closes is a character. */
function* untagged(text: string): Generator<string> {
  let from = 0;
  for (;;) {
    const open = text.indexOf('<', from);
    const close = open === -1 ? open : text.indexOf('>', open);
    if (close === -1) break;
    yield text.slice(from, open);
    from = close + 1;
  }
  yield text.slice(from);
}

/**
 * Tags removed, NFKC, lower case, letters and digits only. The two lower cases of sigma are one: which of them a capital
 * gives depends on the letters after it.
 */
export function* titlePieces(text: string, size = PIECE): Generator<string> {
  for (const piece of cut(untagged(text), size)) {
    yield piece
      .normalize('NFKC')
      .toLowerCase()
      .replaceAll('ς', 'σ')
      .replace(/[^\p{L}\p{N}]/gu, '');
  }
}

/** NFKC, every run of blanks reduced to one space, across two pieces too; the case is kept. */
export function* passagePieces(text: string, size = PIECE): Generator<string> {
  let blank = false;
  for (const piece of cut([text], size)) {
    const form = piece.normalize('NFKC').replace(/\s+/g, ' ');
    yield blank ? form.replace(/^ /, '') : form;
    blank = form.endsWith(' ');
  }
}

export const normalizeTitle = (text: string): string => [...titlePieces(text)].join('');
export const normalizePassage = (text: string): string => [...passagePieces(text)].join('');
