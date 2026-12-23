import { jsonOf } from './upstream-reason.js';

/**
 * The scalars of a JSON text at the places a caller names, read as its bytes come (issue 333). Nothing else of the text
 * is held: an answer of the upstream is as long as its model writes it, the API gives it no greatest length, and a text
 * longer than the longest string of Node cannot be read whole.
 */
export interface FieldReader {
  /** Takes the next bytes of the text, cut anywhere. */
  add(bytes: Buffer): void;
  /** Once the text ended, the value at each place, in the order of `places`; `undefined` at a place that holds none. */
  end(): readonly unknown[];
}

/** A container of the text that is still open: the key it is at, and whether a string that comes next in it is a key. */
interface Open {
  readonly object: boolean;
  awaitsKey: boolean;
  key?: unknown;
}

/** The bytes that JSON gives a role outside a string. source: RFC 8259, §2. */
const [QUOTE, COMMA, COLON, BACKSLASH] = Buffer.from('",:\\');
const OPENS = Buffer.from('{[');
const CLOSES = Buffer.from('}]');
const BLANKS = Buffer.from('\t\n\r ');

/**
 * A reader of the scalars at `places`, each the keys that lead to it from the root. Of a scalar or a key longer than
 * `bound` bytes nothing is read. A text that stops before its end, or that holds what is not JSON where a place could
 * be, gives nothing.
 */
export function fieldReader(places: readonly (readonly string[])[], bound: number): FieldReader {
  const found: unknown[] = places.map(() => undefined);
  const deepest = Math.max(...places.map((place) => place.length));
  /** The open containers, from the root at 1 down to `deepest`; what is below holds no place. */
  const open: Open[] = [];
  let depth = 0;
  let quoted = false;
  let escaped = false;
  let broken = false;
  /** The bytes of the scalar or the key being read, while they can be of use, and how many came. */
  let token: number[] = [];
  let length = 0;

  const take = (byte: number): void => {
    length += 1;
    if (length <= bound && depth <= deepest) token.push(byte);
    else if (token.length > 0) token = [];
  };
  /** Ends the scalar or the key being read, if there is one. */
  const close = (): void => {
    if (length === 0) return;
    const value = token.length === 0 ? undefined : jsonOf(Buffer.from(token).toString('utf8'));
    broken ||= token.length > 0 && value === undefined;
    token = [];
    length = 0;
    const container = open[depth];
    if (container?.awaitsKey) container.key = value;
    else
      places.forEach((place, index) => {
        if (place.length === depth && place.every((key, at) => open[at + 1]?.key === key))
          found[index] = value;
      });
  };
  const structure = (byte: number): void => {
    close();
    if (OPENS.includes(byte)) {
      depth += 1;
      const object = byte === OPENS[0];
      if (depth <= deepest) open[depth] = { object, awaitsKey: object };
    } else if (CLOSES.includes(byte)) depth -= 1;
    else if (depth <= deepest && open[depth] !== undefined)
      open[depth]!.awaitsKey = byte === COMMA && open[depth]!.object;
  };
  const read = (byte: number): void => {
    if (quoted) {
      take(byte);
      quoted = escaped || byte !== QUOTE;
      escaped = !escaped && byte === BACKSLASH;
    } else if (byte === COMMA || byte === COLON || OPENS.includes(byte) || CLOSES.includes(byte))
      structure(byte);
    else if (length > 0 || !BLANKS.includes(byte)) {
      quoted = byte === QUOTE;
      take(byte);
    }
  };
  return {
    add: (bytes) => {
      for (const byte of bytes) read(byte);
    },
    end: () => {
      close();
      return broken || quoted || depth !== 0 ? places.map(() => undefined) : found;
    },
  };
}
