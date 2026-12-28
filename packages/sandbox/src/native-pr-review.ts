// Review of one input part through the native host text session. No tool, candidate execution or publisher.
// The trusted input writer must supply the exact manifest; the future signer validates the raw answer independently.
import { createHash } from 'node:crypto';
import { MODEL_NAME } from '@architect-os/contracts';
import { provedIn } from './proved-decisions.js';
import type { subscriptionReviewSession } from './sbx-planning.js';

type NativeSession = Pick<ReturnType<typeof subscriptionReviewSession>, 'account' | 'ready' | 'answer'>;
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

export interface ReviewPartInput {
  readonly part: number;
  readonly input_sha256: string;
  readonly model: string;
  readonly limitSeconds: number;
}

/** The input is the exact bounded text sent to the model, including the main policy and complete part data. */
export async function produceNativeReviewPart(
  expected: ReviewPartInput,
  input: string,
  session: NativeSession,
) {
  const decide = provedIn('planning_route');
  if (
    !Number.isSafeInteger(expected.part) ||
    expected.part < 1 ||
    expected.part > 256 ||
    !Number.isSafeInteger(expected.limitSeconds) ||
    expected.limitSeconds < 1 ||
    expected.limitSeconds > 7200 ||
    !MODEL_NAME.test(expected.model)
  )
    throw Error('NATIVE_REVIEW_INPUT_INVALID');
  const selected =
    decide('selection', {
      configured: session.account === 'openai-subscription',
      billingMatches: true,
      routeMatches: sha(input) === expected.input_sha256,
    }) === 'selected';
  const accountReady = selected && (await session.ready(expected.model, expected.limitSeconds));
  if (decide('admission', { selected, accountReady }) !== 'admitted')
    throw Error('NATIVE_REVIEW_INPUT_REFUSED');
  const response = await session.answer(expected.model, input, expected.limitSeconds, 'high');
  if (
    decide('answer', {
      modelMatches: response.model === expected.model && response.receipt.model === response.model,
      sessionObserved:
        /^resp_[a-zA-Z0-9_-]{1,200}$/.test(response.session_id) &&
        response.receipt.request === 1 &&
        response.receipt.terminal === 'completed',
      textPresent: Boolean(response.text.trim()),
    }) !== 'accepted'
  )
    throw Error('NATIVE_REVIEW_RECEIPT_REFUSED');
  // The signer must check output against the trusted review.schema.json and derive the verdict with pull_review.
  // Raw JSON is private until that validation. Usage remains the provider observation, including unknown values.
  return {
    part: expected.part,
    input_sha256: expected.input_sha256,
    provider: 'openai' as const,
    model: response.model,
    session_id: response.session_id,
    terminal: response.receipt.terminal,
    output_sha256: sha(response.text),
    native_receipt_sha256: sha(JSON.stringify(response.receipt)),
    output: response.text,
    native_receipt: response.receipt,
  };
}
