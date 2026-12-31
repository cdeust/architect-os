import { createParser } from 'eventsource-parser';
import { z } from 'zod';
import type { ModelCall } from './model-call.js';
import { ModelMismatch, ResponsesProxy, type ProxyBudget, type ResponseReceipt } from './responses-proxy.js';

const outputItem = z.discriminatedUnion('type', [
  z.object({ type: z.literal('reasoning') }),
  z.object({
    type: z.literal('message'),
    role: z.literal('assistant'),
    status: z.literal('completed'),
    content: z.array(z.object({ type: z.literal('output_text'), text: z.string() })).min(1),
  }),
]);
export interface TextResponseSettings {
  readonly model: string;
  readonly instructions: string;
  readonly budget: Omit<ProxyBudget, 'requests'>;
  readonly access: (signal: AbortSignal) => Promise<string>;
  readonly record: (receipt: ResponseReceipt<string>) => void;
  readonly upstream?: ModelCall;
}

/** The one completed answer a buffered stream must carry, for the model in the usage receipt. */
export function completedResponse<Item>(
  bytes: Uint8Array,
  receipt: ResponseReceipt<string>,
  item: z.ZodType<Item>,
) {
  if (receipt.terminal !== 'completed') throw Error('OPENAI_TEXT_REPLY');
  const completed = z.object({
    type: z.literal('response.completed'),
    response: z.object({
      id: z.string().regex(/^resp_[a-zA-Z0-9_-]{1,200}$/),
      model: z.string(),
      status: z.literal('completed'),
      output: z.array(item).min(1),
    }),
  });
  let answer: z.infer<typeof completed>['response'] | undefined;
  const parser = createParser({
    onEvent(event) {
      if (event.event && event.event !== 'response.completed') return;
      let payload: unknown;
      try {
        payload = JSON.parse(event.data);
      } catch {
        if (event.event === 'response.completed') throw Error('OPENAI_TEXT_REPLY');
        return;
      }
      if (!event.event && !z.object({ type: z.literal('response.completed') }).safeParse(payload).success)
        return;
      if (answer) throw Error('OPENAI_TEXT_REPLY');
      answer = completed.parse(payload).response;
    },
  });
  parser.feed(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (!answer) throw Error('OPENAI_TEXT_REPLY');
  if (answer.model !== receipt.model) throw new ModelMismatch(answer.model);
  return answer;
}

/** The text of an answer without any tool. */
export function readTextReply(bytes: Uint8Array, receipt: ResponseReceipt<string>) {
  const answer = completedResponse(bytes, receipt, outputItem);
  const text = answer.output
    .flatMap((item) => (item.type === 'message' ? item.content.map((part) => part.text) : []))
    .join('');
  if (!text.trim()) throw Error('OPENAI_TEXT_REPLY');
  return { text, model: answer.model, session_id: answer.id, receipt };
}

/** What a turn without any tool asks for: a host counts these fields, then sends them. */
export function textFields(
  model: string,
  instructions: string,
  prompt: string,
  effort?: 'low' | 'medium' | 'high',
) {
  return {
    model,
    instructions,
    // SIWC rejects max_output_tokens. The proxy checks terminal usage before releasing any text.
    // https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations
    input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }] }],
    tools: [],
    ...(effort === undefined ? {} : { reasoning: { effort } }),
  };
}

/** The body the proxy admits: a streamed answer the provider does not store. */
export const responsesBody = (fields: object) =>
  Buffer.from(JSON.stringify({ ...fields, store: false, stream: true }));

/** One host-only, bounded call of the API, its answer buffered. No guest or model tool receives a credential. */
export async function responsesCall<Answer>(
  { model, budget, access, record, upstream }: Omit<TextResponseSettings, 'instructions'>,
  body: Buffer,
  read: (bytes: Uint8Array, receipt: ResponseReceipt<string>) => Answer,
): Promise<Answer> {
  const proxy = new ResponsesProxy(model, { ...budget, requests: 1 }, access, record, upstream);
  const chunks: Buffer[] = [];
  try {
    const receipt = await proxy.relay(
      { method: 'POST', path: '/v1/responses', token: proxy.token, headers: {}, body },
      {
        start: async () => {},
        write: async (bytes) => {
          chunks.push(Buffer.from(bytes));
        },
      },
    );
    // Interpret the bounded bytes only after the proxy has recorded the provider's usage, even on a refusal.
    return read(Buffer.concat(chunks), receipt);
  } finally {
    proxy.revoke();
  }
}

/** One turn without any tool: a prompt, and the text that answers it. */
export const responsesText = (
  settings: TextResponseSettings,
  prompt: string,
  effort?: 'low' | 'medium' | 'high',
) =>
  responsesCall(
    settings,
    responsesBody(textFields(settings.model, settings.instructions, prompt, effort)),
    readTextReply,
  );
