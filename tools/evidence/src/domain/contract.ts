import {
  EVIDENCE_ID,
  EVIDENCE_REASON_CODES,
  EVIDENCE_TEXT_NAME,
  EvidenceAnswerAloneSchema,
  EvidenceClaimAloneSchema,
  EvidenceNotFoundSchema,
  EvidenceQuestionSchema,
  EvidenceRejectionSchema,
  EvidenceSourceSchema,
  EvidenceVerifiedSchema,
  type EvidenceAnswer,
  type EvidenceQuestion,
  type EvidenceReasonCode,
  type EvidenceRejection,
  type EvidenceSource,
  type EvidenceVerified,
} from '@architect-os/contracts';

// The contracts of docs/design/evidence-desk.md §4 live in packages/contracts; the domain names them and parses with them.

export const IDENTIFIER = EVIDENCE_ID;
export const SOURCE_TEXT_NAME = EVIDENCE_TEXT_NAME;
export const REASON_CODES = EVIDENCE_REASON_CODES;
export const QuestionSchema = EvidenceQuestionSchema;
export const VerifiedSchema = EvidenceVerifiedSchema;
export type ReasonCode = EvidenceReasonCode;
export type Question = EvidenceQuestion;
export type Source = EvidenceSource;
export type Answer = EvidenceAnswer;
export type Verified = EvidenceVerified;
export type Rejection = EvidenceRejection;

export type Parsed<T> = { ok: true; value: T } | { ok: false; issues: string };

type Json = { ok: true; value: unknown } | { ok: false; value: undefined; issues: string };

/** `undefined` is not JSON: String(undefined) does not parse. */
function parseJson(raw: string | undefined): Json {
  try {
    return { ok: true, value: JSON.parse(String(raw)) };
  } catch {
    return { ok: false, value: undefined, issues: '$ is not JSON' };
  }
}

interface Issue {
  readonly path: readonly PropertyKey[];
  readonly message: string;
}

interface Schema {
  safeParse(value: unknown): { readonly error?: { readonly issues: readonly Issue[] } | undefined };
}

/**
 * Issues as text: one line for those that differ by a rank in a list alone, with the path of the first (`$` is the root),
 * the message and how many follow it. The text is never longer than what its author wrote needs, however long the list.
 */
export function issuesText(issues: Iterable<Issue>): string {
  const lines = new Map<string, { first: string; more: number }>();
  for (const { path, message } of issues) {
    const kind = JSON.stringify([path.map((key) => (typeof key === 'number' ? 0 : key)), message]);
    const line = lines.get(kind);
    if (line === undefined) lines.set(kind, { first: `${['$', ...path].join('.')} ${message}`, more: 0 });
    else line.more += 1;
  }
  return [...lines.values()]
    .map(({ first, more }) => (more === 0 ? first : `${first} (and ${more} more like it)`))
    .join('\n');
}

/**
 * The issues of an answer, its elements parsed one after the other. One parse of the whole answer holds every issue at
 * once: 600 bytes of memory for one byte of a list of `{}`, and an overflow of the stack at 100,000 of them (measured on
 * 23 December 2026, zod 4.6.7).
 */
function* answerIssues(answer: unknown): Generator<Issue> {
  const listOf = (owner: unknown, key: string): readonly unknown[] => {
    const list = (owner as Readonly<Record<string, unknown>> | null)?.[key];
    return Array.isArray(list) ? list : [];
  };
  const under = (at: readonly PropertyKey[], schema: Schema, value: unknown): Issue[] =>
    (schema.safeParse(value).error?.issues ?? []).map(({ path, message }) => ({
      path: [...at, ...path],
      message,
    }));
  yield* under([], EvidenceAnswerAloneSchema, answer);
  for (const [claimRank, claim] of listOf(answer, 'claims').entries()) {
    const at = ['claims', claimRank];
    yield* under(at, EvidenceClaimAloneSchema, claim);
    for (const [sourceRank, source] of listOf(claim, 'sources').entries())
      yield* under([...at, 'sources', sourceRank], EvidenceSourceSchema, source);
  }
  for (const [rank, missing] of listOf(answer, 'not_found').entries())
    yield* under(['not_found', rank], EvidenceNotFoundSchema, missing);
}

/** The answer, or the issues as text. */
export function parseAnswer(raw: string): Parsed<Answer> {
  const json = parseJson(raw);
  if (!json.ok) return { ok: false, issues: json.issues };
  const issues = issuesText(answerIssues(json.value));
  return issues === '' ? { ok: true, value: json.value as Answer } : { ok: false, issues };
}

/** A rejection the host wrote and Science may have altered: a text that is absent, not JSON or off contract reads as absent. */
export function parseRejection(raw: string | undefined): Rejection | undefined {
  return EvidenceRejectionSchema.safeParse(parseJson(raw).value).data;
}
