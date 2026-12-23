import type { Decide } from '@architect-os/contracts';
import type { ReasonCode } from './contract.js';
import type { Lookup } from './ports.js';

// What the verifier decides, from yes and no alone: what is read, parsed and compared comes in as facts, and nothing
// here reads or writes (docs/design/evidence-desk.md §5). `rattle/evidence_desk` proves the answers
// (docs/design/journal/427.md); this file has the names of the facts, and which decisions look at a source.

/** What came of asking the registry about a DOI. */
export interface RegistryFacts {
  /** The address of the DOI is its own, not the one of another record. */
  readonly askable: boolean;
  /** It answered 404. */
  readonly absent: boolean;
  /** It answered 200, with a whole record that holds a title. */
  readonly titled: boolean;
}

export const registryAnswer = (decide: Decide, { askable, absent, titled }: RegistryFacts) =>
  decide('lookup', { askable, absent, titled }) as Lookup['kind'];

/** What an answer is before its sources are looked at. */
export interface AnswerFacts {
  /** It follows the contract. */
  readonly valid: boolean;
  /** The identifier it holds is the one of its file. */
  readonly ownId: boolean;
  /** Its question is in the ledger. */
  readonly asked: boolean;
}

export function answerRefusals(decide: Decide, { valid, ownId, asked }: AnswerFacts): ReasonCode[] {
  return refused([decide('identity', { valid, ownId }), decide('question', { asked })]);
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

/** Every reason that holds, in the order of the table of docs/design/evidence-desk.md §5. */
export function sourceRefusals(decide: Decide, facts: SourceFacts): ReasonCode[] {
  const { known, sameTitle, retracted, textRead: read, titleHeld, quoteHeld } = facts;
  return refused([
    decide('title', { known, sameTitle }),
    decide('retraction', { known, retracted }),
    decide('text', { read, known, titleHeld }),
    decide('quote', { read, quoteHeld }),
  ]);
}

const refused = (reasons: readonly string[]) => reasons.filter((reason) => reason !== 'none') as ReasonCode[];

/** What is known of an answer before its sources are looked at. */
export interface BeforeFacts {
  /** The answer and its texts are those of the rejection it already has. */
  readonly rejectedAsIs: boolean;
  /** One of `answerRefusals` holds. */
  readonly refused: boolean;
}

/** Whether the registry is asked about an answer: `kept` leaves a rejection as it is. */
export const beforeRegistry = (decide: Decide, { rejectedAsIs, refused }: BeforeFacts) =>
  decide('step', { rejectedAsIs, refused }) as 'kept' | 'rejected' | 'asked';

/** What is known of an answer once its sources were looked at. */
export interface AfterFacts {
  /** The registry answered about every source. */
  readonly answered: boolean;
  /** Each text read again is the one its hash was taken of. */
  readonly sameTexts: boolean;
  /** No source has a reason to be refused. */
  readonly sound: boolean;
}

/** What becomes of an answer once the registry was asked: the next run takes a deferred one again. */
export const afterRegistry = (decide: Decide, { answered, sameTexts, sound }: AfterFacts) =>
  decide('verdict', { answered, sameTexts, sound }) as 'deferred' | 'rejected' | 'verified';
