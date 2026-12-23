import type { ReasonCode } from './contract.js';
import type { Lookup } from './ports.js';

// What the verifier decides, from yes and no alone: what is read, parsed and compared comes in as facts, and nothing
// here reads or writes (docs/design/evidence-desk.md §5, docs/design/journal/427.md).

/** What came of asking the registry about a DOI. */
export interface RegistryFacts {
  /** The address of the DOI is its own, not the one of another record. */
  readonly askable: boolean;
  /** It answered 404. */
  readonly absent: boolean;
  /** It answered 200, with a whole record that holds a title. */
  readonly titled: boolean;
}

export function registryAnswer({ askable, absent, titled }: RegistryFacts): Lookup['kind'] {
  if (!askable || absent) return 'unknown';
  return titled ? 'found' : 'unavailable';
}

/** What an answer is before its sources are looked at. */
export interface AnswerFacts {
  /** It follows the contract. */
  readonly valid: boolean;
  /** The identifier it holds is the one of its file. */
  readonly ownId: boolean;
  /** Its question is in the ledger. */
  readonly asked: boolean;
}

export function answerRefusals({ valid, ownId, asked }: AnswerFacts): ReasonCode[] {
  return named({
    ANSWER_INVALID: !valid,
    ANSWER_ID_MISMATCH: valid && !ownId,
    QUESTION_UNKNOWN: !asked,
  });
}

/** What the registry and the text say of one source. */
export interface SourceFacts {
  /** The registry knows the DOI. */
  readonly known: boolean;
  /** Its title is the one of the source. */
  readonly sameTitle: boolean;
  readonly retracted: boolean;
  /** The text could be read. */
  readonly textRead: boolean;
  /** The text holds the title of the registry. */
  readonly titleHeld: boolean;
  readonly quoteHeld: boolean;
}

/** In the order of the table of docs/design/evidence-desk.md §5. */
export function sourceRefusals(facts: SourceFacts): ReasonCode[] {
  const { known, sameTitle, retracted, textRead, titleHeld, quoteHeld } = facts;
  return named({
    DOI_UNKNOWN: !known,
    TITLE_MISMATCH: known && !sameTitle,
    RETRACTED: known && retracted,
    SOURCE_TEXT_MISSING: !textRead,
    TEXT_NOT_OF_DOI: known && textRead && !titleHeld,
    QUOTE_ABSENT: textRead && !quoteHeld,
  });
}

const named = (refused: Partial<Record<ReasonCode, boolean>>): ReasonCode[] =>
  (Object.keys(refused) as ReasonCode[]).filter((code) => refused[code]);

/** Whether the registry is asked about an answer: `kept` leaves a rejection as it is. */
export function beforeRegistry(facts: {
  /** The answer and its texts are those of the rejection it already has. */
  readonly rejectedAsIs: boolean;
  /** One of `answerRefusals` holds. */
  readonly refused: boolean;
}): 'kept' | 'rejected' | 'asked' {
  if (facts.rejectedAsIs) return 'kept';
  return facts.refused ? 'rejected' : 'asked';
}

/** What becomes of an answer once the registry was asked: the next run takes a deferred one again. */
export function afterRegistry(facts: {
  /** The registry answered about every source. */
  readonly answered: boolean;
  /** Each text read again is the one its hash was taken of. */
  readonly sameTexts: boolean;
  /** No source has a reason to be refused. */
  readonly sound: boolean;
}): 'deferred' | 'rejected' | 'verified' {
  if (!facts.answered || !facts.sameTexts) return 'deferred';
  return facts.sound ? 'verified' : 'rejected';
}
