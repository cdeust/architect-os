// The two normalisations of docs/design/evidence-desk.md §5, made on a text that arrives in chunks: what they give does
// not depend on where the chunks are cut, and no text is held whole.

/** Everything but the tags: from a `<` to the next `>`. A `<` that nothing closes is not one. */
function* withoutTags(chunks: Iterable<string>): Generator<string> {
  let open: string[] = [];
  for (const chunk of chunks) {
    let rest = chunk;
    for (;;) {
      if (open.length > 0) {
        const end = rest.indexOf('>');
        if (end < 0) break;
        open = [];
        rest = rest.slice(end + 1);
      }
      const start = rest.indexOf('<');
      if (start < 0) break;
      yield rest.slice(0, start);
      open = ['<'];
      rest = rest.slice(start + 1);
    }
    if (open.length > 0) open.push(rest);
    else yield rest;
  }
  yield* open;
}

/**
 * The same text cut before blanks only. Neither the normal form nor the lower case of a character depends on what stands
 * beyond a blank, so each piece may be changed alone.
 */
function* cutBeforeBlanks(chunks: Iterable<string>): Generator<string> {
  let kept: string[] = [];
  for (const chunk of chunks) {
    const cut = Math.max(chunk.lastIndexOf(' '), chunk.lastIndexOf('\n'));
    if (cut >= 0) {
      yield [...kept, chunk.slice(0, cut)].join('');
      kept = [];
    }
    kept.push(chunk.slice(Math.max(cut, 0)));
  }
  yield kept.join('');
}

/** Tags removed, NFKC, lower case, letters and digits only. */
export function* titleForm(chunks: Iterable<string>): Generator<string> {
  for (const piece of cutBeforeBlanks(withoutTags(chunks)))
    yield piece
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, '');
}

/** NFKC, every run of blanks reduced to one space, even one two pieces share; the case is kept. */
export function* passageForm(chunks: Iterable<string>): Generator<string> {
  let afterBlank = false;
  for (const piece of cutBeforeBlanks(chunks)) {
    const form = piece.normalize('NFKC').replace(/\s+/g, ' ');
    yield afterBlank && form.startsWith(' ') ? form.slice(1) : form;
    if (form !== '') afterBlank = form.endsWith(' ');
  }
}

export const normalizeTitle = (text: string): string => [...titleForm([text])].join('');
export const normalizePassage = (text: string): string => [...passageForm([text])].join('');

/**
 * Whether the pieces, put end to end, hold `sought`. They are read to their end even once it is found: the end is where a
 * text that changed while it was read is told.
 */
export function holds(pieces: Iterable<string>, sought: string): boolean {
  let found = false;
  let tail = '';
  for (const piece of pieces) {
    const window = tail + piece;
    found ||= window.includes(sought);
    tail = window.slice(Math.max(0, window.length - sought.length + 1));
  }
  return found;
}
