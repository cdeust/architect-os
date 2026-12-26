import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ROOT, Then } from './helpers.js';

Then('the trusted native review predicate fixture {string} is checked', (kind: string) => {
  const result = spawnSync(
    'python3',
    [
      '-I',
      join(ROOT, 'features/fixtures/native-review-evidence.py'),
      join(ROOT, 'scripts/native-review-evidence.py'),
      kind,
    ],
    { encoding: 'utf8', cwd: ROOT },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, `${kind} OK\nvalidated\n`);
});

import { createHash } from 'node:crypto';
import { produceNativeReviewPart } from '../../packages/sandbox/src/native-pr-review.js';
import { provedIn } from '../../packages/sandbox/src/proved-decisions.js';
import {
  nativeReviewSubject,
  verifyNativeReview,
  nativeReviewIdentity,
  NATIVE_REVIEW_PREDICATE,
  type NativeReviewSubject,
} from '../../tools/workflow-programs/src/domain/native-review-receipt.js';

Then(
  'the OpenAI review producer, independent validator and reader agree on the exact simulated receipt',
  async () => {
    const sha = (text: string) => createHash('sha256').update(text).digest('hex');
    const inputs = ['bounded part one', 'bounded part two'];
    const model = 'fixture-sol';
    const subject: NativeReviewSubject = {
      repository: 'o/r',
      pull_request: 7,
      head_sha: 'a'.repeat(40),
      run_id: 12,
      run_attempt: 1,
      provider: 'openai',
      builder_provider: 'openai',
      builder_model: 'fixture-astra',
      input_whole: true,
      policy_sha256: sha('approved review policy'),
      parts: inputs.map((input, index) => ({ part: index + 1, input_sha256: sha(input), model })),
    };
    let seq = 0;
    const session = {
      account: 'openai-subscription',
      ready: async () => true,
      answer: async () => ({
        text: JSON.stringify({ verdict: 'approve', summary: 'fixture only', blockers: [], notes: [] }),
        session_id: 'resp_fixture_' + ++seq,
        model,
        receipt: { model, request: 1, terminal: 'completed' as const, inputTokens: 3, outputTokens: 2 },
      }),
    };
    const pieces = [];
    for (const part of subject.parts)
      pieces.push(
        await produceNativeReviewPart({ ...part, limitSeconds: 5 }, inputs[part.part - 1]!, session),
      );
    const modulePath = join(ROOT, 'scripts/native-review-evidence.py');
    const python = [
      'import importlib.util, json, sys',
      "spec = importlib.util.spec_from_file_location('evidence', sys.argv[1])",
      'mod = importlib.util.module_from_spec(spec)',
      'spec.loader.exec_module(mod)',
      'data = json.load(sys.stdin)',
      "print(json.dumps(mod.predicate_for(data['subject'], data['pieces'])))",
    ].join('\n');
    const result = spawnSync('python3', ['-I', '-c', python, modulePath], {
      encoding: 'utf8',
      cwd: ROOT,
      input: JSON.stringify({ subject, pieces }),
    });
    assert.equal(result.status, 0, result.stderr);
    const predicate = JSON.parse(result.stdout);
    assert.deepEqual(predicate.severity, { blocker: 0, note: 0 });
    // Simulated verifier: no actual GitHub attestation or model is called.
    const observed = await verifyNativeReview(
      subject,
      {
        verify: async (bytes, identity, kind) => {
          assert.equal(bytes, nativeReviewSubject(subject));
          assert.equal(identity, nativeReviewIdentity('o/r', 'openai'));
          assert.equal(kind, NATIVE_REVIEW_PREDICATE);
          return [
            {
              verificationResult: {
                statement: { predicateType: kind, predicate },
                signature: {
                  certificate: {
                    subjectAlternativeName: identity,
                    runInvocationURI: 'https://github.com/o/r/actions/runs/12/attempts/1',
                  },
                },
              },
            },
          ];
        },
      },
      provedIn('gate_admission'),
      provedIn('pull_review'),
    );
    assert.deepEqual(observed, {
      verdict: 'approve',
      blocker: 0,
      note: 0,
      sessions: ['resp_fixture_1', 'resp_fixture_2'],
    });
  },
);
