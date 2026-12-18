import { findCredential } from './credential-shapes.js';
import { quoted } from './quoted.js';

/**
 * Why the upstream refused an answer, as the host keeps it and tells it to the operator (docs/design/journal/284.md).
 * The error body of the API is documented as `{"type":"error","error":{"type":…,"message":…},"request_id":…}`, and
 * the answer carries a `request-id` header. The upstream is the API over TLS, a faithful one: it already holds the
 * credential it receives, and its messages may reflect parts of the request as they are (the model asked for, the value
 * of an `anthropic-beta` header). So the message is bounded, then quoted by `quoted` (control, bidirectional and
 * zero-width characters written as `\uXXXX`), and withheld whole when it carries, as it is, a credential of the
 * request (the one the relay sent, the key its caller presented) or a credential shape; a type or a request id that
 * carries one is not kept. A credential changed on its way (cut, encoded, a part of it) is not recognised. The
 * request itself, its body and its headers, is never kept.
 */
export interface UpstreamReason {
  /** The message of the upstream, its first `MESSAGE_BOUND` code points, `…` after a cut, as `quoted` writes it. */
  readonly error_message?: string;
  /**
   * A message withheld, never its text: `credential` for a credential of the request it carried, `body-over-bound` for
   * a body not read, or the name of the credential shape it carried.
   */
  readonly error_message_withheld?: string;
  /** The `request-id` of the answer, or the `request_id` of its body: the first that is an identifier and no credential. */
  readonly request_id?: string;
}

/** The code points of the message kept, before it is quoted. */
export const MESSAGE_BOUND = 300;
/** The bytes of an error body the relay reads for its reason; past them it reads none (an error of the API is small). */
export const ERROR_BODY_BOUND = 65536;
/**
 * The code units read past those a bounded text can keep, for a credential that starts within them: more than the
 * longest credential of a request (an API key or an OAuth token, about 108; a session token, 64) and any shape.
 */
const CREDENTIAL_REACH = 1024;
/** The `error_type` of a refusal of the relay itself, by its request policy: no answer of the upstream. */
export const POLICY_REFUSAL = 'refused_by_policy';
/** The withheld name of a message that carries a credential of the request. */
const CREDENTIAL = 'credential';
/** The withheld name of the message of a body over `ERROR_BODY_BOUND`, which is not read. */
const BODY_OVER_BOUND = 'body-over-bound';
/** An `error.type` as the API writes them (`invalid_request_error`): kept as it is. */
const ERROR_TYPE = /^[a-z][a-z0-9_]{0,63}$/;
/** The code points of an `error.type` of any other form kept, before it is quoted. */
const TYPE_BOUND = 64;
/** A request id as the API writes them (`req_011CS…`). */
const REQUEST_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** The name of a credential shape, as `credential-shapes.json` writes them, or `credential` for the one sent. */
const SHAPE_NAME = /^[a-z][a-z-]{0,63}$/;

/**
 * What a record keeps of a text of the upstream: its first `bound` code points (never cut inside a surrogate pair),
 * `…` after a cut, quoted; or the name of the credential it carries. Only its first code units are read: those that
 * can hold `bound` code points and one more, and `CREDENTIAL_REACH` past them, for a credential that starts within.
 */
function kept(
  text: string,
  bound: number,
  secrets: readonly string[],
): { readonly quote: string } | { readonly withheld: string } {
  const read = text.slice(0, 2 * (bound + 1) + CREDENTIAL_REACH);
  const withheld = credentialIn(read, secrets);
  if (withheld !== undefined) return { withheld };
  const points = Array.from(read);
  return { quote: quoted(points.length > bound ? `${points.slice(0, bound).join('')}…` : read) };
}

/**
 * Whether `text` is what `boundedQuote` writes for some text of at most `bound` code points and its `…`. Any value but
 * a string fails the last comparison, which is strict.
 */
function isBoundedQuote(text: unknown, bound: number): boolean {
  let value: unknown;
  try {
    value = JSON.parse(text as string);
  } catch {
    return false;
  }
  return typeof value === 'string' && Array.from(value).length <= bound + 1 && quoted(value) === text;
}

/**
 * What `text` carries of a credential: `credential` when it holds one of `secrets` (the credentials of the request), else
 * the name of the credential shape it holds (`credential-shapes.json`), else undefined.
 */
function credentialIn(text: string, secrets: readonly string[]): string | undefined {
  return secrets.some((secret) => text.includes(secret)) ? CREDENTIAL : findCredential(text);
}

/**
 * The `error.type` a record keeps: an identifier as it is, any other text bounded and quoted; none when it carries one
 * of `secrets` (the credentials of the request) or a credential shape.
 */
export function errorTypeOf(value: unknown, secrets: readonly string[]): string | undefined {
  if (typeof value !== 'string') return undefined;
  const type = kept(value, TYPE_BOUND, secrets);
  if ('withheld' in type) return undefined;
  return ERROR_TYPE.test(value) ? value : type.quote;
}

/** The body read as JSON; `{}` for one that is not JSON, or is `null`. A string or a number has none of its fields. */
function bodyOf(body: string): { error?: { message?: unknown }; request_id?: unknown } {
  try {
    return (JSON.parse(body) as { error?: { message?: unknown }; request_id?: unknown } | null) ?? {};
  } catch {
    return {};
  }
}

/**
 * The reason of an error answer: its message, bounded and quoted, or withheld when it carries one of `secrets` (the
 * credentials of the request) or a credential shape; its request id, from the header first. A body that is not JSON,
 * or names none of them, gives nothing of them: never the raw body. `null` for a body over `ERROR_BODY_BOUND`, not
 * read: its message is withheld by `body-over-bound`.
 */
export function upstreamReason(
  body: string | null,
  header: string | readonly string[] | undefined,
  secrets: readonly string[],
): UpstreamReason {
  const json = body === null ? {} : bodyOf(body);
  const message = json.error?.message;
  const text = typeof message === 'string' ? kept(message, MESSAGE_BOUND, secrets) : undefined;
  const id = [header, json.request_id].find(
    (value): value is string =>
      typeof value === 'string' && REQUEST_ID.test(value) && credentialIn(value, secrets) === undefined,
  );
  return {
    ...(body === null && { error_message_withheld: BODY_OVER_BOUND }),
    ...(text !== undefined &&
      ('withheld' in text ? { error_message_withheld: text.withheld } : { error_message: text.quote })),
    ...(id !== undefined && { request_id: id }),
  };
}

/** A field of a record in the one form the proxy writes it, `<key> unreadable` in any other; undefined when missing. */
function shown(
  line: Record<string, unknown>,
  key: string,
  form: (value: unknown) => boolean,
  text: (value: string) => string,
): string | undefined {
  const value = line[key];
  if (value === undefined) return undefined;
  return form(value) ? text(value as string) : `${key} unreadable`;
}

const matching = (pattern: RegExp) => (value: unknown) => typeof value === 'string' && pattern.test(value);
const same = (value: string) => value;

/**
 * What the operator reads of one refused answer, from a record of the usage journal: `400 invalid_request_error
 * "Your credit balance is too low…" request-id req_…`. The record is data, read with no trust: each field is shown
 * only in the form the proxy writes it (an integer status, an identifier or a bounded quote for the type, a bounded
 * quote for the message, a shape name, an identifier for the request id); any other is named unreadable, never shown.
 * Undefined for a record that is not a refused answer of the upstream: no integer status of 400 or more, or a refusal
 * of the proxy itself by its policy (`POLICY_REFUSAL`).
 */
export function refusalText(record: unknown): string | undefined {
  const line = record as { status?: unknown; error_type?: unknown } | null;
  const status = line?.status;
  if (!Number.isInteger(status) || (status as number) < 400 || line?.error_type === POLICY_REFUSAL)
    return undefined;
  return refusalLine(record as object, status as number);
}

/** What the operator reads of a record whose status, `status`, is a refusal: each field as `refusalText` shows it. */
export function refusalLine(record: object, status: number): string {
  const line = record as Record<string, unknown>;
  const type = (value: unknown) => matching(ERROR_TYPE)(value) || isBoundedQuote(value, TYPE_BOUND);
  const withheld = (name: string) =>
    name === CREDENTIAL
      ? 'message withheld: it carries a credential of the request'
      : name === BODY_OVER_BOUND
        ? `message not read: the error body is over ${ERROR_BODY_BOUND} bytes`
        : `message withheld: it carries a credential shape (${name})`;
  return [
    String(status),
    shown(line, 'error_type', type, same) ?? 'no error type',
    shown(line, 'error_message_withheld', matching(SHAPE_NAME), withheld) ??
      shown(line, 'error_message', (value) => isBoundedQuote(value, MESSAGE_BOUND), same) ??
      'no error message',
    shown(line, 'request_id', matching(REQUEST_ID), (id) => `request-id ${id}`) ?? 'no request-id',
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
