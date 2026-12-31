import assert from 'node:assert/strict';
import { codexModels } from '@architect-os/contracts';
import {
  conversation,
  finalText,
  refuses,
  readTurn,
  type AnswerItem,
  type ModelAnswer,
  type TurnFields,
} from '../../src/responses-conversation.js';
import type { ResponseReceipt } from '../../src/responses-proxy.js';
import { Then } from './helpers.js';
import {
  calls,
  InMemoryResponsesHost,
  responsesHostContract,
  says,
  thinks,
  type Reply,
} from './responses-host.js';

const [ASTRA] = codexModels;
/** The rules of the session come first in every request. */
const rules = { role: 'developer', content: [{ type: 'input_text', text: 'Rules' }] };
const fields = { model: ASTRA, tools: ['tool'], reasoning: { effort: 'high' } };

function talk(replies: Reply[], ...sizes: [size?: (fields: TurnFields) => number, max?: number]) {
  const host = new InMemoryResponsesHost(replies, ...sizes);
  const { signal } = new AbortController();
  const receipts: ResponseReceipt<string>[] = [];
  const compacted: ModelAnswer[] = [];
  const ask = conversation(
    host,
    fields,
    'Rules',
    30,
    signal,
    (receipt) => receipts.push(receipt),
    (answer) => compacted.push(answer),
  );
  return { host, signal, receipts, compacted, ask };
}

Then('the in-memory host keeps the contract of the host of the Responses API', () =>
  responsesHostContract((replies) => {
    const host = new InMemoryResponsesHost(replies);
    return { host, sent: () => host.sent.length };
  }),
);

Then('a conversation sends what it counted, with every item the model gave before', async () => {
  const first = [thinks('sealed'), calls('c1', 'read', {})];
  const second = [says('done')];
  const { host, signal, receipts, compacted, ask } = talk([() => first, () => second]);
  const one = await ask(['brief']);
  const two = await ask(['output of c1']);
  assert.deepEqual([one.output, two.output], [first, second]);
  assert.deepEqual(host.sent, [
    { ...fields, input: [rules, 'brief'] },
    { ...fields, input: [rules, 'brief', ...first, 'output of c1'] },
  ]);
  assert.deepEqual(host.asked, [
    { seconds: 30, signal },
    { seconds: 30, signal },
  ]);
  assert.deepEqual(receipts, [one.receipt, two.receipt]);
  assert.deepEqual(compacted, []);
});

const summary: AnswerItem[] = [{ type: 'compaction', encrypted_content: 'summary' }];
const trigger = { type: 'compaction_trigger' };

Then('a conversation compacts before it can pass the published figure, by a request of its own', async () => {
  const asks = (id: string) => [calls(id, 'read', {})];
  // The first answer leaves too little room for what follows it; the ones after the compaction do not.
  const { host, receipts, compacted, ask } = talk(
    [() => asks('c1'), () => summary, () => asks('c2'), () => [says('done')]],
    () => (host.sent.length === 1 ? 990 : 10),
    1000,
  );
  await ask(['brief']);
  await ask(['output of c1']);
  const last = await ask(['output of c2']);
  assert.deepEqual(
    host.sent.map(({ input }) => input),
    [
      [rules, 'brief'],
      // The call the news answers is not in it: without its output, it is not a request.
      [rules, 'brief', trigger],
      [rules, ...summary, ...asks('c1'), 'output of c1'],
      // The conversation goes on from the summary.
      [rules, ...summary, ...asks('c1'), 'output of c1', ...asks('c2'), 'output of c2'],
    ],
  );
  assert.equal(receipts.length, 4);
  assert.deepEqual(
    compacted.map(({ output, receipt }) => [output, receipt]),
    [[summary, receipts[1]]],
  );
  assert.deepEqual(last.output, [says('done')]);
});

Then('a conversation never asks the API for the size of an input that may be too long', async () => {
  // What is new, with the trigger a compaction needs, has no more tokens than bytes.
  const bytes = Buffer.byteLength(JSON.stringify(['é', trigger]));
  // The first answer has one token.
  for (const [size, max, compactions] of [
    [1000 - 1 - bytes, 1000, 0],
    [1000 - bytes, 1000, 1],
  ] as const) {
    const replies = [() => [calls('c1', 'read', {})], () => summary, () => [says('done')]];
    const { host, compacted, ask } = talk(replies, () => size, max);
    await ask(['brief']);
    await ask(['é']);
    assert.equal(compacted.length, compactions);
    assert.equal(host.sent.length, 2 + compactions);
  }
  // Nothing was answered yet: there is nothing to compact, and the API is the one that refuses the first input.
  const { compacted, ask } = talk([() => [says('done')]], () => 10, 1);
  assert.deepEqual((await ask(['a long brief'])).output, [says('done')]);
  assert.equal(compacted.length, 0);
});

Then('the reader of a turn keeps every item and refuses an answer it does not know', () => {
  const receipt: ResponseReceipt<string> = {
    model: ASTRA,
    request: 1,
    terminal: 'completed',
    inputTokens: 3,
    outputTokens: 2,
  };
  const read = (output: unknown[]) => {
    const response = { id: 'resp_1', model: ASTRA, status: 'completed', output };
    const data = JSON.stringify({ type: 'response.completed', response });
    return readTurn(Buffer.from(`event: response.completed\ndata: ${data}\n\n`), receipt);
  };
  const message = { ...says('text'), id: 'msg_1', phase: 'final_answer' };
  const refusal = { ...message, content: [{ type: 'refusal', refusal: 'no' }] };
  const call = { ...calls('c1', 'read', {}), id: 'fc_1', status: 'completed' };
  const reasoning = { ...thinks('sealed'), id: 'rs_1', summary: [] };
  const output = [
    reasoning,
    { type: 'compaction', encrypted_content: 'x', id: 'cmp_1' },
    message,
    refusal,
    call,
  ];
  assert.deepEqual(read(output), { id: 'resp_1', output, receipt });
  for (const wrong of [
    { type: 'web_search_call' },
    { ...message, role: 'user' },
    { ...message, status: 'in_progress' },
    { ...message, content: [{ type: 'image' }] },
    { ...message, content: [{ type: 'output_text' }] },
    ...['call_id', 'name', 'arguments'].map((field) => ({ ...call, [field]: undefined })),
  ])
    assert.throws(() => read([wrong]), JSON.stringify(wrong));
});

Then('the final text of an answer is the one of its last message', () => {
  const parts = (...content: object[]) => ({ ...says(''), content }) as AnswerItem;
  const text = (value: string) => ({ type: 'output_text', text: value });
  assert.equal(finalText([says('comment'), thinks('x'), parts(text('the '), text('report'))]), 'the report');
  assert.equal(finalText([says('report'), thinks('x')]), 'report');
  assert.equal(finalText([parts(text('a'), { type: 'refusal', refusal: 'no' })]), 'a');
  // An answer without a message says nothing, and refuses nothing.
  assert.equal(finalText([thinks('x')]), '');
  assert.equal(refuses([thinks('x')]), false);
  // A refusal may follow a text in the same message.
  assert.equal(refuses([parts(text('a'), { type: 'refusal', refusal: 'no' })]), true);
});
