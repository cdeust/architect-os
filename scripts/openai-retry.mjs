// What a passing failure of the network or of a server costs: the request it cut, and nothing else. A session holds
// dozens of requests, and Claude Code sends such a request again too
// (https://code.claude.com/docs/en/errors, "Automatic retries").
import './require-run.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { LONGEST_TIMER_SECONDS } from '@architect-os/contracts';
import { CutRequest } from '../packages/sandbox/dist/src/model-call.js';

// The connection failed, or was lost. Any other failure would come back the same: a certificate that is refused, a
// redirection, a reply that is not HTTP.
// https://nodejs.org/api/errors.html#common-system-errors
// https://github.com/nodejs/undici/blob/main/docs/docs/api/Errors.md
const lost = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EPIPE',
  'ETIMEDOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_SOCKET',
]);
// `fetch` gives the failure of the connection as the cause of its own.
const cutBy = (error, { aborted }) =>
  !aborted && lost.has(error.code ?? error.cause?.code) ? new CutRequest() : error;

const milliseconds = (text, unit) => (/^\d+(\.\d+)?$/.test(text) ? Number(text) * unit : undefined);

/**
 * The delay a reply asks for, in the order OpenAI documents: milliseconds, seconds, then a date.
 * https://developers.openai.com/api/docs/guides/error-codes
 */
function askedWait(headers) {
  const after = headers.get('retry-after');
  const wait =
    milliseconds(headers.get('retry-after-ms'), 1) ??
    milliseconds(after, 1000) ??
    Date.parse(after) - Date.now();
  // Neither an unreadable date nor one that has passed says how long to wait.
  return wait > 0 ? wait : undefined;
}

// Every other limit of the account is lasting: "Retrying billing, spend, or quota errors won't restore API access."
// https://developers.openai.com/api/docs/guides/error-codes
const reached = 'HOSTED_OPENAI_LIMIT_REACHED';
const lasting = new Map([
  ['credit_balance_exhausted', 'HOSTED_OPENAI_CREDIT_EXHAUSTED'],
  ['billing_not_active', reached],
  ['api_key_spend_limit_exceeded', reached],
  ['project_spend_limit_exceeded', reached],
  ['organization_spend_limit_exceeded', reached],
  ['organization_usage_limit_exceeded', reached],
]);
const passing = new Set(['rate_limit_exceeded', 'slow_down']);
/** The public name of a limit that lasts. */
const lastingLimit = ({ code, type }) =>
  lasting.get(code) ?? (type === 'insufficient_quota' ? reached : undefined);

/** The error a 429 describes, read within `bytes`. Cut, too long or not of this form, it says nothing. */
async function errorOf(response, bytes) {
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > bytes) throw Error();
      chunks.push(chunk);
    }
    const { code, type } = JSON.parse(Buffer.concat(chunks).toString()).error;
    return { code, type };
  } catch {
    return {};
  }
}

/**
 * What a 429 of the API means: the public name of a limit that lasts, or the `cut` of a request to send again.
 * `explained` is false when nothing says which of the two it is. Its text never leaves this function.
 */
export async function limitOf(response, bytes) {
  const error = await errorOf(response, bytes);
  const { headers } = response;
  const name = lastingLimit(error) ?? (headers.get('x-should-retry') === 'false' ? reached : undefined);
  return { name, cut: new CutRequest(askedWait(headers)), explained: passing.has(error.code) };
}

/**
 * What a failure means when the API announces it in a stream it had already opened. The limits are those of a 429. An
 * error of the server or an overload passes, as it does before the stream. Any other code, or none, is final: a prompt,
 * an image or a policy that is refused would be refused again, and each attempt can be paid for.
 * https://developers.openai.com/api/reference/resources/responses/streaming-events (`response.failed`, `error`)
 * https://developers.openai.com/api/docs/guides/rate-limits, "Handle rapid traffic increases and model overload"
 */
export function failureOf(reason) {
  const { code } = reason;
  const passes = passing.has(code) || code === 'server_error' || code === 'server_is_overloaded';
  return { name: lastingLimit(reason), cut: passes ? new CutRequest() : undefined };
}

async function* carried(body, signal) {
  try {
    yield* body;
  } catch (error) {
    throw cutBy(error, signal);
  }
}

/** One attempt. A lost connection and a server error are a `CutRequest`, in the text of the reply too. */
export async function attempt(transport, url, options) {
  const response = await transport(url, options).catch((error) => {
    throw cutBy(error, options.signal);
  });
  const { status, headers, body } = response;
  // Refused at its status, like any other: its text may never end.
  if (status >= 500 && headers.get('x-should-retry') !== 'false') {
    body.cancel().catch(() => {});
    throw new CutRequest(askedWait(headers));
  }
  return status === 200
    ? new Response(ReadableStream.from(carried(body, options.signal)), { status, headers })
    : response;
}

/**
 * Waits before each new attempt: what the server asked for, and never less than a delay that doubles, drawn at random so
 * that the members of a panel do not come back together. A server that always asks for a short delay is then not asked
 * at that pace for the hours a session can last. No number of attempts ends it: `signal` does, with the turn. The first
 * delay is the one Claude Code documents (`CLAUDE_CODE_OVERLOADED_RETRY_BASE_DELAY_MS`).
 */
export function patience(signal, sleep = delay) {
  let next = 500;
  return async ({ wait = 0 }) => {
    const drawn = next * (0.5 + Math.random() / 2);
    next *= 2;
    // A longer timer of Node ends at once. A turn is always shorter.
    await sleep(Math.min(Math.max(wait, drawn), LONGEST_TIMER_SECONDS * 1000), undefined, { signal });
  };
}

/**
 * One attempt of an identity request, whose small reply is read here so that a cut in its text is one more attempt. A
 * 429 there is about the rate alone: neither GitHub nor the exchange bills anything.
 */
export async function identityReply(transport, url, options) {
  const response = await attempt(transport, url, options);
  const { status, headers } = response;
  if (status === 429 && headers.get('x-should-retry') !== 'false') {
    response.body.cancel().catch(() => {});
    throw new CutRequest(askedWait(headers));
  }
  // One that is refused at its status is left unread.
  return status === 200 ? new Response(await response.arrayBuffer(), response) : response;
}

/** Plays `ask` until it is not cut. For the requests that cost nothing and can be repeated: identity and count. */
export async function untilServed(ask, signal) {
  const pause = patience(signal);
  for (;;) {
    try {
      return await ask();
    } catch (error) {
      if (!(error instanceof CutRequest)) throw error;
      await pause(error);
    }
  }
}
