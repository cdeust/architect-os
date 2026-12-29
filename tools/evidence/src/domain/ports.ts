import type { Question, Rejection, Verified } from './contract.js';
import type { SourceText, Unread } from './reading.js';

/** A `found` always carries a title holding at least one letter or digit. */
export type Lookup =
  | { kind: 'found'; title: string; year: number | null; retracted: boolean }
  | { kind: 'unknown' }
  /** doi.org sends to a host that is not one of the metadata services of its agencies: it is not asked. */
  | { kind: 'elsewhere'; host: string }
  | { kind: 'unavailable'; detail: string };

/** The time of an event, injected. */
export type Clock = () => Date;

export interface Registry {
  lookup(doi: string): Promise<Lookup>;
}

/** A file the host publishes in `out`: a bare name, neither `.` nor `..`. */
export const PUBLISHED_NAME = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/;

/** What `answer` and `sourceText` say of a name that is no plain file. */
export const NOT_A_PLAIN_FILE = 'absent or not a regular file';
/** What they say of a text whose bytes are no longer those of its `sha256`. */
export const CHANGED = 'it changed while it was read';

/** Layout of docs/design/evidence-desk.md §3: the ledger is the host's and authoritative; `out` and `in` are the desk. */
export interface Store {
  /** Ledger asked/<name>.json and out/<name>.question.json; <name> is the identifier, or its fingerprint when it is long. */
  saveQuestion(question: Question): void;
  /** From the ledger only; a ledger that cannot be read makes it throw. */
  question(id: string): Question | undefined;
  /** Sorted. */
  askedIds(): string[];
  /** The identifiers whose <name>.answer.json is in `in`: a valid one, or the fingerprint of one that was asked; sorted. */
  answerIds(): string[];
  /** The raw text of in/<name>.answer.json. */
  answer(id: string): { readonly raw: string } | Unread;
  /** A file of `in` named like the `text` of a source: a regular file, read to its end. */
  sourceText(name: string): SourceText | Unread;
  /** out/<name>.rejected.json; a file that does not parse against the contract reads as absent. */
  rejection(id: string): Rejection | undefined;
  /** out/<name>.rejected.json. */
  saveRejection(rejection: Rejection): void;
  /**
   * Ledger sources/<sha256>.txt for each text (its name in `in`, by its sha256), verified/<name>.json, then removes
   * out/<name>.rejected.json. A text that can no longer be read, or changed since, leaves the record unwritten
   * and is what the call gives back. A ledger that cannot be written makes it throw: that says nothing of the text.
   */
  saveVerified(record: Verified, texts: ReadonlyMap<string, string>): Unread | undefined;
  /** From the ledger only; a ledger that cannot be read makes it throw. */
  verified(id: string): Verified | undefined;
  /** Sorted. */
  verifiedIds(): string[];
  /** A file of `out`; `name` matches PUBLISHED_NAME, else the call throws. */
  publish(name: string, content: string): void;
}
