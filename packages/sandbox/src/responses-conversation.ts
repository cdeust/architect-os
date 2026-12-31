import { z } from 'zod';
import type { ResponseReceipt } from './responses-proxy.js';
import { completedResponse } from './responses-text.js';

/** The fields of a request, the same for its count and for its answer. */
export interface TurnFields {
  readonly model: string;
  readonly input: readonly unknown[];
  readonly tools: readonly unknown[];
  readonly reasoning: { readonly effort: string };
  readonly text?: { readonly format: { readonly type: 'json_object' } };
}

/**
 * An input the host counted. `send` reserves that count, then asks for the answer it pays for. A request that is cut
 * before its answer is sent again on a new reservation: `record` receives the receipt of each.
 */
export interface CountedTurn {
  readonly counted: number;
  send(record: (receipt: ResponseReceipt<string>) => void): Promise<ModelAnswer>;
}

/** What the trusted host of the Responses API gives a session. It alone holds the credential and its journal. */
export interface ResponsesHost {
  /** Whether a request for this model can still be admitted. */
  ready(model: string): Promise<boolean>;
  /** The input a model accepts, as its page publishes it (models-openai.json). */
  maxInputTokens(model: string): number;
  /** Counts a request; `signal` ends it and the answer it becomes, without ending the host. */
  count(fields: TurnFields, seconds: number, signal: AbortSignal): Promise<CountedTurn>;
}

// The items are kept whole: a later request gives them back as they came, encrypted reasoning included
// (https://developers.openai.com/api/docs/guides/reasoning). Only what the host reads is named.
const message = z.looseObject({
  type: z.literal('message'),
  role: z.literal('assistant'),
  status: z.literal('completed'),
  content: z.array(
    z.union([
      z.looseObject({ type: z.literal('output_text'), text: z.string() }),
      z.looseObject({ type: z.literal('refusal') }),
    ]),
  ),
});
const functionCall = z.looseObject({
  type: z.literal('function_call'),
  call_id: z.string(),
  name: z.string(),
  arguments: z.string(),
});
const answerItem = z.discriminatedUnion('type', [
  z.looseObject({ type: z.literal('reasoning') }),
  z.looseObject({ type: z.literal('compaction') }),
  message,
  functionCall,
]);
export type AnswerItem = z.infer<typeof answerItem>;

export interface ModelAnswer {
  readonly id: string;
  readonly output: readonly AnswerItem[];
  readonly receipt: ResponseReceipt<string>;
}

/** The answer of one turn of a session, with every item the model gave. */
export function readTurn(bytes: Uint8Array, receipt: ResponseReceipt<string>): ModelAnswer {
  const { id, output } = completedResponse(bytes, receipt, answerItem);
  return { id, output, receipt };
}

const lastMessage = (output: readonly AnswerItem[]) =>
  output.findLast((item) => item.type === 'message')?.content ?? [];

/** The text of the last message of an answer; what the model says before it is a comment on its work. A refusal has none. */
export const finalText = (output: readonly AnswerItem[]): string =>
  lastMessage(output)
    .map(({ text }) => text)
    .join('');

/** Whether the model refuses to answer: asked again, it would refuse again. */
export const refuses = (output: readonly AnswerItem[]): boolean =>
  lastMessage(output).some(({ type }) => type === 'refusal');

/** A message to the model: the rules of its session, or what a user says. */
export const messageTo = (role: 'developer' | 'user', text: string) => ({
  role,
  content: [{ type: 'input_text', text }],
});

/**
 * One conversation: each call gives the model what is new, after everything it was given before and answered. When that
 * is more than the model accepts, the part it already answered is compacted by a request of its own, counted and
 * reserved like the others (https://developers.openai.com/api/docs/guides/compaction): the threshold is the one the model
 * publishes, and it ends no session. What still does not fit is sent as it is: the API is the one that refuses it.
 *
 * `rules` is the first message of every request, after a compaction too: OpenAI does not say that one keeps it. From
 * GPT-6.2 on, the `instructions` field is appended after the input and billed as uncached each time
 * (https://developers.openai.com/api/docs/guides/keep-prefix-unchanged).
 */
export function conversation(
  host: ResponsesHost,
  fields: Omit<TurnFields, 'input'>,
  rules: string,
  seconds: number,
  signal: AbortSignal,
  record: (receipt: ResponseReceipt<string>) => void,
  compacted: (answer: ModelAnswer) => void,
) {
  const first = messageTo('developer', rules);
  const count = (input: readonly unknown[]) =>
    host.count({ ...fields, input: [first, ...input] }, seconds, signal);
  /** What the model answered last, and before it what it was given. */
  let given: readonly unknown[] = [];
  let answered: readonly unknown[] = [];
  return async (news: readonly unknown[]): Promise<ModelAnswer> => {
    let input = [...given, ...answered, ...news];
    let turn = await count(input);
    if (turn.counted > host.maxInputTokens(fields.model) && given.length > 0) {
      // The calls of the last answer stay out of it: without their outputs, which are the news, they are not a request.
      const compaction = await (await count([...given, { type: 'compaction_trigger' }])).send(record);
      compacted(compaction);
      input = [...compaction.output, ...answered, ...news];
      turn = await count(input);
    }
    const answer = await turn.send(record);
    given = input;
    answered = answer.output;
    return answer;
  };
}
