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
  stop_reason: z.string(),
  usage: z.object({ output_tokens: z.number().int().nonnegative() }),
  content: z.array(
    z.discriminatedUnion('type', [
      z.object({ type: z.literal('text'), text: z.string() }),
      z.object({ type: z.enum(['thinking', 'redacted_thinking']) }),
    ]),
  ),
});

// Only constants chosen by the proxy may cross into the public job log (§391).
function httpRefusal(status: number) {
  return (
    new Map([
      [400, 'http_400'],
      [401, 'http_401'],
      [403, 'http_403'],
      [404, 'http_404'],
      [413, 'http_413'],
      [429, 'http_429'],
      [500, 'http_500'],
      [504, 'http_504'],
      [529, 'http_529'],
    ]).get(status) ?? 'http_other'
  );
}

function receiptRefusal(reply: z.infer<typeof message>, model: string, maxTokens: number, text: string) {
  if (reply.stop_reason === 'max_tokens') return 'max_tokens';
  if (reply.stop_reason === 'refusal') return 'refusal';
  if (reply.stop_reason !== 'end_turn') return 'other_stop';
  if (reply.model !== model) return 'model_mismatch';
  if (reply.usage.output_tokens > maxTokens) return 'usage_over_limit';
  if (!text.trim()) return 'empty_text';
  return undefined;
}

/**
 * One bounded, non-streaming request, with no tool channel or automatic replay. The hosted credential
 * stays in the host proxy. The caller supplies neither destination nor headers. See journal §356.
 */
export function specMessagesProxy(
  accessToken: SpecAccessToken,
  transport: typeof fetch = fetch,
  onRefusal?: (code: string) => void,
) {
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
    if (Buffer.byteLength(body) > maxBodyBytes) {
      onRefusal?.('request_size');
      throw Error('SPEC_REQUEST_TOO_LARGE');
    }
    let reason = 'credential';
    let http: string | undefined;
    try {
      const token = z
        .string()
        .regex(/^[\x21-\x7e]+$/)
        .parse(await accessToken(signal));
      signal.throwIfAborted();
      reason = 'transport';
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
      reason = 'response_body';
      const denied = response.status !== 200;
      if (denied) http = httpRefusal(response.status);
      if (!stream) throw Error();
      if (denied) {
        await stream.cancel();
        throw Error();
      }
      const bytes = await readCapped(Readable.fromWeb(stream), maxBodyBytes);
      reason = 'response_json';
      const decoded: unknown = JSON.parse(bytes);
      reason = 'response_shape';
      const reply = message.parse(decoded);
      const text = reply.content.map((block) => ('text' in block ? block.text : '')).join('');
      const refusal = receiptRefusal(reply, model, maxTokens, text);
      if (refusal) {
        reason = refusal;
        throw Error();
      }
      return { text, model: reply.model, session_id: reply.id };
    } catch {
      // Upstream errors can include the request, response or headers. No raw cause crosses this boundary.
      onRefusal?.(http ?? (signal.aborted ? 'deadline' : reason));
      throw Error('SPEC_MESSAGE_REFUSED');
    }
  };
}
