// A provider-neutral native review receipt. This is not a review submission or a merge decision.
// The caller must get the route and the complete input part manifest from its trusted approved run,
// and supply answers of the actual attestation verifier for the canonical subject.
import {
  canonical,
  isInteger,
  isPositive,
  isRecord,
  same,
  type Fields,
} from '#workflow-programs/domain/json.js';
import type { AttestationVerifier, Decide } from '#workflow-programs/domain/ports.js';
import { PostMergeError } from '#workflow-programs/domain/refusal.js';
import signers from './native-review-signers.json' with { type: 'json' };

export const NATIVE_REVIEW_PREDICATE = 'https://github.com/cdeust/architect-os/native-review-verdict/v2';
export type NativeProvider = 'openai' | 'google';
interface InputPart {
  readonly part: number;
  readonly input_sha256: string;
  readonly model: string;
}
export interface NativeReviewSubject {
  readonly repository: string;
  readonly pull_request: number;
  readonly head_sha: string;
  readonly run_id: number;
  readonly run_attempt: number;
  readonly provider: NativeProvider;
  readonly policy_sha256: string;
  readonly input_whole: boolean;
  readonly builder_provider: NativeProvider;
  readonly builder_model: string;
  readonly parts: readonly InputPart[];
}
interface NativeReview {
  readonly verdict: 'approve' | 'block';
  readonly blocker: number;
  readonly note: number;
  readonly sessions: readonly string[];
}
const digest = (x: unknown): x is string => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
const model = (x: unknown): x is string => typeof x === 'string' && /^[a-z0-9][a-z0-9._:-]{0,127}$/.test(x);
const sessionId = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(x);
const count = (x: unknown): x is number => isInteger(x) && x >= 0;
const named = (x: Fields, keys: readonly string[]) => same(Object.keys(x).sort(), [...keys].sort());

// Prospective certificate identities (§465). The resolver must stay disconnected until the
// corresponding signers are deployed. Never take the identity from a PR or a model response.
const identities = Object.freeze({ ...signers });
export function nativeReviewIdentity(repository: string, provider: NativeProvider): string {
  return `https://github.com/${repository}/${identities[provider]}`;
}

export function nativeReviewSubject(subject: NativeReviewSubject): string {
  if (
    !isRecord(subject) ||
    !named(subject, [
      'repository',
      'pull_request',
      'head_sha',
      'run_id',
      'run_attempt',
      'provider',
      'policy_sha256',
      'input_whole',
      'builder_provider',
      'builder_model',
      'parts',
    ]) ||
    !(subject.provider === 'openai' || subject.provider === 'google') ||
    !(subject.builder_provider === 'openai' || subject.builder_provider === 'google') ||
    !model(subject.builder_model) ||
    typeof subject.input_whole !== 'boolean' ||
    typeof subject.repository !== 'string' ||
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(subject.repository) ||
    !isPositive(subject.pull_request) ||
    !isPositive(subject.run_id) ||
    !isPositive(subject.run_attempt) ||
    typeof subject.head_sha !== 'string' ||
    !/^[a-f0-9]{40}$/.test(subject.head_sha) ||
    !digest(subject.policy_sha256) ||
    !Array.isArray(subject.parts) ||
    subject.parts.length === 0 ||
    subject.parts.length > 256 ||
    !subject.parts.every(
      (part, index) =>
        isRecord(part) &&
        named(part, ['part', 'input_sha256', 'model']) &&
        part.part === index + 1 &&
        digest(part.input_sha256) &&
        model(part.model) &&
        (subject.builder_provider !== subject.provider || part.model !== subject.builder_model),
    )
  )
    throw new PostMergeError('native review subject invalid');
  return canonical(subject);
}

function proofOf(
  subject: NativeReviewSubject,
  evidence: unknown,
  verdict: unknown,
  severity: unknown,
  decideReview: Decide,
): NativeReview | undefined {
  if (
    !Array.isArray(evidence) ||
    evidence.length !== subject.parts.length ||
    !isRecord(severity) ||
    !named(severity, ['blocker', 'note']) ||
    !count(severity.blocker) ||
    !count(severity.note) ||
    !(verdict === 'approve' || verdict === 'block')
  )
    return undefined;
  let blocker = 0,
    note = 0;
  const sessions: string[] = [];
  const decisions = new Set<string>();
  for (let i = 0; i < evidence.length; i++) {
    const expected = subject.parts[i]!,
      part: unknown = evidence[i];
    if (
      !isRecord(part) ||
      !named(part, [
        'part',
        'input_sha256',
        'model',
        'session_id',
        'terminal',
        'verdict',
        'output_sha256',
        'native_receipt_sha256',
        'blocker',
        'note',
      ]) ||
      part.part !== expected.part ||
      part.input_sha256 !== expected.input_sha256 ||
      part.model !== expected.model ||
      !sessionId(part.session_id) ||
      part.terminal !== 'completed' ||
      (part.verdict !== 'approve' && part.verdict !== 'block') ||
      !digest(part.output_sha256) ||
      !digest(part.native_receipt_sha256) ||
      !count(part.blocker) ||
      !count(part.note)
    )
      return undefined;
    sessions.push(part.session_id);
    decisions.add(
      decideReview('said', {
        valid: true,
        approves: part.verdict === 'approve',
        names_a_blocker: part.blocker > 0,
      }),
    );
    blocker += part.blocker;
    note += part.note;
  }
  // Both signed totals are safe integers. An overflowing sum cannot equal its signed total.
  if (
    new Set(sessions).size !== sessions.length ||
    blocker !== severity.blocker ||
    note !== severity.note ||
    decideReview('verdict', {
      refused: false,
      input_whole: subject.input_whole,
      has_parts: true,
      some_unanswered: decisions.has('none'),
      some_block: decisions.has('blocks'),
    }) !== verdict
  )
    return undefined;
  return { verdict, blocker, note, sessions };
}

/** The actual certificate, exact provider/head/attempt/input and complete native turn evidence are mandatory.
 * The existing gate receipt theorem requires all four of these facts; no unsigned output or fallback is accepted.
 * This reader is deliberately not wired to the existing resolver until a real signer and trusted route have been admitted.
 */
export function nativeReviewReceiptOf(
  answers: unknown,
  subject: NativeReviewSubject,
  decide: Decide,
  decideReview: Decide,
): NativeReview {
  const canonicalSubject = JSON.parse(nativeReviewSubject(subject)) as Fields;
  const signer = nativeReviewIdentity(subject.repository, subject.provider);
  const where = `https://github.com/${subject.repository}/actions/runs/${subject.run_id}/attempts/${subject.run_attempt}`;
  const approved: { proof: NativeReview; predicate: Fields }[] = [];
  const refused = () =>
    new PostMergeError(
      'no unambiguous native receipt binds this provider, run, attempt, PR, head and complete input',
    );
  if (!Array.isArray(answers)) throw refused();
  for (const answer of answers as unknown[]) {
    const result = isRecord(answer) && isRecord(answer.verificationResult) ? answer.verificationResult : {};
    const statement = isRecord(result.statement) ? result.statement : {};
    const signature = isRecord(result.signature) ? result.signature : {};
    const certificate = isRecord(signature.certificate) ? signature.certificate : {};
    const predicate = isRecord(statement.predicate) ? statement.predicate : {};
    const { evidence, verdict, severity, ...bound } = predicate;
    const proof = proofOf(subject, evidence, verdict, severity, decideReview);
    const decision = decide('receipt', {
      this_kind: statement.predicateType === NATIVE_REVIEW_PREDICATE,
      this_run: same(bound, canonicalSubject),
      this_signer: certificate.subjectAlternativeName === signer && certificate.runInvocationURI === where,
      proof: proof !== undefined,
    });
    if (decision === 'accepted') approved.push({ proof: proof!, predicate });
  }
  if (approved.length > 0 && approved.every((receipt) => same(receipt.predicate, approved[0]!.predicate)))
    return approved[0]!.proof;
  throw refused();
}

/** Always ask the attestation verifier for the exact subject, pinned signer and predicate. No legacy or comment path. */
export async function verifyNativeReview(
  subject: NativeReviewSubject,
  verifier: AttestationVerifier,
  decide: Decide,
  decideReview: Decide,
): Promise<NativeReview> {
  const bytes = nativeReviewSubject(subject);
  const answers = await verifier.verify(
    bytes,
    nativeReviewIdentity(subject.repository, subject.provider),
    NATIVE_REVIEW_PREDICATE,
  );
  return nativeReviewReceiptOf(answers, subject, decide, decideReview);
}
