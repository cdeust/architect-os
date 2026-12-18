import { findCredential } from './credential-shapes.js';
import { quoted } from './quoted.js';

/**
 * Why the upstream refused an answer, as the host keeps it and tells it to the operator (docs/design/journal/284.md).
 * The error body of the API is documented as `{"type":"error","error":{"type":…,"message":…},"request_id":…}`, and
 * the answer carries a `request-id` header. Everything in it is the upstream's text: its message may reflect a part of
 * the request (the model asked for, the value of an `anthropic-beta` header), so it is bounded, then quoted by
 * `quoted` (control, bidirectional and zero-width characters written as `\uXXXX`), and withheld whole when it carries
 * the credential sent or a credential shape. Its type and its request id pass the same test: one that carries either
 * is not kept. The request itself, its body and its headers, is never kept.
 */
export interface UpstreamReason {
  /** The message of the upstream, its first `MESSAGE_BOUND` code points, `…` after a cut, as `quoted` writes it. */
  readonly error_message?: string;
  /** A message withheld: the name of the credential shape it carried, never its text. */
  readonly error_message_withheld?: string;
  /** The `request-id` of the answer, or the `request_id` of its body: the first that is an identifier and no credential. */
  readonly request_id?: string;
}

/** The code points of the message kept, before it is quoted. */
export const MESSAGE_BOUND = 300;
/** An `error.type` as the API writes them (`invalid_request_error`): kept as it is. */
const ERROR_TYPE = /^[a-z][a-z0-9_]{0,63}$/;
/** The code points of an `error.type` of any other form kept, before it is quoted. */
const TYPE_BOUND = 64;
/** A request id as the API writes them (`req_011CS…`). */
const REQUEST_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** The name of a credential shape, as `credential-shapes.json` writes them, or `credential` for the one sent. */
const SHAPE_NAME = /^[a-z][a-z-]{0,63}$/;

/** `text` cut to its first `bound` code points (never inside a surrogate pair), `…` after a cut, then quoted. */
function boundedQuote(text: string, bound: number): string {
  const points = Array.from(text);
  return quoted(points.length > bound ? `${points.slice(0, bound).join('')}…` : text);
}

/** Whether `text` is what `boundedQuote` writes for some text of at most `bound` code points and its `…`. */
function isBoundedQuote(text: unknown, bound: number): text is string {
  if (typeof text !== 'string') return false;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return false;
  }
  return typeof value === 'string' && Array.from(value).length <= bound + 1 && quoted(value) === text;
}

/**
 * What `text` carries of a credential: `credential` when it holds one of `secrets` (the credential sent upstream), else
 * the name of the credential shape it holds (`credential-shapes.json`), else undefined.
 */
function credentialIn(text: string, secrets: readonly string[]): string | undefined {
  return secrets.some((secret) => text.includes(secret)) ? 'credential' : findCredential(text);
}

/**
 * The `error.type` a record keeps: an identifier as it is, any other text bounded and quoted; none when it carries one
 * of `secrets` (the credential sent upstream) or a credential shape.
 */
export function errorTypeOf(value: unknown, secrets: readonly string[]): string | undefined {
  if (typeof value !== 'string' || credentialIn(value, secrets) !== undefined) return undefined;
  return ERROR_TYPE.test(value) ? value : boundedQuote(value, TYPE_BOUND);
}

function bodyOf(body: string): { error?: { message?: unknown }; request_id?: unknown } {
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === 'object' && value !== null ? value : {};
  } catch {
    return {};
  }
}

/**
 * The reason of an error answer: its message, bounded and quoted, or withheld when it carries one of `secrets` (the
 * credential sent upstream) or a credential shape; its request id, from the header first. A body that is not JSON, or
 * names none of them, gives nothing of them: never the raw body.
 */
export function upstreamReason(
  body: string,
  header: string | readonly string[] | undefined,
  secrets: readonly string[],
): UpstreamReason {
  const json = bodyOf(body);
  const message = json.error?.message;
  const withheld = typeof message === 'string' ? credentialIn(message, secrets) : undefined;
  const id = [header, json.request_id].find(
    (value): value is string =>
      typeof value === 'string' && REQUEST_ID.test(value) && credentialIn(value, secrets) === undefined,
  );
  return {
    ...(typeof message === 'string' &&
      (withheld === undefined
        ? { error_message: boundedQuote(message, MESSAGE_BOUND) }
        : { error_message_withheld: withheld })),
    ...(id !== undefined && { request_id: id }),
  };
}

/** A field of a record, shown in the one form the proxy writes it; `unreadable` in any other; `absent` when missing. */
function shown(
  line: Record<string, unknown>,
  key: string,
  form: (value: unknown) => boolean,
  text: (value: string) => string,
  absent: string,
): string {
  const value = line[key];
  if (value === undefined) return absent;
  return form(value) ? text(value as string) : `${key} unreadable`;
}

const matching = (pattern: RegExp) => (value: unknown) => typeof value === 'string' && pattern.test(value);

/**
 * What the operator reads of one refused answer, from a record of the usage journal: `400 invalid_request_error
 * "Your credit balance is too low…" request-id req_…`. The record is data, read with no trust: each field is shown
 * only in the form the proxy writes it (an integer status, an identifier or a bounded quote for the type, a bounded
 * quote for the message, a shape name, an identifier for the request id); any other is named unreadable, never shown.
 * Undefined for a record that is not a refusal (no integer status of 400 or more).
 */
export function refusalText(record: unknown): string | undefined {
  if (typeof record !== 'object' || record === null || Array.isArray(record)) return undefined;
  const status = (record as Record<string, unknown>)['status'];
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 400) return undefined;
  return refusalLine(record, status);
}

/** What the operator reads of a record whose status, `status`, is a refusal: each field as `refusalText` shows it. */
export function refusalLine(record: object, status: number): string {
  const line = record as Record<string, unknown>;
  const type = (value: unknown) => matching(ERROR_TYPE)(value) || isBoundedQuote(value, TYPE_BOUND);
  const message =
    line['error_message_withheld'] === undefined
      ? shown(
          line,
          'error_message',
          (value) => isBoundedQuote(value, MESSAGE_BOUND),
          (value) => value,
          'no error message',
        )
      : shown(
          line,
          'error_message_withheld',
          matching(SHAPE_NAME),
          (name) =>
            name === 'credential'
              ? 'message withheld: it carries the credential sent'
              : `message withheld: it carries a credential shape (${name})`,
          'no error message',
        );
  return [
    String(status),
    shown(line, 'error_type', type, (value) => value, 'no error type'),
    message,
    shown(line, 'request_id', matching(REQUEST_ID), (id) => `request-id ${id}`, 'no request-id'),
  ].join(' ');
}

/** The refused answers among lines of the usage journal: how many, and what the operator reads of the last. */
export function refusalsOf(lines: readonly string[]): { readonly count: number; readonly last?: string } {
  let count = 0;
  let last: string | undefined;
  for (const text of lines) {
    let record: unknown;
    try {
      record = JSON.parse(text);
    } catch {
      continue;
    }
    const shown = refusalText(record);
    if (shown === undefined) continue;
    count += 1;
    last = shown;
  }
  return last === undefined ? { count } : { count, last };
}

/** The sentence that names them: `1 answer refused; the last: 400 …`, or undefined when none was (no last one). */
export function refusalsSentence(
  refusals: { readonly count: number; readonly last?: string },
  scope: string,
) {
  if (refusals.last === undefined) return undefined;
  const answers = refusals.count === 1 ? '1 answer' : `${refusals.count} answers`;
  return `${answers} ${scope} refused; the last: ${refusals.last}`;
}
