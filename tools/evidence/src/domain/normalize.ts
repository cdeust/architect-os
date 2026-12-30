// The two normalisations of docs/design/evidence-desk.md §5, made on a text that arrives in chunks: what they give does
// not depend on where the chunks are cut, and no text is held whole.

/** Where the text after its last `>` starts. */
function afterLastTag(chunks: Iterable<string>): number {
  let after = 0;
  let read = 0;
  for (const chunk of chunks) {
    read += chunk.length;
    if (chunk.includes('>')) after = read - chunk.split('>').at(-1)!.length;
  }
  return after;
}

/**
 * Everything but the tags: from a `<` to the next `>`. A `<` that nothing closes is not one; the text is read a first
 * time to its last `>`, so that what follows such a `<` is given as it is read, and never kept until the end tells.
 */
function* withoutTags(read: () => Iterable<string>): Generator<string> {
  const untagged = afterLastTag(read());
  let before = 0;
  let inTag = false;
  for (const chunk of read()) {
    let from = 0;
    for (;;) {
      if (inTag) {
        const end = chunk.indexOf('>', from);
        if (end < 0) break;
        from = end + 1;
      }
      const start = chunk.indexOf('<', from);
      inTag = start >= 0 && before + start < untagged;
      yield chunk.slice(from, inTag ? start : undefined);
      if (!inTag) break;
      from = start + 1;
    }
    before += chunk.length;
  }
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

/** Tags removed, NFKC, lower case, letters and digits only. The text is read twice, from its start each time. */
export function* titleForm(read: () => Iterable<string>): Generator<string> {
  for (const piece of cutBeforeBlanks(withoutTags(read)))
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
    // Every piece but the first starts with the blank it was cut before.
    yield afterBlank ? form.slice(1) : form;
    afterBlank = form.endsWith(' ');
  }
}

export const normalizeTitle = (text: string): string => [...titleForm(() => [text])].join('');
export const normalizePassage = (text: string): string => [...passageForm([text])].join('');

/**
 * Whether the pieces, put end to end, hold `sought`. They are read to their end even once it is found: the end is where a
 * text that changed while it was read is told.
 */
export function holds(pieces: Iterable<string>, sought: string): boolean {
  let found = false;
  let tail: string | undefined;
  for (const piece of pieces) {
    const window = [tail, piece].join('');
    found ||= window.includes(sought);
    // As much as `sought` may have begun; `substring` reads a start before the text as its start.
    tail = window.substring(window.length - sought.length);
  }
  return found;
}
