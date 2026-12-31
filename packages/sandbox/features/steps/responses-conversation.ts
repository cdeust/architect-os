import assert from 'node:assert/strict';
import { codexModels } from '@architect-os/contracts';
import {
  conversation,
  finalText,
  readTurn,
  type AnswerItem,
  type ModelAnswer,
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

function talk(replies: Reply[], size?: ConstructorParameters<typeof InMemoryResponsesHost>[1]) {
  const host = new InMemoryResponsesHost(replies, size);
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
  // An input exactly as long as the model accepts still fits.
  const { host, signal, receipts, compacted, ask } = talk([() => first, () => second], () => 100);
  const one = await ask(['brief']);
  const two = await ask(['output of c1']);
  assert.deepEqual([one.output, two.output], [first, second]);
  assert.deepEqual(host.sent, [
    { ...fields, input: [rules, 'brief'] },
    { ...fields, input: [rules, 'brief', ...first, 'output of c1'] },
  ]);
  assert.deepEqual(host.counted, host.sent);
  assert.deepEqual(host.asked, [
    { seconds: 30, signal },
    { seconds: 30, signal },
  ]);
  assert.deepEqual(receipts, [one.receipt, two.receipt]);
  assert.deepEqual(compacted, []);
});

Then('a conversation compacts at the published figure, by a request of its own', async () => {
  const summary: AnswerItem[] = [{ type: 'compaction', encrypted_content: 'summary' }];
  const asks = (id: string) => [calls(id, 'read', {})];
  const long = (input: readonly unknown[]) => input.includes('output of c1') && input.includes('brief');
  const { host, receipts, compacted, ask } = talk(
    [() => asks('c1'), () => summary, () => asks('c2'), () => [says('done')]],
    ({ input }) => (long(input) ? 101 : 10),
  );
  await ask(['brief']);
  await ask(['output of c1']);
  const last = await ask(['output of c2']);
  const trigger = { type: 'compaction_trigger' };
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
  // Every request was counted, the one that did not fit included, and each sent one has its receipt.
  assert.deepEqual(
    host.counted.map(({ input }) => input.length),
    [2, 4, 3, 4, 6],
  );
  assert.equal(receipts.length, 4);
  assert.deepEqual(
    compacted.map(({ output, receipt }) => [output, receipt]),
    [[summary, receipts[1]]],
  );
  assert.deepEqual(last.output, [says('done')]);
});

Then('a conversation never ends on its own size', async () => {
  const summary: AnswerItem[] = [{ type: 'compaction' }];
  const { host, compacted, ask } = talk(
    [() => [calls('c1', 'read', {})], () => summary, () => [says('done')]],
    () => 101,
  );
  // Nothing was answered yet: there is nothing to compact.
  await ask(['brief']);
  assert.equal(compacted.length, 0);
  assert.deepEqual((await ask(['output'])).output, [says('done')]);
  assert.equal(compacted.length, 1);
  assert.equal(host.sent.length, 3);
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
  assert.equal(finalText([thinks('x')]), '');
});
