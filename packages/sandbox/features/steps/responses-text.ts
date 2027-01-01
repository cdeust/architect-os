import { codexModels } from '@architect-os/contracts';
import assert from 'node:assert/strict';
import { Then } from '@cucumber/cucumber';
import { CutRequest } from '../../src/model-call.js';
import { FailedAnswer, readTextReply, responsesText, textFields } from '../../src/responses-text.js';
import { ZodError } from 'zod';
import type { ResponseReceipt } from '../../src/responses-proxy.js';

const [, SOL] = codexModels;

Then('the input counter drops the reasoning field when planning specifies no effort', () => {
  const request = textFields(SOL, 'trusted', 'counted');
  assert.equal(Object.hasOwn(request, 'reasoning'), false);
  assert.deepEqual(request.input, [{ role: 'user', content: [{ type: 'input_text', text: 'counted' }] }]);
});

function fixture(kind: string) {
  let calls = 0;
  let signal: AbortSignal | undefined;
  const receipts: ResponseReceipt<string>[] = [];
  const model = SOL;
  const message = {
    type: 'message',
    role: 'assistant',
    status: 'completed',
    content: [{ type: 'output_text', text: 'Accepted: 読む.' }],
  };
  const response = {
    id:
      kind === 'missing id'
        ? ''
        : kind === 'id prefix'
          ? '!resp_1'
          : kind === 'id suffix'
            ? 'resp_1!'
            : 'resp_real_42',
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
              : kind === 'empty content'
                ? [message, { ...message, content: [] }]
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
          access: async (accessSignal) => {
            signal = accessSignal;
            return 'fixture-host-only';
          },
          record: (receipt) => receipts.push(receipt),
          upstream,
        },
        'Draft a plan.',
        'high',
      ),
    revoked: () => signal?.aborted,
  };
}

Then('the text reader accepts only one complete UTF-8 reply for the metered model', () => {
  const receipt: ResponseReceipt<string> = {
    model: SOL,
    request: 1,
    terminal: 'completed',
    inputTokens: 3,
    outputTokens: 2,
  };
  const message = {
    type: 'message',
    role: 'assistant',
    status: 'completed',
    content: [
      { type: 'output_text', text: 'one ' },
      { type: 'output_text', text: '二' },
    ],
  };
  const event = 'event: response.completed\n';
  const data =
    'data: ' +
    JSON.stringify({
      type: 'response.completed',
      response: { model: receipt.model, id: 'resp_test', status: 'completed', output: [message] },
    }) +
    '\n\n';
  const read = (stream: string, facts = receipt) => readTextReply(Buffer.from(stream), facts);
  const extension = 'event: extension\n' + data + 'data: opaque\n\n';
  assert.deepEqual(read(extension + data), {
    text: 'one 二',
    session_id: 'resp_test',
    model: receipt.model,
    receipt,
  });
  const refused = { message: 'OPENAI_TEXT_REPLY' };
  assert.throws(() => read(event + 'data: {\n\n' + data), refused);
  assert.throws(() => read(event + data + data), refused);
  assert.throws(() => read('data: opaque\n\n'), refused);
  assert.throws(() => read(data, { ...receipt, model: 'another' }), {
    message: 'RESPONSES_MODEL',
    received: SOL,
  });
  assert.throws(() => read(data, { ...receipt, terminal: 'incomplete' }), refused);
  const invalid = Buffer.concat([Buffer.from([0xff]), Buffer.from(data)]);
  assert.throws(() => readTextReply(invalid, receipt), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' });
});

Then('the OpenAI text turn accepts the completed Responses answer and records its actual usage', async () => {
  const f = fixture('completed');
  const answer = await f.answer();
  assert.deepEqual(answer, {
    text: 'Accepted: 読む.',
    model: SOL,
    session_id: 'resp_real_42',
    receipt: { model: SOL, request: 1, terminal: 'completed', inputTokens: 3, outputTokens: 2 },
  });
  assert.deepEqual(f.receipts, [answer.receipt]);
  assert.equal(f.calls(), 1);
  assert.equal(f.revoked(), true);
  assert.ok(!JSON.stringify(f.receipts).includes('fixture-host-only'));
});

Then('the OpenAI text turn refuses {string} without a second request', async (kind: string) => {
  const f = fixture(kind);
  if (kind === 'budget exceeded') {
    await assert.rejects(f.answer(), { message: 'RESPONSES_BUDGET' });
    assert.deepEqual(f.receipts, [
      { model: SOL, request: 1, terminal: 'completed', inputTokens: 3, outputTokens: 2 },
    ]);
  } else if (['no text', 'blank text', 'failed', 'incomplete'].includes(kind)) {
    await assert.rejects(f.answer(), { message: 'OPENAI_TEXT_REPLY' });
  } else if (
    ['refusal', 'tool output', 'missing id', 'id prefix', 'id suffix', 'empty content'].includes(kind)
  ) {
    await assert.rejects(f.answer(), ZodError);
  } else {
    const messages: Record<string, string> = {
      'wrong model': 'RESPONSES_MODEL',
      'truncated stream': 'MODEL_REQUEST_CUT',
    };
    const message = messages[kind] ?? 'RESPONSES_STREAM';
    await assert.rejects(f.answer(), { message });
  }
  assert.equal(f.calls(), 1);
  assert.equal(f.revoked(), true);
  assert.equal(f.receipts.length, 1);
  if (['missing id', 'refusal', 'tool output', 'no text', 'blank text'].includes(kind)) {
    assert.equal(f.receipts[0]?.terminal, 'completed');
    assert.equal(f.receipts[0]?.inputTokens, 3);
    assert.equal(f.receipts[0]?.outputTokens, 2);
  }
});

/** A text turn whose stream holds these bytes, then closes or loses its connection. */
function streaming(text: string, { lost = false, end = [] as number[] } = {}) {
  const body = new ReadableStream<Uint8Array>({
    start(s) {
      s.enqueue(Buffer.concat([Buffer.from(text), Buffer.from(end)]));
      if (!lost) s.close();
    },
    pull: (s) => s.error(new CutRequest()),
  });
  return responsesText(
    {
      model: SOL,
      instructions: 'Trusted planning instructions',
      budget: { bytes: 8192, seconds: 5 },
      access: async () => 'fixture-host-only',
      record: () => {},
      upstream: async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
    },
    'Draft a plan.',
  );
}
const event = (data: unknown, label?: string) =>
  (label ? `event: ${label}\n` : '') + `data: ${JSON.stringify(data)}\n\n`;
const failed = (error: unknown) =>
  event({ type: 'response.failed', response: { model: SOL, status: 'failed', error } });
const named = event({ type: 'error', code: 'server_error', message: 'private', param: null });
const reason = { code: 'server_error', type: 'api_error' };

Then(
  'a stream that says {string} fails with the reason {string} of the type {string}',
  async (said: string, code: string, type: string) => {
    const streams: Record<string, () => Promise<unknown>> = {
      failed: () => streaming(failed({ code: 'server_error', message: 'private' })),
      'failed with a type': () => streaming(failed(reason)),
      'failed without a reason': () => streaming(failed(null)),
      'failed with a reason of no form': () => streaming(failed({ code: 7 })),
      error: () => streaming(named),
      'error one level down': () => streaming(event({ type: 'error', error: reason })),
      'error without a code': () => streaming(event({ type: 'error', code: null })),
      'error named by its label': () => streaming(event({ error: reason }, 'error')),
      'error that cannot be read': () => streaming('event: error\ndata: {\n\n'),
      'error, then a lost connection': () => streaming(named, { lost: true }),
      'error, then half a character': () => streaming(named, { end: [0xc3] }),
      'error between two opaque events': () => streaming('data: opaque\n\n' + named + 'data: null\n\n'),
    };
    await assert.rejects(streams[said]!(), (error) => {
      assert.ok(error instanceof FailedAnswer);
      assert.equal(error.message, 'OPENAI_TEXT_REPLY');
      assert.deepEqual([error.reason.code ?? 'none', error.reason.type ?? 'none'], [code, type]);
      return true;
    });
  },
);

Then('a stream that says {string} was cut', async (said: string) => {
  const streams: Record<string, string> = {
    nothing: '',
    'an opaque event': event({ type: 'response.created' }),
    'half an event': named.trimEnd(),
  };
  await assert.rejects(streaming(streams[said]!), CutRequest);
});
