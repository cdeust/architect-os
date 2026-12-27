import assert from 'node:assert/strict';
import { Then } from '@cucumber/cucumber';
import { responsesText } from '../../src/responses-text.js';
import type { ResponseReceipt } from '../../src/responses-proxy.js';

function fixture(kind: string) {
  let calls = 0;
  const receipts: ResponseReceipt<string>[] = [];
  const model = 'gpt-6.2-sol';
  const message = {
    type: 'message',
    role: 'assistant',
    status: 'completed',
    content: [{ type: 'output_text', text: 'Accepted: 読む.' }],
  };
  const response = {
    id: kind === 'missing id' ? '' : 'resp_real_42',
    model: kind === 'wrong model' ? 'other' : model,
    status: kind === 'failed' || kind === 'incomplete' ? kind : 'completed',
    usage: { input_tokens: 3, output_tokens: 2, total_tokens: kind === 'invalid usage' ? 6 : 5 },
    output:
      kind === 'refusal'
        ? [{ ...message, content: [{ type: 'refusal', refusal: 'refused' }] }]
        : kind === 'tool output'
          ? [{ type: 'function_call', name: 'read' }]
          : kind === 'no text'
            ? [{ type: 'reasoning' }]
            : kind === 'blank text'
              ? [{ ...message, content: [{ type: 'output_text', text: ' ' }] }]
              : [{ type: 'reasoning' }, message],
  };
  const tokens = kind === 'budget exceeded' ? 4 : 5;
  const upstream: typeof fetch = async (url, init) => {
    calls++;
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-host-only');
    assert.deepEqual(JSON.parse(Buffer.from(init!.body as Uint8Array).toString()), {
      model,
      instructions: 'Trusted planning instructions',
      input: [{ role: 'user', content: [{ type: 'input_text', text: 'Draft a plan.' }] }],
      store: false,
      stream: true,
      tools: [],
      reasoning: { effort: 'high' },
    });
    if (kind === 'rate limit') return new Response('limited', { status: 429 });
    const bytes = Buffer.from(
      'data: ' +
        JSON.stringify({ type: 'response.output_text.delta', delta: 'not final' }) +
        '\n\n' +
        (kind === 'truncated stream'
          ? 'data: {'
          : `event: response.${response.status}\ndata: ${JSON.stringify({ type: 'response.' + response.status, response })}\n\n`),
    );
    return new Response(
      new ReadableStream({
        start(s) {
          for (const byte of bytes) s.enqueue(Uint8Array.of(byte));
          s.close();
        },
      }),
      { headers: { 'content-type': 'text/event-stream' } },
    );
  };
  return {
    receipts,
    calls: () => calls,
    answer: () =>
      responsesText(
        {
          model,
          instructions: 'Trusted planning instructions',
          budget: { bytes: 8192, tokens, seconds: 5 },
          access: async () => 'fixture-host-only',
          record: (receipt) => receipts.push(receipt),
          upstream,
        },
        'Draft a plan.',
        'high',
      ),
  };
}

Then('the OpenAI text turn accepts the completed Responses answer and records its actual usage', async () => {
  const f = fixture('completed');
  const answer = await f.answer();
  assert.deepEqual(answer, {
    text: 'Accepted: 読む.',
    model: 'gpt-6.2-sol',
    session_id: 'resp_real_42',
    receipt: { model: 'gpt-6.2-sol', request: 1, terminal: 'completed', inputTokens: 3, outputTokens: 2 },
  });
  assert.deepEqual(f.receipts, [answer.receipt]);
  assert.equal(f.calls(), 1);
  assert.ok(!JSON.stringify(f.receipts).includes('fixture-host-only'));
});

Then('the OpenAI text turn refuses {string} without a second request', async (kind: string) => {
  const f = fixture(kind);
  if (kind === 'budget exceeded') {
    await assert.rejects(f.answer(), { message: 'RESPONSES_BUDGET' });
    assert.deepEqual(f.receipts, [
      { model: 'gpt-6.2-sol', request: 1, terminal: 'completed', inputTokens: 3, outputTokens: 2 },
    ]);
  } else await assert.rejects(f.answer());
  assert.equal(f.calls(), 1);
  assert.equal(f.receipts.length, 1);
  if (['missing id', 'refusal', 'tool output', 'no text', 'blank text'].includes(kind)) {
    assert.equal(f.receipts[0]?.terminal, 'completed');
    assert.equal(f.receipts[0]?.inputTokens, 3);
    assert.equal(f.receipts[0]?.outputTokens, 2);
  }
});
