import type { ReasonCode, Source } from './contract.js';
import { normalizePassage, normalizeTitle, passagePieces, titlePieces } from './normalize.js';
import type { Lookup } from './ports.js';

export interface Reason {
  code: ReasonCode;
  detail: string;
}

/** The titles and the quotes, in their normal forms, that a text holds among those it was read for. */
export interface Held {
  readonly titles: ReadonlySet<string>;
  readonly quotes: ReadonlySet<string>;
}

/** Those of `forms` that `pieces`, one after the other, hold: one pass, of which two pieces are kept at a time. */
function heldBy(pieces: Iterable<string>, forms: readonly string[]): Set<string> {
  const sought = new Set(forms);
  const longest = forms.reduce((length, form) => Math.max(length, form.length), 1);
  const held = new Set<string>();
  let end = '';
  for (const piece of pieces) {
    const read = end + piece;
    for (const form of sought) if (read.includes(form)) held.add(form);
    end = read.slice(-longest);
  }
  return held;
}

/** Reads `text` once for every title and every quote that the sources of an answer look for in it. */
export function readText(text: string, titles: readonly string[], quotes: readonly string[]): Held {
  return {
    titles: heldBy(titlePieces(text), titles.map(normalizeTitle)),
    quotes: heldBy(passagePieces(text), quotes.map(normalizePassage)),
  };
}

/**
 * The reasons to refuse one source, in the order of the table of docs/design/evidence-desk.md §5; `held` is absent when
 * its text cannot be read. `unavailable` is not an input: the use case defers the whole answer before checking.
 */
export function checkSource(
  source: Source,
  lookup: Exclude<Lookup, { kind: 'unavailable' }>,
  held: Held | undefined,
): Reason[] {
  const reasons: Reason[] = [];
  if (lookup.kind === 'unknown') {
    reasons.push({ code: 'DOI_UNKNOWN', detail: `${source.doi} is not registered` });
  } else {
    if (normalizeTitle(source.title) !== normalizeTitle(lookup.title)) {
      reasons.push({ code: 'TITLE_MISMATCH', detail: `registry title: ${lookup.title}` });
    }
    if (lookup.retracted) reasons.push({ code: 'RETRACTED', detail: 'the registry lists a retraction' });
  }
  if (held === undefined) {
    reasons.push({
      code: 'SOURCE_TEXT_MISSING',
      detail: `${source.text} is absent, not a regular file or too large`,
    });
    return reasons;
  }
  if (lookup.kind === 'found' && !held.titles.has(normalizeTitle(lookup.title))) {
    reasons.push({ code: 'TEXT_NOT_OF_DOI', detail: `${source.text} does not contain the registry title` });
  }
  if (!held.quotes.has(normalizePassage(source.quote))) {
    reasons.push({ code: 'QUOTE_ABSENT', detail: `the quote is not in ${source.text}` });
  }
  return reasons;
}
