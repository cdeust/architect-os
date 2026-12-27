import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decisionsOf } from '../../src/infrastructure/decision-table.js';
import {
  nativeReviewIdentity,
  nativeReviewReceiptOf,
  nativeReviewSubject,
  verifyNativeReview,
  NATIVE_REVIEW_PREDICATE,
  type NativeReviewSubject,
} from '../../src/domain/native-review-receipt.js';
import { decide } from './fixtures.js';
import { Then } from './support.js';
const decideReview = decisionsOf(() =>
  readFileSync(new URL('../../../../rattle/tables/pull_review.tsv', import.meta.url), 'utf8'),
);

Then('the native review receipt fixture {string} is decided without a fallback', async (kind: string) => {
  const subject: NativeReviewSubject = {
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
  if (kind === 'same builder') {
    assert.throws(() => nativeReviewSubject(subject), /native review subject invalid/);
    return;
  }
  const binding = JSON.parse(nativeReviewSubject(subject));
  const evidence = subject.parts.map((part, index) => ({
    ...part,
    session_id: 'session-' + index,
    terminal: 'completed',
    verdict: 'approve',
    output_sha256: '5'.repeat(64),
    native_receipt_sha256: '6'.repeat(64),
    blocker: 0,
    note: 1,
  }));
  const predicate = {
    ...binding,
    evidence,
    verdict: ['block', 'cut block', 'declared block'].includes(kind) ? 'block' : 'approve',
    severity: { blocker: kind === 'block' ? 1 : 0, note: 2 },
  };
  if (kind === 'block') evidence[0]!.blocker = 1;
  if (kind === 'declared block') evidence[0]!.verdict = 'block';
  const certificate = {
    subjectAlternativeName: nativeReviewIdentity(subject.repository, subject.provider),
    runInvocationURI: 'https://github.com/o/r/actions/runs/12/attempts/1',
  };
  let statement = { predicateType: NATIVE_REVIEW_PREDICATE, predicate };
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
  if (kind === 'missing part') evidence.pop();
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
            assert.equal(predicateType, NATIVE_REVIEW_PREDICATE);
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
    other.verificationResult.statement.predicate.evidence[0].output_sha256 = 'f'.repeat(64);
    assert.throws(
      () => nativeReviewReceiptOf([answer, other], subject, decide, decideReview),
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
