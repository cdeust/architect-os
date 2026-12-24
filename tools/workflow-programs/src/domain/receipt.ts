// The two receipts a merge reads: the gate's (docs/infrastructure.md, "The receipt of the gate"; journal 206, 259) and
// the review's (docs/infrastructure.md, "The receipt of the review"; journal 219). Each subject is rebuilt here alone,
// byte for byte as its signer writes it, and a verified answer counts only when it names the file of the default
// branch, this run and this attempt, and exactly this subject. The subject of the gate's holds what GitHub says of the
// run and nothing else, so that the receipt of any run is found; what the run judged is in the predicate beside it.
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
/** The receipt that names the pull request that the run judged, and the proof of the decisions (journals 430 and 445). */
export const RECEIPT_PREDICATE = 'https://github.com/cdeust/architect-os/gate-receipt/v3';
/** The one before it, which names no pull request: the gate that has it runs again. */
export const OLD_PREDICATE = 'https://github.com/cdeust/architect-os/gate-receipt/v2';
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

/** What GitHub says of a run, which its receipt is about. */
const subjectOf = (repository: string, run: Fields): Fields => ({
  repository,
  event: item(run, 'event'),
  head_sha: item(run, 'head_sha'),
  run_id: item(run, 'id'),
  run_attempt: item(run, 'run_attempt'),
});

/** The exact bytes the job `sign` of gate-run.yml writes for this run, whatever it judged and came to. */
export const receiptSubject = (repository: string, run: Fields): string =>
  canonical(subjectOf(repository, run));

/** Those it wrote before for a run on a merge into main whose two verdict jobs passed. */
export const oldSubject = (repository: string, run: Fields): string =>
  canonical({
    ...subjectOf(repository, run),
    base_ref: RECEIPT_BASE,
    jobs: Object.fromEntries(RECEIPT_JOBS.map((name) => [name, 'success'])),
  });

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

/** What the receipt of a gate run says. */
export interface GateReceipt {
  /** The pull request that the run judged. */
  readonly named: number | undefined;
  /** What it proved, when a merge can rest on it. */
  readonly proved: Proved | undefined;
}

/**
 * The receipt of the run among the answers of the verifier, as `rattle/gate_admission` reads each: of this kind, for this
 * run, attempt and head, signed by the file of the default branch; else a refusal. A merge rests on it when both verdict
 * jobs of a merge into main passed, with the proof of the commit that was judged.
 */
export function readReceipt(answers: unknown, repository: string, run: Fields, decide: Decide): GateReceipt {
  demand(Array.isArray(answers) && answers.length > 0, 'no verified receipt');
  const subject = subjectOf(repository, run);
  let read: GateReceipt | undefined;
  for (const answer of answers as unknown[]) {
    const result = isRecord(answer) ? get(answer, 'verificationResult') : undefined;
    const verified = isRecord(result) ? result : {};
    const statement = orEmpty(get(verified, 'statement'));
    const certificate = orEmpty(get(orEmpty(get(verified, 'signature')), 'certificate'));
    const predicate = get(statement, 'predicate');
    const said = isRecord(predicate) ? predicate : {};
    const { proof, tested_sha: tested, base_ref: base, jobs, pull_request: number, ...judged } = said;
    const proved = proofOf(proof, tested);
    const worth = decide('receipt', {
      this_kind: get(statement, 'predicateType') === RECEIPT_PREDICATE,
      this_run: same(judged, subject),
      this_signer:
        get(certificate, 'subjectAlternativeName') === gateIdentity(repository) &&
        get(certificate, 'runInvocationURI') === invocation(repository, run),
      green: isRecord(jobs) && RECEIPT_JOBS.every((name) => get(jobs, name) === 'success'),
      into_main: base === RECEIPT_BASE,
      proof: proved !== undefined,
    });
    if (worth === 'passed_over') continue;
    const named = isPositive(number) ? number : undefined;
    if (worth === 'accepted') return { named, proved };
    read = { named, proved: undefined };
  }
  if (read === undefined) throw new PostMergeError('receipt does not bind this run and attempt');
  return read;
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

const count = (value: unknown): boolean => isInteger(value) && value >= 0;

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
    count(severity['blocker']) &&
    count(severity['note']) &&
    (verdict === 'block' || severity['blocker'] === 0) &&
    (codex === null || count(codex))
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
