import { readFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { specReceipt, type SpecInvocation } from '@architect-os/contracts';
import { readCapped } from './capped.js';
import { loadTool } from './tool.js';

/** The host supplies a current, short-lived token and observes the turn deadline during exchange. */
export type SpecAccessToken = (signal: AbortSignal) => Promise<string>;

// The Messages API is stateless. Its response ID identifies this single turn. Keep only the assistant's
// text, including exact whitespace. Reasoning blocks never enter Spec's output or its journal (§356).
const message = z.object({
  type: z.literal('message'),
  role: z.literal('assistant'),
  id: specReceipt.shape.session_id,
  model: specReceipt.shape.model,
  stop_reason: z.literal('end_turn'),
  usage: z.object({ output_tokens: z.number().int().nonnegative() }),
  content: z.array(
    z.discriminatedUnion('type', [
      z.object({ type: z.literal('text'), text: z.string() }),
      z.object({ type: z.enum(['thinking', 'redacted_thinking']) }),
    ]),
  ),
});

/**
 * One bounded, non-streaming request, with no tool channel or automatic replay. The hosted credential
 * stays in the host proxy. The caller supplies neither destination nor headers. See journal §356.
 */
export function specMessagesProxy(accessToken: SpecAccessToken, transport: typeof fetch = fetch) {
  const root = dirname(findPackageJSON(import.meta.url)!);
  const tool = loadTool(join(root, 'spec.json'));
  const system = readFileSync(join(root, tool.launcherPromptFile), 'utf8');
  const { maxBodyBytes } = tool.authProxy.policy;
  return async ({ model, prompt, effort }: SpecInvocation, maxTokens: number, signal: AbortSignal) => {
    const body = JSON.stringify({
      model,
      system,
      messages: [{ role: 'user', content: prompt }],
      max_tokens: maxTokens,
      ...(effort && { output_config: { effort } }),
    });
    if (Buffer.byteLength(body) > maxBodyBytes) throw Error('SPEC_REQUEST_TOO_LARGE');
    try {
      const token = z
        .string()
        .regex(/^[\x21-\x7e]+$/)
        .parse(await accessToken(signal));
      signal.throwIfAborted();
      const response = await transport('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: {
          authorization: 'Bearer ' + token,
          'anthropic-version': '2026-10-21',
          'content-type': 'application/json',
        },
        body,
      });
      const stream = response.body;
      if (!stream) throw Error();
      if (response.status !== 200) {
        await stream.cancel();
        throw Error();
      }
      const bytes = await readCapped(Readable.fromWeb(stream), maxBodyBytes);
      const reply = message.parse(JSON.parse(bytes));
      const text = reply.content.map((block) => ('text' in block ? block.text : '')).join('');
      if (!text.trim() || reply.model !== model || reply.usage.output_tokens > maxTokens) throw Error();
      return { text, model: reply.model, session_id: reply.id };
    } catch {
      // Upstream errors can include the request, response or headers. No raw cause crosses this boundary.
      throw Error('SPEC_MESSAGE_REFUSED');
    }
  };
}
