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

type HttpRefusal = `http_${400 | 401 | 403 | 404 | 413 | 429 | 500 | 504 | 529 | 'other'}`;
export type SpecMessageRefusal =
  | HttpRefusal
  | 'request_size'
  | 'credential'
  | 'transport'
  | 'deadline'
  | 'response_body'
  | 'response_json'
  | 'response_shape'
  | 'max_tokens'
  | 'refusal'
  | 'other_stop'
  | 'model_mismatch'
  | 'usage_over_limit'
  | 'empty_text';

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
function httpRefusal(status: number): HttpRefusal {
  return (
    new Map<number, HttpRefusal>([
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

function receiptRefusal(
  reply: z.infer<typeof message>,
  model: string,
  maxTokens: number,
  text: string,
): SpecMessageRefusal | undefined {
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
  onRefusal?: (code: SpecMessageRefusal) => void,
) {
  const root = dirname(findPackageJSON(import.meta.url)!);
  const tool = loadTool(join(root, 'spec.json'));
  const system = readFileSync(join(root, tool.launcherPromptFile), 'utf8');
  const { maxBodyBytes } = tool.authProxy.policy;
  return async (
    { invocation_id, model, prompt, effort }: SpecInvocation,
    maxTokens: number,
    signal: AbortSignal,
  ) => {
    const body = JSON.stringify({
      model,
      // Spec a7277de4, handlers/protocol-ids.ts. Only section drafts get a character allowance (§394).
      system: invocation_id.startsWith('section_generate_')
        ? `${system}\nThis section must fit within ${maxTokens} output tokens and the character allowance in the request. Both are ceilings. Keep the requested structure, sources, identifiers, acceptance links and verification details. Refer to earlier requirements by ID. State each item once. For areas outside the change, briefly explain why they are unaffected. Do not invent extra work or reproduce whole files.`
        : system,
      messages: [{ role: 'user', content: prompt }],
      max_tokens: maxTokens,
      ...(effort && { output_config: { effort } }),
    });
    if (Buffer.byteLength(body) > maxBodyBytes) {
      onRefusal?.('request_size');
      throw Error('SPEC_REQUEST_TOO_LARGE');
    }
    let reason: SpecMessageRefusal = 'credential';
    let http: HttpRefusal | undefined;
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
