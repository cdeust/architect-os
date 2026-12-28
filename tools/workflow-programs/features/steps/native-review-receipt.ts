import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decisionsOf } from '../../src/infrastructure/decision-table.js';
import {
  nativeReviewIdentity,
  nativeReviewReceiptOf,
  nativeReviewSubject,
  verifyNativeReview,
  type NativeReviewSubject,
} from '../../src/domain/native-review-receipt.js';
import { decide } from './fixtures.js';
import { Then } from './support.js';
const decideReview = decisionsOf(() =>
  readFileSync(new URL('../../../../rattle/tables/pull_review.tsv', import.meta.url), 'utf8'),
);

const predicateTypeV2 = 'https://github.com/cdeust/architect-os/native-review-verdict/v2';

function subjectFor(kind: string): NativeReviewSubject {
  return {
    repository: 'o/r',
    pull_request: 7,
    head_sha: '1'.repeat(40),
    run_id: 12,
    run_attempt: 1,
    provider: kind === 'gemini' ? 'google' : 'openai',
    policy_sha256: '2'.repeat(64),
    input_whole: kind !== 'cut approval' && kind !== 'cut block',
    builder_provider: kind === 'gemini' ? 'google' : 'openai',
    builder_model: kind === 'same builder' ? 'fixture-reviewer' : 'fixture-builder',
    parts: [
      { part: 1, input_sha256: '3'.repeat(64), model: 'fixture-reviewer' },
      { part: 2, input_sha256: '4'.repeat(64), model: 'fixture-reviewer' },
    ],
  };
}

function manifest(length: number) {
  const first = subjectFor('approve').parts[0]!;
  return Array.from({ length }, (_, index) => ({ ...first, part: index + 1 }));
}

Then('the native review subject rejects malformed identifiers and manifests before verification', () => {
  const subject = subjectFor('approve');
  const [first, second] = subject.parts;
  const reject = (candidate: unknown) =>
    assert.throws(
      () => nativeReviewSubject(candidate as NativeReviewSubject),
      /native review subject invalid/,
    );
  reject(null);
  for (const fields of [
    { extra: true },
    { provider: 'unapproved' },
    { builder_provider: 'unapproved' },
    { builder_model: [subject.builder_model] },
    { builder_model: '!model' },
    { builder_model: 'model!' },
    { input_whole: 'false' },
    { repository: '!o/r' },
    { repository: 'o/r!' },
    { repository: [subject.repository] },
    { pull_request: 0 },
    { run_id: 0 },
    { run_attempt: 0 },
    { head_sha: 'x' + subject.head_sha },
    { head_sha: subject.head_sha + 'x' },
    { head_sha: [subject.head_sha] },
    { policy_sha256: 'x' + subject.policy_sha256 },
    { policy_sha256: subject.policy_sha256 + 'x' },
    { policy_sha256: [subject.policy_sha256] },
    { parts: null },
    { parts: [] },
    { parts: manifest(257) },
  ])
    reject({ ...subject, ...fields });
  for (const part of [
    null,
    { ...second, extra: true },
    { ...second, part: 1 },
    { ...second, input_sha256: 'truncated' },
    { ...second, model: '' },
    { ...second, model: subject.builder_model },
  ])
    reject({ ...subject, parts: [first, part] });
});

Then('a native review binds all 256 ordered input parts to the approved cross-provider route', () => {
  const subject: NativeReviewSubject = {
    ...subjectFor('same builder'),
    repository: 'approved-owner/project.test',
    builder_provider: 'google',
    parts: manifest(256),
  };
  assert.deepEqual(JSON.parse(nativeReviewSubject(subject)), subject);
});

function evidenceFor(subject: NativeReviewSubject) {
  return subject.parts.map((part, index) => ({
    ...part,
    session_id: 'session-' + index,
    terminal: 'completed',
    verdict: 'approve',
    output_sha256: '5'.repeat(64),
    native_receipt_sha256: '6'.repeat(64),
    blocker: 0,
    note: 1,
  }));
}

function certificateFor(subject: NativeReviewSubject) {
  return {
    subjectAlternativeName: nativeReviewIdentity(subject.repository, subject.provider),
    runInvocationURI: 'https://github.com/o/r/actions/runs/12/attempts/1',
  };
}

Then('the native review reader refuses malformed verifier answers, parts and counts', () => {
  const subject = subjectFor('approve');
  const evidence = evidenceFor(subject);
  const first = evidence[0]!,
    last = evidence[1]!;
  const severity = { blocker: 0, note: 2 };
  const reject = (answers: unknown) =>
    assert.throws(
      () => nativeReviewReceiptOf(answers, subject, decide, decideReview),
      /no unambiguous native receipt/,
    );
  const rejectProof = (parts: unknown, counts: unknown) => {
    const predicate = { ...subject, evidence: parts, severity: counts, verdict: 'approve' };
    const statement = { predicateType: predicateTypeV2, predicate };
    reject([{ verificationResult: { statement, signature: { certificate: certificateFor(subject) } } }]);
  };
  reject(null);
  reject([]);
  reject([null, { verificationResult: null }]);
  rejectProof(null, severity);
  rejectProof({ ...evidence, length: evidence.length }, severity);
  rejectProof(evidence, null);
  rejectProof(evidence, { ...severity, extra: 0 });
  for (const part of [
    null,
    { ...last, extra: 0 },
    { ...last, session_id: ['session-1'] },
    { ...last, session_id: '!session-1' },
    { ...last, session_id: 'session-1!' },
    { ...last, output_sha256: 'invalid' },
    { ...last, native_receipt_sha256: [last.native_receipt_sha256] },
  ])
    rejectProof([first, part], severity);
  // Even matching totals cannot legalize invalid counts. Offsetting parts cannot hide one either.
  for (const field of ['blocker', 'note']) {
    for (const value of [-1, 0.5]) {
      rejectProof(
        [
          { ...first, [field]: value },
          { ...last, [field]: 0 },
        ],
        { ...severity, [field]: value },
      );
      rejectProof(
        [
          { ...first, [field]: value },
          { ...last, [field]: 1 - value },
        ],
        { ...severity, [field]: 1 },
      );
    }
    rejectProof(
      [
        { ...first, [field]: Number.MAX_SAFE_INTEGER },
        { ...last, [field]: 1 },
      ],
      { ...severity, [field]: Number.MAX_SAFE_INTEGER + 1 },
    );
  }
});

Then('the native review receipt fixture {string} is decided without a fallback', async (kind: string) => {
  const subject = subjectFor(kind);
  if (kind === 'same builder') {
    assert.throws(() => nativeReviewSubject(subject), /native review subject invalid/);
    return;
  }
  const evidence = evidenceFor(subject);
  const predicate = {
    ...structuredClone(subject),
    evidence,
    verdict: ['block', 'cut block', 'declared block'].includes(kind) ? 'block' : 'approve',
    severity: { blocker: kind === 'block' ? 1 : 0, note: 2 },
  };
  if (kind === 'block') evidence[0]!.blocker = 1;
  if (kind === 'declared block') evidence[0]!.verdict = 'block';
  const certificate = certificateFor(subject);
  const statement = { predicateType: predicateTypeV2, predicate };
  if (kind === 'invalid part verdict') {
    evidence[0]!.verdict = 'unknown';
    predicate.verdict = 'block';
  }
  if (kind === 'unknown verdict') predicate.verdict = 'none';
  if (kind === 'wrong blocker tally') predicate.severity.blocker = 1;
  if (kind === 'wrong part number') evidence[1]!.part = 1;
  if (kind === 'foreign provider') predicate.provider = 'google';
  if (kind === 'wrong head') predicate.head_sha = '9'.repeat(40);
  if (kind === 'wrong pr') predicate.pull_request = 8;
  if (kind === 'wrong attempt')
    certificate.runInvocationURI = 'https://github.com/o/r/actions/runs/12/attempts/2';
  if (kind === 'wrong signer')
    certificate.subjectAlternativeName =
      'https://github.com/o/r/.github/workflows/claude-review.yml@refs/heads/main';
  if (kind === 'wrong kind')
    statement.predicateType = 'https://github.com/cdeust/architect-os/review-verdict/v1';
  if (kind === 'incomplete') evidence[0]!.terminal = 'incomplete';
  if (kind === 'wrong model') evidence[0]!.model = 'another-model';
  if (kind === 'duplicate session') evidence[0]!.session_id = evidence[1]!.session_id;
  if (kind === 'missing part') {
    evidence.pop();
    predicate.severity.note = 1;
  }
  if (kind === 'wrong input') evidence[0]!.input_sha256 = 'a'.repeat(64);
  if (kind === 'wrong tally') predicate.severity.note = 1;
  if (kind === 'unobserved receipt') evidence[0]!.native_receipt_sha256 = '';
  if (kind === 'wrong policy') predicate.policy_sha256 = 'b'.repeat(64);
  if (kind === 'approve with blocker') {
    evidence[0]!.blocker = 1;
    predicate.severity.blocker = 1;
  }
  const answer = { verificationResult: { statement, signature: { certificate } } };
  const valid = ['approve', 'block', 'gemini', 'cut block', 'declared block'].includes(kind);
  if (valid)
    assert.deepEqual(
      await verifyNativeReview(
        subject,
        {
          verify: async (bytes, identity, predicateType) => {
            assert.equal(bytes, nativeReviewSubject(subject));
            const file = subject.provider === 'openai' ? 'openai-review.yml' : 'gemini-review.yml';
            assert.equal(
              identity,
              `https://github.com/${subject.repository}/.github/workflows/${file}@refs/heads/main`,
            );
            assert.equal(predicateType, predicateTypeV2);
            return [answer];
          },
        },
        decide,
        decideReview,
      ),
      {
        verdict: ['block', 'cut block', 'declared block'].includes(kind) ? 'block' : 'approve',
        blocker: kind === 'block' ? 1 : 0,
        note: 2,
        sessions: ['session-0', 'session-1'],
      },
    );
  else if (kind === 'conflicting receipt') {
    const other = structuredClone(answer);
    other.verificationResult.statement.predicate.evidence[0]!.output_sha256 = 'f'.repeat(64);
    assert.throws(
      () => nativeReviewReceiptOf([answer, other], subject, decide, decideReview),
      /no unambiguous native receipt/,
    );
  } else if (kind === 'unanswered part' || kind === 'unknown verdict') {
    // The policy can withhold an answer. Neither an approval nor a signed 'none' is then admissible.
    assert.throws(
      () =>
        nativeReviewReceiptOf([answer], subject, decide, (decision, facts) =>
          decision === 'said' ? 'none' : decideReview(decision, facts),
        ),
      /no unambiguous native receipt/,
    );
  } else if (kind === 'verifier refusal') {
    await assert.rejects(
      verifyNativeReview(
        subject,
        {
          verify: async () => {
            throw Error('signature verification refused');
          },
        },
        decide,
        decideReview,
      ),
      /signature verification refused/,
    );
  } else
    assert.throws(
      () =>
        nativeReviewReceiptOf(
          kind === 'no signature' ? [{ statement }] : [answer],
          subject,
          decide,
          decideReview,
        ),
      /no unambiguous native receipt/,
    );
});
