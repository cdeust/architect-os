import { readFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { z } from 'zod';
import type { SpecInvocation } from '@architect-os/contracts';
import { readCapped } from './capped.js';
import { planningReply } from './spec-message-stream.js';
import { loadTool } from './tool.js';
import { ERROR_BODY_BOUND } from './upstream-reason.js';

/** The host supplies a current, short-lived token and observes the turn deadline during exchange. */
export type SpecAccessToken = (signal: AbortSignal) => Promise<string>;

type HttpRefusal =
  | `http_${400 | 401 | 403 | 404 | 413 | 429 | 500 | 504 | 529 | 'other'}`
  | 'http_400_models'
  | 'http_400_account'
  | 'http_400_prompt_length'
  | 'http_400_invalid_request';
export type SpecMessageRefusal =
  | HttpRefusal
  | 'request_size'
  | 'credential'
  | 'model_capacity'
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

// Models API, ModelInfo.max_tokens (SDK resources/models.d.ts). A null limit cannot size a request.
const capacity = z.object({
  type: z.literal('model'),
  id: z.string(),
  max_tokens: z.number().int().positive(),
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

// Match only provider prefixes (§398). No text, error type or request id leaves the proxy.
function badRequest(raw: string): HttpRefusal {
  const { error } = z
    .object({
      type: z.literal('error'),
      error: z.object({ type: z.literal('invalid_request_error'), message: z.string() }),
    })
    .parse(JSON.parse(raw));
  if (
    error.message.startsWith('You have reached your specified API usage limits') ||
    error.message.startsWith('You have reached your specified workspace API usage limits') ||
    error.message.startsWith('Your credit balance is too low to access the Anthropic API.')
  )
    return 'http_400_account';
  if (error.message.startsWith('prompt is too long')) return 'http_400_prompt_length';
  return 'http_400_invalid_request';
}

function receiptRefusal(
  reply: ReturnType<typeof planningReply>,
  model: string,
  maxTokens: number,
): SpecMessageRefusal | undefined {
  if (reply.stop_reason === 'max_tokens') return 'max_tokens';
  if (reply.stop_reason === 'refusal') return 'refusal';
  if (reply.stop_reason !== 'end_turn') return 'other_stop';
  if (reply.model !== model) return 'model_mismatch';
  if (reply.usage.output_tokens > maxTokens) return 'usage_over_limit';
  if (!reply.text.trim()) return 'empty_text';
  return undefined;
}

/**
 * One streamed generation per turn, with no tool channel or automatic replay. The hosted credential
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
  const capacities = new Map<string, number>();
  return async ({ invocation_id, model, prompt, effort }: SpecInvocation, signal: AbortSignal) => {
    const request = {
      model,
      stream: true,
      // Only section drafts get a character allowance from the producer (§394).
      system: invocation_id.startsWith('section_generate_')
        ? `${system}\nKeep this section within the character allowance in the request. Keep the requested structure, sources, identifiers, acceptance links and verification details. Refer to earlier requirements by ID. State each item once. For areas outside the change, briefly explain why they are unaffected. Do not invent extra work or reproduce whole files.`
        : system,
      messages: [{ role: 'user', content: prompt }],
      ...(effort && { output_config: { effort } }),
    };
    if (Buffer.byteLength(JSON.stringify(request)) > maxBodyBytes) {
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
      const headers = { authorization: 'Bearer ' + token, 'anthropic-version': '2026-10-21' };
      const read = async (path: string, init: RequestInit) => {
        signal.throwIfAborted();
        const response = await transport('https://api.anthropic.com/v1/' + path, {
          ...init,
          redirect: 'error',
          signal,
        });
        if (response.status !== 200) http = httpRefusal(response.status);
        if (http === 'http_400' && init.method === 'GET') http = 'http_400_models';
        if (init.method === 'POST') reason = 'response_body';
        if (!response.body) throw Error();
        if (http) {
          // Keep the observed status if the bounded read, deadline or validation fails.
          if (http === 'http_400' && onRefusal) {
            http = badRequest(
              await readCapped(Readable.fromWeb(response.body, { signal }), ERROR_BODY_BOUND),
            );
          } else await response.body.cancel();
          throw Error();
        }
        return readCapped(Readable.fromWeb(response.body, { signal }), maxBodyBytes);
      };
      let maxTokens = capacities.get(model);
      if (maxTokens === undefined) {
        reason = 'model_capacity';
        const raw = await read('models/' + encodeURIComponent(model), { method: 'GET', headers });
        const info = capacity.parse(JSON.parse(raw));
        if (info.id !== model) throw Error();
        maxTokens = info.max_tokens;
        capacities.set(model, maxTokens);
      }
      reason = 'request_size';
      const body = JSON.stringify({ ...request, max_tokens: maxTokens });
      if (Buffer.byteLength(body) > maxBodyBytes) throw Error();
      reason = 'transport';
      const bytes = await read('messages', {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body,
      });
      reason = 'response_shape';
      let reply;
      try {
        reply = planningReply(bytes);
      } catch (error) {
        if (error instanceof SyntaxError) reason = 'response_json';
        throw error;
      }
      const refusal = receiptRefusal(reply, model, maxTokens);
      if (refusal) {
        reason = refusal;
        throw Error();
      }
      return { text: reply.text, model: reply.model, session_id: reply.id };
    } catch {
      // Upstream errors can include the request, response or headers. No raw cause crosses this boundary.
      onRefusal?.(http ?? (signal.aborted ? 'deadline' : reason));
      throw Error('SPEC_MESSAGE_REFUSED');
    }
  };
}
