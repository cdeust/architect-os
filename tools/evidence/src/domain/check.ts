import type { ReasonCode, Source } from './contract.js';
import { holds, normalizePassage, normalizeTitle, passageForm, titleForm } from './normalize.js';
import type { Lookup } from './ports.js';
import { attempt, type SourceText, type Unread } from './reading.js';

export interface Reason {
  code: ReasonCode;
  detail: string;
}

/**
 * The reasons to refuse one source, in the order of the table of docs/design/evidence-desk.md §5. `unavailable` is not
 * an input: the use case defers the whole answer before checking.
 */
export function checkSource(
  source: Source,
  lookup: Exclude<Lookup, { kind: 'unavailable' }>,
  text: SourceText | Unread,
): Reason[] {
  const reasons: Reason[] = [];
  if (lookup.kind === 'unknown') {
    reasons.push({ code: 'DOI_UNKNOWN', detail: `${source.doi} is not registered` });
  } else if (lookup.kind === 'elsewhere') {
    reasons.push({
      code: 'DOI_HOST_UNKNOWN',
      detail: `doi.org sends ${source.doi} to ${lookup.host}, which is no known metadata service`,
    });
  } else {
    if (normalizeTitle(source.title) !== normalizeTitle(lookup.title)) {
      reasons.push({ code: 'TITLE_MISMATCH', detail: `registry title: ${lookup.title}` });
    }
    if (lookup.retracted) reasons.push({ code: 'RETRACTED', detail: 'the registry lists a retraction' });
  }
  const held =
    'unread' in text
      ? text
      : attempt(() => ({
          title:
            lookup.kind !== 'found' ||
            holds(
              titleForm(() => text.chunks()),
              normalizeTitle(lookup.title),
            ),
          quote: holds(passageForm(text.chunks()), normalizePassage(source.quote)),
        }));
  if ('unread' in held) {
    reasons.push({ code: 'SOURCE_TEXT_MISSING', detail: `${source.text} cannot be read: ${held.unread}` });
    return reasons;
  }
  if (!held.title) {
    reasons.push({ code: 'TEXT_NOT_OF_DOI', detail: `${source.text} does not contain the registry title` });
  }
  if (!held.quote) {
    reasons.push({ code: 'QUOTE_ABSENT', detail: `the quote is not in ${source.text}` });
  }
  return reasons;
}
