import type { Decide } from '@architect-os/contracts';
import type { ReasonCode, Source } from './contract.js';
import { sourceRefusals } from './decide.js';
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

/** The end of what was read, as long as the longest of `forms`: one that goes on in the next piece starts in it. */
export function endOf(read: string, forms: readonly string[]): string {
  return read.slice(-forms.reduce((longest, form) => Math.max(longest, form.length), 1));
}

/**
 * Those of `forms` that `pieces`, one after the other, hold: one pass, that keeps the last piece and the end of the one
 * before.
 */
function heldBy(pieces: Iterable<string>, forms: readonly string[]): Set<string> {
  const sought = new Set(forms);
  const held = new Set<string>();
  let read: string | undefined;
  for (const piece of pieces) {
    read = read === undefined ? piece : endOf(read, forms) + piece;
    for (const form of sought) if (read.includes(form)) held.add(form);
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
 * The reasons to refuse one source; `held` is absent when its text cannot be read. `unavailable` is not an input: the
 * use case defers the whole answer before checking.
 */
export function checkSource(
  decide: Decide,
  source: Source,
  lookup: Exclude<Lookup, { kind: 'unavailable' }>,
  held: Held | undefined,
): Reason[] {
  // What the registry gave of a DOI it knows; nothing of one it does not.
  const { title: registered, retracted } = lookup as Partial<Extract<Lookup, { kind: 'found' }>>;
  const title = registered === undefined ? undefined : normalizeTitle(registered);
  const details: Partial<Record<ReasonCode, string>> = {
    DOI_UNKNOWN: `${source.doi} is not registered`,
    TITLE_MISMATCH: `registry title: ${registered}`,
    RETRACTED: 'the registry lists a retraction',
    SOURCE_TEXT_MISSING: `${source.text} is absent, not a regular file or too large`,
    TEXT_NOT_OF_DOI: `${source.text} does not contain the registry title`,
    QUOTE_ABSENT: `the quote is not in ${source.text}`,
  };
  return sourceRefusals(decide, {
    known: lookup.kind === 'found',
    sameTitle: normalizeTitle(source.title) === title,
    retracted: retracted === true,
    textRead: held !== undefined,
    // The set holds texts alone: a title the registry did not give is never in it.
    titleHeld: held?.titles.has(title as string) === true,
    quoteHeld: held?.quotes.has(normalizePassage(source.quote)) === true,
  }).map((code) => ({ code, detail: details[code] as string }));
}
