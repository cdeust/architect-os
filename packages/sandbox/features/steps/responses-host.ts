// The port of the host of the Responses API (`responses-conversation.ts`) in memory, and the contract its adapters keep:
// this one, and the one that holds the credential (scripts/openai-host.mjs, played by features/fixtures/openai-session.mjs).
import assert from 'node:assert/strict';
import { codexModels } from '@architect-os/contracts';
import type { AnswerItem, ModelAnswer, ResponsesHost, TurnFields } from '../../src/responses-conversation.js';
import type { ResponseReceipt } from '../../src/responses-proxy.js';

const [ASTRA] = codexModels;

export const says = (text: string): AnswerItem => ({
  type: 'message',
  role: 'assistant',
  status: 'completed',
  content: [{ type: 'output_text', text }],
});
export const calls = (call_id: string, name: string, given: object): AnswerItem => ({
  type: 'function_call',
  call_id,
  name,
  arguments: JSON.stringify(given),
});
export const thinks = (encrypted_content: string): AnswerItem => ({ type: 'reasoning', encrypted_content });

/** What the model answers to a request, or the refusal of the host. One that lost its connection (`cut`) is asked again. */
export type Reply = (
  fields: TurnFields,
  signal: AbortSignal,
) => readonly AnswerItem[] | Promise<readonly AnswerItem[]>;

/** A host that answers what a test wrote. An input is as long as `size` says, 10 tokens by default. */
export class InMemoryResponsesHost implements ResponsesHost {
  readonly sent: TurnFields[] = [];
  readonly asked: { seconds: number; signal: AbortSignal }[] = [];
  private stopped = false;
  constructor(
    private readonly replies: Reply[],
    private readonly size: (fields: TurnFields) => number = () => 10,
    private readonly max = 1_000_000,
  ) {}
  ready = async (model: string) => !this.stopped && codexModels.some((known) => known === model);
  maxInputTokens = () => this.max;
  async turn(
    fields: TurnFields,
    seconds: number,
    signal: AbortSignal,
    record: (receipt: ResponseReceipt<string>) => void,
  ): Promise<ModelAnswer> {
    signal.throwIfAborted();
    if (!(await this.ready(fields.model))) throw Error('HOSTED_OPENAI_RESPONSE_REFUSED');
    this.asked.push({ seconds, signal });
    const number = this.sent.push(fields);
    const receipt = {
      model: fields.model,
      request: 1,
      terminal: 'completed' as const,
      inputTokens: this.size(fields),
      outputTokens: number,
    };
    try {
      const output = await this.replies[number - 1]!(fields, signal);
      record(receipt);
      return { id: 'resp_' + number, output, receipt };
    } catch (error) {
      const { message } = error as Error;
      if (message === 'incomplete' || message === 'failed') record({ ...receipt, terminal: message });
      else record({ ...receipt, terminal: 'interrupted', inputTokens: null, outputTokens: null });
      if (message === 'failed' || (error as NodeJS.ErrnoException).code === 'ECONNRESET')
        return this.turn(fields, seconds, signal, record);
      if ((error as Error).message === 'HOSTED_OPENAI_LIMIT_REACHED') this.stopped = true;
      throw error;
    }
  }
}

/** A request the model never answers: it ends with its session. */
export const silent: Reply = (_fields, signal) =>
  new Promise((_, refuse) => signal.addEventListener('abort', () => refuse(signal.reason), { once: true }));

/** A request whose connection is lost before its answer. */
export const cut: Reply = () => Promise.reject(Object.assign(Error('lost'), { code: 'ECONNRESET' }));

/** An answer whose server failed, and that came with its usage: it is asked again. */
export const broken: Reply = () => Promise.reject(Error('failed'));

/** An answer the model could not finish: it is paid for. */
export const short: Reply = () => Promise.reject(Error('incomplete'));

/** What a session can rely on, whichever adapter the host is. `make` gives one whose answers are these. */
export async function responsesHostContract(
  make: (replies: Reply[]) => { host: ResponsesHost; sent: () => number },
) {
  const fields: TurnFields = {
    model: ASTRA,
    input: [{ role: 'user', content: [{ type: 'input_text', text: 'Input' }] }],
    tools: [],
    reasoning: { effort: 'high' },
  };
  const going = () => new AbortController().signal;
  const receipts: ResponseReceipt<string>[] = [];
  const record = (receipt: ResponseReceipt<string>) => void receipts.push(receipt);
  const { host, sent } = make([() => [says('one')], silent, () => [says('three')]]);
  assert.equal(await host.ready(ASTRA), true);
  assert.equal(await host.ready('gpt-other'), false);
  assert.ok(Number.isInteger(host.maxInputTokens(ASTRA)) && host.maxInputTokens(ASTRA) > 0);

  const answer = await host.turn(fields, 30, going(), record);
  assert.equal(sent(), 1);
  assert.deepEqual(answer.output, [says('one')]);
  assert.match(answer.id, /^resp_./);
  assert.deepEqual(receipts, [answer.receipt]);
  assert.equal(answer.receipt.terminal, 'completed');

  // The end of a session closes its request, with an unknown usage, and leaves the host to the next one.
  const session = new AbortController();
  const refused = assert.rejects(host.turn(fields, 30, session.signal, record));
  setTimeout(() => session.abort(), 20);
  await refused;
  assert.deepEqual(
    receipts.slice(1).map(({ terminal, inputTokens, outputTokens }) => [terminal, inputTokens, outputTokens]),
    [['interrupted', null, null]],
  );
  await assert.rejects(host.turn(fields, 30, session.signal, record));
  assert.equal(await host.ready(ASTRA), true);
  const next = await host.turn(fields, 30, going(), record);
  assert.deepEqual(next.output, [says('three')]);

  // A request that is cut is sent again: the caller has one answer, and a receipt for each of the two.
  const passing = make([cut, () => [says('again')]]);
  receipts.length = 0;
  const again = await passing.host.turn(fields, 30, going(), record);
  assert.deepEqual(again.output, [says('again')]);
  assert.deepEqual(
    receipts.map(({ terminal, inputTokens }) => [terminal, inputTokens === null]),
    [
      ['interrupted', true],
      ['completed', false],
    ],
  );
  assert.equal(await passing.host.ready(ASTRA), true);

  // So is one whose server failed. What it used is known when the provider says it.
  const failing = make([broken, () => [says('again')]]);
  receipts.length = 0;
  assert.deepEqual((await failing.host.turn(fields, 30, going(), record)).output, [says('again')]);
  assert.deepEqual(
    receipts.map(({ terminal, inputTokens }) => [terminal, inputTokens === null]),
    [
      ['failed', false],
      ['completed', false],
    ],
  );

  // What one request cannot finish ends its session alone.
  const refusing = make([() => Promise.reject(Error('refused')), () => [says('next')]]);
  await assert.rejects(refusing.host.turn(fields, 30, going(), record));
  assert.equal(await refusing.host.ready(ASTRA), true);
  const other = await refusing.host.turn(fields, 30, going(), record);
  assert.deepEqual(other.output, [says('next')]);

  // A limit of the account that lasts ends the host, for every session.
  const ending = make([() => Promise.reject(Error('HOSTED_OPENAI_LIMIT_REACHED'))]);
  await assert.rejects(ending.host.turn(fields, 30, going(), record));
  assert.equal(await ending.host.ready(ASTRA), false);
  await assert.rejects(ending.host.turn(fields, 30, going(), record));
  assert.equal(ending.sent(), 1);
}
