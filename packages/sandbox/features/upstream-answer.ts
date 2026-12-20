// The answers the fake upstream of `steps/auth-proxy.ts` gives first, one per request, before its usual ones: a refusal
// of the API, a hostile copy of one, or a body in pieces (journal 284). Shared by the steps that queue them.
import type { ServerResponse } from 'node:http';
import { stored, type SandboxWorld } from './steps/helpers.js';

/** An answer the fake upstream gives as it is. */
export interface UpstreamAnswer {
  status: number;
  headers: Record<string, string>;
  body: string;
  /** Given, the body is sent as these pieces, each apart (`writeApart`), and `body` is not sent. */
  pieces?: readonly Buffer[];
}

export const JSON_TYPE = { 'content-type': 'application/json' };

/** The answers queued for the fake upstream of the proxy scenario of `world`. */
export const nextAnswers = (world: SandboxWorld) => stored<{ next: UpstreamAnswer[] }>(world, 'proxy').next;

/** Writes `pieces` one after the other, each 50 ms after the last: the proxy reads each as a chunk of its own. */
function writeApart(res: ServerResponse, pieces: readonly Buffer[]): void {
  const [first, ...rest] = pieces;
  if (first === undefined) return void res.end();
  res.write(first);
  setTimeout(() => writeApart(res, rest), 50);
}

/**
 * Gives `answer` to a request whose body was `request`. A faithful upstream reflects the model asked for, as the 404 of
 * the API does: `<model received>` in the body is that model.
 */
export function writeAnswer(res: ServerResponse, answer: UpstreamAnswer, request: string): void {
  res.writeHead(answer.status, answer.headers);
  if (answer.pieces !== undefined) return writeApart(res, answer.pieces);
  const model = String((JSON.parse(request || '{}') as { model?: unknown }).model);
  res.end(answer.body.replace('<model received>', model));
}
