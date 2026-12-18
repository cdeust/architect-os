import { MODEL_NAME } from '@architect-os/contracts';
import { findCredential } from './credential-shapes.js';
import { quoted } from './quoted.js';

/**
 * Why the upstream refused an answer, as the host keeps it and tells it to the operator (docs/design/journal/284.md).
 * The error body of the API is documented as `{"type":"error","error":{"type":…,"message":…},"request_id":…}`, and
 * the answer carries a `request-id` header. The upstream is the API over TLS, a faithful one: it already holds the
 * credential it receives, and its messages reflect parts of the request as they are (the model asked for, the value
 * of an `anthropic-beta` header). What it reflects, the session wrote: a session may send a part of its own token, in
 * any case, as its model. So the message is bounded, then quoted by `quoted` (control, bidirectional and format
 * characters, U+200B among them, written as `\uXXXX`), and withheld whole when it carries a credential of the request (the one the relay
 * sent, the key its caller presented; `RequestSecrets`) or a credential shape; a type or a request id that carries one
 * is not kept. A credential the session cut into pieces shorter than `FRAGMENT` between visible characters, or encoded, is not
 * recognised. The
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
 * The consecutive characters of a credential of the request, in any case, that withhold a text holding them: a random
 * credential shares none of its runs of 16 with a message of the API, and a session cannot cut one in longer pieces
 * without them being recognised.
 */
const FRAGMENT = 16;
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
/** The code points of a model a record keeps: past them, it is cut and quoted (`MODEL_NAME` has no bound of its own). */
const MODEL_BOUND = 128;
/** The name of a credential shape, as `credential-shapes.json` writes them, or `credential` for the one sent. */
const SHAPE_NAME = /^[a-z][a-z-]{0,63}$/;

/**
 * The credentials of a request, as a record of its answer looks for them: the one the relay sent upstream, and the key
 * its caller presented (a session or task token).
 */
export interface RequestSecrets {
  /**
   * Whether `text`, read as `folded` reads it, holds `FRAGMENT` consecutive characters of one of the credentials, or the
   * whole of one that is shorter.
   */
  readonly carriedBy: (text: string) => boolean;
}

/**
 * The characters a reader does not see: format characters and default ignorables (U+200B, U+034F, U+FE0F, U+3164…).
 * Local until the contract's `unseenCharacters` lands with #299: then one class for every reader (journal 284).
 */
const UNSEEN = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
/**
 * A text as a credential is looked for in it, each character on its own, never composed with its neighbours: unseen
 * characters removed, then compatibility forms decomposed (NFKD) and their marks removed. NFKC would compose a mark
 * with the character before it, and break a run that the quote still writes whole. Case is kept: shapes need it.
 */
const bare = (text: string) => text.replace(UNSEEN, '').normalize('NFKD').replace(/\p{M}/gu, '');
/**
 * A bare text in one case, to compare credentials in any case: lower then upper, since `ẞ` has no upper of its own
 * (`ẞ`, `ß` and `ss` all read `SS`; `ı` reads `I`, as `i` does).
 */
const folded = (text: string) => bare(text).toLowerCase().toUpperCase();

/** The runs of `size` consecutive code units of `text`, in order; none for a text shorter than `size`. */
function runsOf(text: string, size: number): string[] {
  const runs: string[] = [];
  for (let end = size; end <= text.length; end += 1) runs.push(text.slice(end - size, end));
  return runs;
}

/**
 * The credentials `secrets` as `RequestSecrets`. Their runs of `FRAGMENT` characters are cut once, at the first text
 * looked at, never for an answer that names no error; a text is then cut in runs the same way, once per length of
 * run, and each run looked for in a set.
 */
export function requestSecrets(secrets: readonly string[]): RequestSecrets {
  let runs: { readonly grams: ReadonlySet<string>; readonly sizes: ReadonlySet<number> } | undefined;
  const cut = () => {
    const grams = new Set<string>();
    const sizes = new Set<number>();
    for (const secret of secrets.map(folded)) {
      const size = Math.min(FRAGMENT, secret.length);
      sizes.add(size);
      for (const run of runsOf(secret, size)) grams.add(run);
    }
    return { grams, sizes };
  };
  return {
    carriedBy: (text) => {
      const { grams, sizes } = (runs ??= cut());
      const seen = folded(text);
      for (const size of sizes) if (runsOf(seen, size).some((run) => grams.has(run))) return true;
      return false;
    },
  };
}

/**
 * The first `bound` code points of `text`, never cut inside a surrogate pair, and whether it holds more. The text is
 * read up to the first code point past them, and no further: the bound of the work, whatever its length.
 */
function cutAt(text: string, bound: number): { readonly cut: string; readonly over: boolean } {
  let cut = '';
  let count = 0;
  for (const point of text) {
    if (count === bound) return { cut, over: true };
    cut += point;
    count += 1;
  }
  return { cut, over: false };
}

/**
 * What a record keeps of a text of the upstream: its first `bound` code points (`cutAt`), `…` after a cut, quoted, and
 * whether they are the whole text; or the name of the credential it carries, with no quote and nothing whole. The
 * decision is made on what comes out, the text as it is cut, and on nothing else: a run of a credential that the cut
 * splits leaves at most 15 of its characters in the quote.
 */
type Kept =
  | { readonly quote: string; readonly whole: boolean; readonly withheld?: undefined }
  | { readonly withheld: string; readonly whole: false; readonly quote?: undefined };

function kept(text: string, bound: number, secrets: RequestSecrets): Kept {
  const { cut, over } = cutAt(text, bound);
  const withheld = credentialIn(cut, secrets);
  if (withheld !== undefined) return { withheld, whole: false };
  return { quote: quoted(over ? `${cut}…` : cut), whole: !over };
}

/** The value of a JSON text; undefined for a text that is not JSON. */
function jsonOf(text: string): unknown {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // Not JSON: the text has no value.
  }
  return value;
}

/**
 * Whether `text` is what `kept` writes for some text of at most `bound` code points and its `…`. A text that
 * is not JSON has no value, and any value but a string fails the last comparison, which is strict.
 */
function isBoundedQuote(text: unknown, bound: number): boolean {
  const value = jsonOf(text as string);
  return typeof value === 'string' && Array.from(value).length <= bound + 1 && quoted(value) === text;
}

/**
 * What `text` carries of a credential: `credential` when it carries one of `secrets` (the credentials of the request),
 * else the name of the credential shape it holds (`credential-shapes.json`), else undefined.
 */
function credentialIn(text: string, secrets: RequestSecrets): string | undefined {
  return secrets.carriedBy(text) ? CREDENTIAL : findCredential(bare(text));
}

/**
 * A text of the upstream a record keeps in a field: as it is when it has the form `form` and holds in `bound` code
 * points, so that it was searched whole; any other text bounded to `bound` code points and quoted; none when it is no
 * string, or carries one of `secrets` (the credentials of the request) or a credential shape.
 */
function fieldOf(value: unknown, form: RegExp, bound: number, secrets: RequestSecrets): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = kept(value, bound, secrets);
  return form.test(value) && text.whole ? value : text.quote;
}

/** The `error.type` a record keeps (`fieldOf`): an identifier as the API writes them as it is. */
export function errorTypeOf(value: unknown, secrets: RequestSecrets): string | undefined {
  return fieldOf(value, ERROR_TYPE, TYPE_BOUND, secrets);
}

/**
 * The `model` a record keeps of an answer (`fieldOf`): a name of the form of the contracts (`MODEL_NAME`) as it is, so
 * that the sums per model group it; none for an answer that names none, or a model that carries a credential.
 */
export function modelOf(value: unknown, secrets: RequestSecrets): { readonly model?: string } {
  const model = fieldOf(value, MODEL_NAME, MODEL_BOUND, secrets);
  return model === undefined ? {} : { model };
}

/**
 * The fields `T` of a JSON text, each read as it comes: `{}` for a text that is not JSON, or is `null`, the one value of
 * which no field can be read. A field of an array, a number, a string or a boolean reads as undefined: it has none of
 * them, and reading it raises nothing. The only error caught is that of the parse (`jsonOf`).
 */
export function jsonFieldsOf<T extends object>(text: string): T {
  return (jsonOf(text) ?? {}) as T;
}

/** The request id among `values`, in order: the first that is an identifier and carries no credential. */
function requestIdOf(values: readonly unknown[], secrets: RequestSecrets): { readonly request_id?: string } {
  const id = values.find(
    (value): value is string =>
      typeof value === 'string' && REQUEST_ID.test(value) && credentialIn(value, secrets) === undefined,
  );
  return id === undefined ? {} : { request_id: id };
}

/**
 * The reason of an error answer: its message, bounded and quoted, or withheld when it carries one of `secrets` (the
 * credentials of the request) or a credential shape; its request id, from the header first. A body that is not JSON,
 * or names none of them, gives nothing of them: never the raw body. `null` for a body over `ERROR_BODY_BOUND`, not
 * read: its message is withheld by `body-over-bound`, and its request id is the header's alone.
 */
export function upstreamReason(
  body: string | null,
  header: string | readonly string[] | undefined,
  secrets: RequestSecrets,
): UpstreamReason {
  if (body === null) return { error_message_withheld: BODY_OVER_BOUND, ...requestIdOf([header], secrets) };
  const json = jsonFieldsOf<{ error?: { message?: unknown }; request_id?: unknown }>(body);
  const message = json.error?.message;
  const text = typeof message === 'string' ? kept(message, MESSAGE_BOUND, secrets) : undefined;
  return {
    ...(text !== undefined &&
      (text.withheld !== undefined
        ? { error_message_withheld: text.withheld }
        : { error_message: text.quote })),
    ...requestIdOf([header, json.request_id], secrets),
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
  // A value that is no object, `null` among them, has none of the fields of a record.
  const line = (record ?? {}) as { status?: unknown; error_type?: unknown };
  const { status } = line;
  if (!Number.isInteger(status) || (status as number) < 400 || line.error_type === POLICY_REFUSAL)
    return undefined;
  return refusalLine(line, status as number);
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
    const shown = refusalText(jsonOf(text));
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
