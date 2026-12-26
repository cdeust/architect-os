import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Then } from '@cucumber/cucumber';
import { produceNativeReviewPart } from '../../src/native-pr-review.js';

const digest = (s: string) => createHash('sha256').update(s).digest('hex');
Then('the native PR review part fixture {string} keeps only observed evidence', async (kind: string) => {
  const prompt = 'trusted policy and bounded input part';
  const expected = { part: 1, input_sha256: digest(prompt), model: 'fixture-model', limitSeconds: 10 };
  const text = '{"verdict":"approve","summary":"fixture","blockers":[],"notes":[]}';
  let preflight = 0,
    answered = 0;
  const receipt = {
    model: expected.model,
    request: 1,
    terminal: 'completed' as const,
    inputTokens: 7,
    outputTokens: 3,
  };
  const session = {
    account: kind === 'foreign account' ? 'other' : 'openai-subscription',
    ready: async (model: string, limit: number) => {
      preflight++;
      assert.equal(model, expected.model);
      assert.equal(limit, 10);
      return kind !== 'account refused';
    },
    answer: async (model: string, input: string, limit: number, effort?: string) => {
      answered++;
      assert.equal(model, expected.model);
      assert.equal(input, prompt);
      assert.equal(limit, 10);
      assert.equal(effort, 'high');
      return {
        text: kind === 'empty answer' ? '' : text,
        model: kind === 'wrong model' ? 'wrong' : expected.model,
        session_id: kind === 'missing session' ? '' : 'resp_fixture_1',
        receipt: kind === 'wrong receipt' ? { ...receipt, model: 'wrong' } : receipt,
      };
    },
  };
  if (kind === 'complete') {
    const evidence = await produceNativeReviewPart(expected, prompt, session);
    assert.deepEqual(evidence, {
      part: 1,
      input_sha256: expected.input_sha256,
      provider: 'openai',
      model: expected.model,
      session_id: 'resp_fixture_1',
      terminal: 'completed',
      output_sha256: digest(text),
      native_receipt_sha256: digest(JSON.stringify(receipt)),
      output: text,
      native_receipt: receipt,
    });
  } else
    await assert.rejects(
      produceNativeReviewPart(expected, kind === 'wrong input' ? 'other' : prompt, session),
      /NATIVE_REVIEW_(INPUT_REFUSED|RECEIPT_REFUSED)/,
    );
  assert.equal(preflight, ['wrong input', 'foreign account'].includes(kind) ? 0 : 1);
  assert.equal(answered, ['wrong input', 'foreign account', 'account refused'].includes(kind) ? 0 : 1);
});
