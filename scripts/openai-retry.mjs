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
 * Waits before each new attempt: what the server asked for, or else a delay that doubles, drawn at random so that the
 * members of a panel do not come back together. No number of attempts ends it: `signal` does, with the turn. The first
 * delay is the one Claude Code documents (`CLAUDE_CODE_OVERLOADED_RETRY_BASE_DELAY_MS`).
 */
export function patience(signal, sleep = delay) {
  let next = 500;
  return async ({ wait }) => {
    const drawn = next * (0.5 + Math.random() / 2);
    next *= 2;
    // A longer timer of Node ends at once. A turn is always shorter.
    await sleep(Math.min(wait ?? drawn, LONGEST_TIMER_SECONDS * 1000), undefined, { signal });
  };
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
