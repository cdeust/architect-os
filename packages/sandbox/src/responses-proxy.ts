import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { LONGEST_TIMER_SECONDS, MODEL_NAME } from '@architect-os/contracts';
import { z } from 'zod';
import { createParser, type EventSourceMessage } from 'eventsource-parser';

import { callModel, CutRequest, type ModelCall } from './model-call.js';
import type { CodexModel } from './step-file.js';
export interface ProxyBudget {
  requests: number;
  /** Absent when no figure bounds the tokens: the usage is then only recorded. */
  tokens?: number;
  bytes: number;
  seconds: number;
}
export interface RelayRequest {
  method: string;
  path: string;
  token: string;
  headers: Record<string, string>;
  body: Buffer;
}
export interface RelayResponse {
  start(status: number, headers: Record<string, string>): Promise<void>;
  write(chunk: Uint8Array): Promise<void>;
}
export interface ResponseReceipt<Model extends string = CodexModel> {
  model: Model;
  request: number;
  terminal: 'completed' | 'incomplete' | 'failed' | 'interrupted';
  inputTokens: number | null;
  outputTokens: number | null;
}
/** Host-only diagnostics. Never attach upstream text, exception details or headers to a receipt. */
export interface ResponseFailure {
  stage:
    | 'account'
    | 'transport'
    | 'http'
    | 'envelope'
    | 'client'
    | 'stream'
    | 'error-event'
    | 'terminal'
    | 'model'
    | 'bytes'
    | 'tokens';
  status?: number;
  stop?: 'revoked' | 'timeout';
  envelope?: 'missing-body' | 'missing-type' | 'json' | 'plain' | 'html' | 'binary' | 'other';
  stream?: 'empty' | 'opening' | 'first-event' | 'events' | 'terminal';
}
// A response header is untrusted. Only a fixed classification can enter the private journal.
function rejectedType(type: string): NonNullable<ResponseFailure['envelope']> {
  switch (type) {
    case '':
      return 'missing-type';
    case 'application/json':
      return 'json';
    case 'text/plain':
      return 'plain';
    case 'text/html':
      return 'html';
    case 'application/octet-stream':
      return 'binary';
    default:
      return 'other';
  }
}
type AccountAccess = (signal: AbortSignal) => Promise<string>;
const digest = (value: string) => createHash('sha256').update(value).digest();
const destination = 'https://api.openai.com/v1/responses';
// Codex rust-v0.180.0 codex-api/src/sse/responses.rs and safety_buffering.rs.
const responseHeaders = [
  'content-type',
  'openai-model',
  'x-openai-model',
  'x-codex-turn-state',
  'x-models-etag',
  'x-reasoning-included',
  'x-codex-safety-buffering-enabled',
  'x-codex-safety-buffering-faster-model',
  'x-codex-rate-limit-reached-type',
  'retry-after',
] as const;
const tokenLimit = Symbol();
/** The provider answered for another model than the one asked for. Its name is kept only if it has the form of one. */
export class ModelMismatch extends Error {
  readonly received: string | undefined;
  constructor(received: string) {
    super('RESPONSES_MODEL');
    this.received = MODEL_NAME.test(received) ? received : undefined;
  }
}
const requestHeaders = ['x-codex-turn-state'] as const;
function select(headers: Headers, names: readonly string[]) {
  const selected: Record<string, string> = {};
  for (const name of names) {
    const value = headers.get(name);
    if (value !== null) selected[name] = value;
  }
  return selected;
}

// JSON.parse by itself discards duplicate keys, so a validator and the upstream could see different models.
function parseBody(raw: string): unknown {
  let fields = 0;
  const value = JSON.parse(raw, (_key, item) => {
    if (item && typeof item === 'object' && !Array.isArray(item)) fields += Object.keys(item).length;
    return item;
  });
  for (const [token] of raw.matchAll(/"(?:[^"\\]|\\.)*"|:/gu)) {
    if (token === ':') fields--;
  }
  if (fields !== 0) throw Error();
  return value;
}

const localTool = z.object({ type: z.enum(['function', 'custom']) });
const toolsSchema = z.array(
  z.union([localTool, z.object({ type: z.literal('namespace'), tools: z.array(localTool) })]),
);
function admittedBody(bytes: Buffer, model: string) {
  try {
    const body = z
      .object({
        model: z.literal(model),
        store: z.literal(false),
        stream: z.literal(true),
        tools: toolsSchema.optional(),
        input: z.array(z.unknown()),
      })
      .parse(parseBody(new TextDecoder('utf8', { fatal: true }).decode(bytes)));
    for (const item of body.input) {
      if (z.object({ type: z.literal('additional_tools') }).safeParse(item).success)
        z.object({ tools: toolsSchema }).parse(item);
    }
  } catch {
    throw Error('RESPONSES_BODY');
  }
}

const usageSchema = z
  .object({
    input_tokens: z.int().nonnegative(),
    output_tokens: z.int().nonnegative(),
    total_tokens: z.int().nonnegative(),
  })
  .refine((u) => u.input_tokens + u.output_tokens === u.total_tokens);
const statuses = ['completed', 'incomplete', 'failed'] as const;
const terminalSchema = z.object({
  type: z.string(),
  response: z.object({ model: z.string(), status: z.enum(statuses), usage: usageSchema.nullish() }),
});

// For an undeclared stream (RFC 9110 §8.3), the subscription client needs evidence of the
// Responses protocol before it receives anything. A declared SSE stream keeps its native semantics.
const eventSchema = z.object({ type: z.string().startsWith('response.'), response: z.unknown().optional() });
const identitySchema = z.object({
  object: z.literal('response'),
  id: z.string().min(1),
  model: z.string(),
  status: z.string(),
});
/** Only the final two SSE line endings matter, even when either CRLF crosses a chunk boundary. */
export function eventTail(previous: string | undefined, chunk: string): string {
  return ((previous ?? '') + chunk).slice(-4);
}

class TerminalObserver {
  private readonly decoder = new TextDecoder('utf-8', { fatal: true });
  private readonly parser = createParser({
    onEvent: (message) => this.observe(message),
    onError: () => {
      if (this.verifyEvents) throw Error();
    },
  });
  private terminal?: Omit<ResponseReceipt, 'request' | 'model'>;
  private responseId?: string;
  private sawEvent = false;
  private tail?: string;
  sawError = false;

  constructor(
    private readonly model: string,
    private readonly verifyEvents: boolean,
  ) {}
  feed(chunk: Uint8Array) {
    const text = this.decoder.decode(chunk, { stream: true });
    this.tail = eventTail(this.tail, text);
    this.parser.feed(text);
  }
  private verify(data: string, label: string | undefined) {
    const { type, response } = eventSchema.parse(parseBody(data));
    if (this.terminal || (label && label !== type)) throw Error();
    if (!this.responseId || response !== undefined || type === 'response.created') {
      const current = identitySchema.parse(response);
      if (current.model !== this.model) throw new ModelMismatch(current.model);
      if (!this.responseId) {
        if (type !== 'response.created' || current.status !== 'in_progress') throw Error();
        this.responseId = current.id;
      } else if (current.id !== this.responseId || type === 'response.created') throw Error();
    }
    return { type, response };
  }
  private observe({ event: label, data }: EventSourceMessage) {
    const isTerminal = (value: unknown) => statuses.some((status) => value === 'response.' + status);
    if (label === 'error') this.sawError = true;
    let body;
    if (this.verifyEvents) {
      this.sawEvent = true;
      if (this.terminal && !label && data === '[DONE]') return;
      body = this.verify(data, label);
      if (!isTerminal(body.type)) return;
    } else {
      if (label && !isTerminal(label)) return;
      try {
        body = JSON.parse(data);
      } catch {
        // An opaque extension has no host semantics. A labeled terminal still has to pass its schema below.
      }
      if (!label) {
        if (body?.type === 'error') this.sawError = true;
        if (!isTerminal(body?.type)) return;
      }
    }
    const { type, response } = terminalSchema.parse(body);
    if (
      this.terminal ||
      (label && label !== type) ||
      type !== 'response.' + response.status ||
      (!response.usage && response.status === 'completed')
    )
      throw Error();
    if (response.model !== this.model) throw new ModelMismatch(response.model);
    this.terminal = {
      terminal: response.status,
      inputTokens: response.usage?.input_tokens ?? null,
      outputTokens: response.usage?.output_tokens ?? null,
    };
  }
  /** Whether the final event has come: nothing after it changes the answer. */
  get ended() {
    return this.terminal !== undefined;
  }
  get progress() {
    if (this.ended) return 'terminal';
    if (this.responseId) return 'events';
    return this.sawEvent ? 'first-event' : 'opening';
  }
  finish() {
    // A stream that closes before its final event was cut, even in the middle of a character.
    if (!this.terminal) throw new CutRequest();
    this.decoder.decode();
    if (this.verifyEvents && !/(?:\r?\n){2}$/.test(this.tail!)) throw Error();
    return this.terminal;
  }
}

/** One Step owns this capability and its AbortController. It never opens a listening socket. */
export class ResponsesProxy<Model extends string = CodexModel> {
  readonly token = randomBytes(32).toString('base64url');
  private readonly tokenHash = digest(this.token);
  private readonly stop = new AbortController();
  /** Aborted once no further call is served: a refused or cut answer, a revocation, or the end of the session. */
  readonly signal: AbortSignal;
  private requests = 0;
  private bytes = 0;
  private tokens = 0;
  private busy = false;
  constructor(
    private readonly model: Model,
    private readonly budget: ProxyBudget,
    private readonly access: AccountAccess,
    private readonly record: (event: ResponseReceipt<Model>, failure?: ResponseFailure) => void,
    private readonly upstream: ModelCall = callModel,
    private readonly streamType?: 'declared' | 'verify-events',
  ) {
    for (const value of Object.values(budget))
      if (!Number.isSafeInteger(value) || value <= 0) throw Error('RESPONSES_BUDGET');
    // Beyond the longest timer of Node, the session would end at once.
    if (budget.seconds > LONGEST_TIMER_SECONDS) throw Error('RESPONSES_BUDGET');
    this.signal = AbortSignal.any([this.stop.signal, AbortSignal.timeout(budget.seconds * 1000)]);
  }
  revoke() {
    this.stop.abort();
  }
  authorize(method: string, path: string, token: string) {
    if (this.signal.aborted || !timingSafeEqual(this.tokenHash, digest(token)))
      throw Error('RESPONSES_TOKEN');
    if (method !== 'POST' || path !== '/v1/responses') throw Error('RESPONSES_ROUTE');
  }
  async relay(request: RelayRequest, downstream: RelayResponse): Promise<ResponseReceipt<Model>> {
    this.authorize(request.method, request.path, request.token);
    if (
      this.busy ||
      this.requests >= this.budget.requests ||
      this.tokens >= (this.budget.tokens ?? Infinity) ||
      this.bytes + request.body.length > this.budget.bytes
    )
      throw Error('RESPONSES_BUDGET');
    admittedBody(request.body, this.model);
    const headers = select(new Headers(request.headers), requestHeaders);
    this.busy = true;
    this.bytes += request.body.length;
    const receipt: ResponseReceipt<Model> = {
      model: this.model,
      request: ++this.requests,
      terminal: 'interrupted',
      inputTokens: null,
      outputTokens: null,
    };
    let stage: ResponseFailure['stage'] = 'account';
    let status: number | undefined;
    let envelope: ResponseFailure['envelope'];
    let stream: ResponseFailure['stream'];
    let failure: ResponseFailure | undefined;
    try {
      const access = await this.access(this.signal);
      this.signal.throwIfAborted();
      stage = 'transport';
      const response = await this.upstream(destination, {
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        signal: this.signal,
        headers: {
          ...headers,
          authorization: 'Bearer ' + access,
          'content-type': 'application/json',
          accept: 'text/event-stream',
          'accept-encoding': 'identity',
        },
        body: new Uint8Array(request.body),
      });
      status = response.status;
      stage = status === 200 ? 'envelope' : 'http';
      this.signal.throwIfAborted();
      if (!response.body) {
        if (stage === 'envelope') envelope = 'missing-body';
        throw Error();
      }
      // RFC 9110 §8.3.1. Only the type and subtype are case-insensitive.
      const contentType = response.headers.get('content-type') ?? '';
      const [type, ...parameters] = contentType.split(';');
      const mediaType = type!.trim().toLowerCase();
      const verifyEvents =
        this.streamType === 'verify-events' &&
        !response.headers.has('content-type') &&
        (response.headers.get('content-encoding') ?? 'identity').toLowerCase() === 'identity';
      if (response.status !== 200 || (!verifyEvents && mediaType !== 'text/event-stream')) {
        if (stage === 'envelope') envelope = rejectedType(mediaType);
        await response.body.cancel();
        throw Error();
      }
      const forwarded = select(response.headers, responseHeaders);
      const pending: Uint8Array[] | undefined = verifyEvents ? [] : undefined;
      if (pending) {
        envelope = 'missing-type';
        stream = 'empty';
      } else {
        stage = 'client';
        forwarded['content-type'] = [mediaType, ...parameters].join(';');
        await downstream.start(response.status, forwarded);
      }
      const observer = new TerminalObserver(this.model, verifyEvents);
      stage = 'stream';
      try {
        for await (const chunk of response.body) {
          this.signal.throwIfAborted();
          this.bytes += chunk.length;
          if (this.bytes > this.budget.bytes) {
            stage = 'bytes';
            throw Error();
          }
          if (pending) {
            if (chunk.length) pending.push(new Uint8Array(chunk));
          } else {
            stage = 'client';
            await downstream.write(chunk);
          }
          stage = 'terminal';
          try {
            observer.feed(chunk);
          } finally {
            if (pending && chunk.length) stream = observer.progress;
          }
          stage = observer.sawError ? 'error-event' : 'stream';
        }
      } catch (error) {
        // An answer that is whole is kept when its connection is lost after it. Asked again, it would be paid twice.
        if (pending || !(error instanceof CutRequest && observer.ended)) throw error;
      }
      this.signal.throwIfAborted();
      if (observer.ended) stage = 'terminal';
      Object.assign(receipt, observer.finish());
      this.tokens += (receipt.inputTokens ?? 0) + (receipt.outputTokens ?? 0);
      if (this.tokens > (this.budget.tokens ?? Infinity)) throw tokenLimit;
      if (receipt.terminal !== 'completed') {
        if (pending) throw Error();
        this.revoke();
      } else if (pending) {
        stage = 'client';
        forwarded['content-type'] = 'text/event-stream';
        await downstream.start(response.status, forwarded);
        for (const bytes of pending) {
          this.signal.throwIfAborted();
          await downstream.write(bytes);
        }
      }
      return receipt;
    } catch (error) {
      if (error instanceof ModelMismatch) stage = 'model';
      if (error === tokenLimit) stage = 'tokens';
      failure = { stage };
      if (envelope) failure.envelope = envelope;
      if (stream) failure.stream = stream;
      if (Number.isSafeInteger(status)) failure.status = status!;
      if (this.signal.aborted) failure.stop = this.stop.signal.aborted ? 'revoked' : 'timeout';
      this.revoke();
      if (error instanceof ModelMismatch || error instanceof CutRequest) throw error;
      throw Error(error === tokenLimit ? 'RESPONSES_BUDGET' : 'RESPONSES_STREAM');
    } finally {
      this.busy = false;
      this.record({ ...receipt }, failure);
    }
  }
}
