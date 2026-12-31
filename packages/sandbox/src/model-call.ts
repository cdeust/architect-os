import type { IncomingMessage } from 'node:http';
import { request } from 'node:https';
import { Readable } from 'node:stream';

export interface ModelRequest {
  readonly method: string;
  readonly redirect: 'error';
  readonly cache: 'no-store';
  readonly signal: AbortSignal;
  readonly headers: Record<string, string>;
  readonly body: Uint8Array<ArrayBuffer> | string;
}
/** `fetch`, as far as a call to the model needs it. */
export type ModelCall = (url: string, call: ModelRequest) => Promise<Response>;

/** A call cut by the network or a server error before its answer was whole. `wait`: the delay the server asks for. */
export class CutRequest extends Error {
  constructor(readonly wait?: number) {
    super('MODEL_REQUEST_CUT');
  }
}

/**
 * Calls the model over TLS and waits for it as long as `signal` allows. A model may think in silence for longer than
 * the 300 s after which `fetch` gives up on an answer or on the rest of it (undici, docs/docs/api/Client.md,
 * `headersTimeout` and `bodyTimeout`). `node:https` sets no such limit and follows no redirection. A host that also wants
 * to find out a connection lost without a word says so with `signal` (scripts/openai-retry.mjs).
 */
export const callModel: ModelCall = async (url, { method, headers, signal, body }) => {
  const answer = await new Promise<IncomingMessage>((answered, failed) => {
    const call = request(
      url,
      { method, headers: { 'user-agent': 'node', ...headers }, signal, agent: false },
      answered,
    );
    call.on('error', failed);
    // The network between the two may forget a connection that carries nothing.
    call.setSocketKeepAlive(true, 60_000);
    call.end(body);
  });
  return new Response(Readable.toWeb(answer) as ReadableStream<Uint8Array>, {
    status: answer.statusCode!,
    headers: Object.entries(answer.headers).map(([name, value]) => [name, String(value)]),
  });
};
