// The two receipts a merge reads: the gate's (docs/infrastructure.md, "The receipt of the gate"; journal 206, 259) and
// the review's (docs/infrastructure.md, "The receipt of the review"; journal 219). Each subject is rebuilt here alone,
// byte for byte as its signer writes it, and a verified answer counts only when it names the file of the default
// branch, this run and this attempt, and exactly this subject.
import {
  type Fields,
  canonical,
  get,
  isEmpty,
  isInteger,
  isPositive,
  isRecord,
  item,
  same,
} from '#workflow-programs/domain/json.js';
import type { Decide } from '#workflow-programs/domain/ports.js';
import { PostMergeError, demand } from '#workflow-programs/domain/refusal.js';
import { REVIEW_BRANCH, REVIEW_PATH } from '#workflow-programs/domain/review.js';

export const RECEIPT_SIGNER = '.github/workflows/gate-run.yml';
const RECEIPT_REF = 'refs/heads/main';
/** The base a merged pull request must have been judged against (journal 259). */
const RECEIPT_BASE = 'main';
/** The receipt that names the proof of the decisions (journal 430). One of `v1` says nothing of it, and is refused. */
export const RECEIPT_PREDICATE = 'https://github.com/cdeust/architect-os/gate-receipt/v2';
export const RECEIPT_ISSUER = 'https://token.actions.githubusercontent.com';
/** The two verdict jobs of gate-run.yml, the names its job `sign` writes. */
const RECEIPT_JOBS = ['gate-linux', 'gate-macos'] as const;

export const VERDICT_PREDICATE = 'https://github.com/cdeust/architect-os/review-verdict/v1';
const VERDICT_FIELDS = [
  'codex',
  'head_sha',
  'pull_request',
  'repository',
  'run_attempt',
  'run_id',
  'severity',
  'verdict',
];

/**
 * The time of the receipt of the review: it is verified and reported, and the step of its verdict still decides (first
 * time of two, journal 219); the second time sets it. The gate's has no such time left: a merge reads in it what was
 * proved (journals 259 and 430).
 */
export interface ReceiptPolicy {
  readonly reviewRequired: boolean;
}

export const RECEIPT_POLICY: ReceiptPolicy = { reviewRequired: false };

const invocation = (repository: string, run: Fields): string =>
  `https://github.com/${repository}/actions/runs/${String(item(run, 'id'))}/attempts/${String(item(run, 'run_attempt'))}`;

export const gateIdentity = (repository: string): string =>
  `https://github.com/${repository}/${RECEIPT_SIGNER}@${RECEIPT_REF}`;

/**
 * The exact bytes the job `sign` of gate-run.yml writes for this run when both verdict jobs passed. The resolver
 * verifies only the run of a pull request (validateRun), whose base is main.
 */
export function receiptSubject(repository: string, run: Fields): string {
  return canonical({
    repository,
    event: item(run, 'event'),
    base_ref: RECEIPT_BASE,
    head_sha: item(run, 'head_sha'),
    run_id: item(run, 'id'),
    run_attempt: item(run, 'run_attempt'),
    jobs: Object.fromEntries(RECEIPT_JOBS.map((name) => [name, 'success'])),
  });
}

/** What decides at the commit that a gate run proved: each path of `rattle/surface.json`, its mode and its object. */
export interface Proved {
  readonly surface: Fields;
}

const isText = (value: unknown, form: RegExp): boolean => typeof value === 'string' && form.test(value);
const SHA = /^[0-9a-f]{40}$/;
/** What git says of a file or a folder. source: git-scm.com/docs/git-ls-tree, "Output format". */
const ENTRY = /^(?:100644|100755|040000) [0-9a-f]{40}$/;

const isSurface = (value: unknown): value is Fields =>
  isRecord(value) &&
  Object.hasOwn(value, 'rattle') &&
  Object.values(value).every((entry) => isText(entry, ENTRY));

const PROOF_FIELDS = ['commit', 'judge', 'record', 'run_attempt', 'run_id', 'surface'];

/** What the receipt says of the proof, when it is that of the commit the run judged. */
function proofOf(proof: unknown, tested: unknown): Proved | undefined {
  if (!isRecord(proof) || !keysAre(proof, PROOF_FIELDS)) return undefined;
  const { commit, judge, record, run_attempt: attempt, run_id: by, surface } = proof;
  const isWhole =
    isText(commit, SHA) &&
    commit === tested &&
    isText(judge, SHA) &&
    isText(record, /^[0-9a-f]{64}$/) &&
    isPositive(by) &&
    isPositive(attempt);
  return isWhole && isSurface(surface) ? { surface } : undefined;
}

/**
 * What the gate run proved, from the receipt among the answers of the verifier that `rattle/gate_admission` accepts:
 * this kind, this run, attempt and head with two green verdict jobs, signed by the file of the default branch, with the
 * proof of the commit that was judged; else a refusal.
 */
export function provedBy(answers: unknown, repository: string, run: Fields, decide: Decide): Proved {
  demand(Array.isArray(answers) && answers.length > 0, 'no verified receipt');
  const identity = gateIdentity(repository);
  const subject: unknown = JSON.parse(receiptSubject(repository, run));
  for (const answer of answers as unknown[]) {
    const result = isRecord(answer) ? get(answer, 'verificationResult') : undefined;
    const verified = isRecord(result) ? result : {};
    const statement = orEmpty(get(verified, 'statement'));
    const certificate = orEmpty(get(orEmpty(get(verified, 'signature')), 'certificate'));
    const predicate = get(statement, 'predicate');
    const { proof, tested_sha: tested, ...judged } = isRecord(predicate) ? predicate : {};
    const proved = proofOf(proof, tested);
    const said = decide('receipt', {
      this_kind: get(statement, 'predicateType') === RECEIPT_PREDICATE,
      this_run: same(judged, subject),
      this_signer:
        get(certificate, 'subjectAlternativeName') === identity &&
        get(certificate, 'runInvocationURI') === invocation(repository, run),
      proof: proved !== undefined,
    });
    // `accepted_has_all` (rattle/gate_admission/proofs/Properties.antt): an accepted receipt has its proof.
    if (said === 'accepted') return proved as Proved;
  }
  throw new PostMergeError('receipt does not bind this run, attempt, subject and proof');
}

/** Python's `value or {}`. */
const orEmpty = (value: unknown): unknown => (isEmpty(value) ? {} : value);

export const reviewIdentity = (repository: string): string =>
  `https://github.com/${repository}/${REVIEW_PATH}@refs/heads/${REVIEW_BRANCH}`;

/** The exact bytes of the subject the job `attest` of claude-review.yml writes for this run. */
export function reviewSubject(repository: string, run: Fields, head: string, pullRequest: unknown): string {
  return canonical({
    repository,
    pull_request: pullRequest,
    head_sha: head,
    run_id: item(run, 'id'),
    run_attempt: item(run, 'run_attempt'),
  });
}

/** What the review run signed: its verdict, its tally by severity and its count of Codex reviews of the head. */
export interface ReviewReceipt {
  readonly verdict: 'approve' | 'block';
  readonly blocker: number;
  readonly note: number;
  readonly codex: number | null;
}

const count = (value: unknown, top: number): boolean => isInteger(value) && value >= 0 && value <= top;

/** Whether an object has exactly these keys, given sorted. */
const keysAre = (value: Fields, sorted: readonly string[]): boolean =>
  same(Object.keys(value).sort(), sorted);

/** The predicate of one answer of the verifier when it is the receipt of this run and subject, else undefined. */
function receiptOf(
  answer: unknown,
  signer: string,
  where: string,
  subject: Fields,
): ReviewReceipt | undefined {
  const result = isRecord(answer) ? get(answer, 'verificationResult') : undefined;
  const statement = isRecord(result) ? get(result, 'statement') : undefined;
  const signature = isRecord(result) ? get(result, 'signature') : undefined;
  const certificate = isRecord(signature) ? get(signature, 'certificate') : undefined;
  if (!(isRecord(statement) && isRecord(certificate))) return undefined;
  if (
    get(statement, 'predicateType') !== VERDICT_PREDICATE ||
    get(certificate, 'subjectAlternativeName') !== signer ||
    get(certificate, 'runInvocationURI') !== where
  ) {
    return undefined;
  }
  const said = get(statement, 'predicate');
  if (!isRecord(said) || !keysAre(said, VERDICT_FIELDS)) return undefined;
  if (Object.entries(subject).some(([key, value]) => !same(said[key], value))) return undefined;
  const { verdict, severity, codex } = said;
  if (!(
    (verdict === 'approve' || verdict === 'block') &&
    isRecord(severity) &&
    keysAre(severity, ['blocker', 'note']) &&
    // source: the shape of the answer, .github/claude-review/review.schema.json.
    count(severity['blocker'], 20) &&
    count(severity['note'], 3) &&
    (verdict === 'block' || severity['blocker'] === 0) &&
    (codex === null || count(codex, 999))
  )) {
    return undefined;
  }
  return {
    verdict,
    blocker: severity['blocker'] as number,
    note: severity['note'] as number,
    codex: codex as number | null,
  };
}

/** The receipt the review run signed for this pull request and head, among the answers of the verifier; else a refusal. */
export function reviewReceiptOf(
  answers: unknown,
  repository: string,
  run: Fields,
  head: string,
  pullRequest: unknown,
): ReviewReceipt {
  const subject = JSON.parse(reviewSubject(repository, run, head, pullRequest)) as Fields;
  const where = invocation(repository, run);
  if (Array.isArray(answers)) {
    for (const answer of answers as unknown[]) {
      const found = receiptOf(answer, reviewIdentity(repository), where, subject);
      if (found !== undefined) return found;
    }
  }
  throw new PostMergeError('no receipt of the review binds this run, attempt, pull request and head');
}
