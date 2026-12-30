import assert from 'node:assert/strict';
import { LONGEST_TIMER_SECONDS } from '@architect-os/contracts';
import { createHash } from 'node:crypto';
import { Then } from '@cucumber/cucumber';
import { produceNativeReviewPart } from '../../src/native-pr-review.js';

const digest = (s: string) => createHash('sha256').update(s).digest('hex');

Then('malformed native PR review requests never reach the provider', async () => {
  const prompt = 'one part';
  const valid = { part: 1, input_sha256: digest(prompt), model: 'reviewer', limitSeconds: 1 };
  const unreachable = async (): Promise<never> => assert.fail('invalid input reached the account');
  for (const fields of [
    { part: 0 },
    { part: 1.5 },
    { limitSeconds: 0 },
    { limitSeconds: 1.5 },
    // Beyond the longest timer of Node, which would fire at once.
    { limitSeconds: LONGEST_TIMER_SECONDS + 1 },
    { model: 'invalid model' },
  ]) {
    await assert.rejects(
      produceNativeReviewPart({ ...valid, ...fields }, prompt, {
        account: 'openai-subscription',
        ready: unreachable,
        answer: unreachable,
      }),
      { message: 'NATIVE_REVIEW_INPUT_INVALID' },
    );
  }
});

Then('the native PR review part fixture {string} keeps only observed evidence', async (kind: string) => {
  const prompt = 'trusted policy and bounded input part';
  const expected = {
    part: kind === 'a very large change' ? 100_000 : 1,
    input_sha256: digest(prompt),
    model: 'fixture-model',
    limitSeconds: kind === 'a very large change' ? LONGEST_TIMER_SECONDS : kind === 'lower limits' ? 1 : 10,
  };
  const text = '{"verdict":"approve","summary":"fixture","blockers":[],"notes":[]}';
  let preflight = 0,
    answered = 0;
  const receipt = {
    model: kind === 'different model in both' ? 'different' : expected.model,
    request: kind === 'second request' ? 2 : 1,
    terminal: kind === 'incomplete' ? ('incomplete' as const) : ('completed' as const),
    inputTokens: 7,
    outputTokens: 3,
  };
  const session = {
    account: kind === 'foreign account' ? 'other' : 'openai-subscription',
    ready: async (model: string) => {
      preflight++;
      assert.equal(model, expected.model);
      return kind !== 'account refused';
    },
    answer: async (model: string, input: string, limit: number, effort?: string) => {
      answered++;
      assert.equal(model, expected.model);
      assert.equal(input, prompt);
      assert.equal(limit, expected.limitSeconds);
      assert.equal(effort, 'high');
      return {
        text: kind === 'empty answer' ? '' : kind === 'blank answer' ? ' \n' : text,
        model: kind === 'wrong model' ? 'wrong' : receipt.model,
        session_id:
          kind === 'missing session'
            ? ''
            : kind === 'session prefix'
              ? '!resp_1'
              : kind === 'session suffix'
                ? 'resp_1!'
                : 'resp_fixture_1',
        receipt: kind === 'wrong receipt' ? { ...receipt, model: 'wrong' } : receipt,
      };
    },
  };
  if (['complete', 'lower limits', 'a very large change'].includes(kind)) {
    const evidence = await produceNativeReviewPart(expected, prompt, session);
    assert.deepEqual(evidence, {
      part: expected.part,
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
      {
        message: ['wrong input', 'foreign account', 'account refused'].includes(kind)
          ? 'NATIVE_REVIEW_INPUT_REFUSED'
          : 'NATIVE_REVIEW_RECEIPT_REFUSED',
      },
    );
  assert.equal(preflight, ['wrong input', 'foreign account'].includes(kind) ? 0 : 1);
  assert.equal(answered, ['wrong input', 'foreign account', 'account refused'].includes(kind) ? 0 : 1);
});
