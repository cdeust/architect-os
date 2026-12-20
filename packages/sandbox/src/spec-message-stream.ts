import { createParser } from 'eventsource-parser';
import { z } from 'zod';
import { specReceipt } from '@architect-os/contracts';

// Anthropic Messages event order and cumulative usage, §395. No tool channel or fallback.
const start = z.object({
  type: z.literal('message'),
  role: z.literal('assistant'),
  id: specReceipt.shape.session_id,
  model: specReceipt.shape.model,
  content: z.tuple([]),
});
const content = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({ type: z.enum(['thinking', 'redacted_thinking']) }),
]);
const textDelta = z.object({ type: z.literal('text_delta'), text: z.string() });
const thinkingDelta = z.enum(['thinking_delta', 'signature_delta']);
const update = z.object({
  delta: z.object({ stop_reason: z.string().nullable() }),
  usage: z.object({ output_tokens: z.number().int().nonnegative() }),
});

/** Accept only a completed assistant message. Never include thinking or signatures in the result. */
export function planningReply(bytes: string) {
  let header: z.infer<typeof start> | undefined;
  let final: z.infer<typeof update> | undefined;
  let block: z.infer<typeof content> | undefined;
  let index = 0;
  let stopped = false;
  let text = '';
  const parser = createParser({
    onError(error) {
      throw error;
    },
    onEvent({ event, data }) {
      const item = JSON.parse(data);
      if (stopped || item.type !== event) throw Error();
      if (event === 'ping') return;
      if (!header) {
        if (event !== 'message_start') throw Error();
        header = start.parse(item.message);
        return;
      }
      if (event === 'message_stop') {
        stopped = true;
        return;
      }
      if (final?.delta.stop_reason != null) throw Error();
      if (event === 'message_delta') {
        if (block) throw Error();
        final = update.parse(item);
        return;
      }
      if (final || item.index !== index) throw Error();
      if (!block) {
        if (event !== 'content_block_start') throw Error();
        block = content.parse(item.content_block);
        if (block.type === 'text') text += block.text;
      } else if (event === 'content_block_stop') {
        block = undefined;
        index++;
      } else {
        if (event !== 'content_block_delta') throw Error();
        if (block.type === 'text') {
          text += textDelta.parse(item.delta).text;
        } else {
          if (block.type !== 'thinking') throw Error();
          thinkingDelta.parse(item.delta.type);
        }
      }
    },
  });
  parser.feed(bytes);
  if (!stopped || !header || !final || final.delta.stop_reason === null) throw Error();
  return {
    model: header.model,
    id: header.id,
    text,
    stop_reason: final.delta.stop_reason,
    usage: final.usage,
  };
}
