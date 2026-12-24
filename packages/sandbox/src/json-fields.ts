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

/** What the keys on the way to a place lead to, and the scalar that the text holds there. */
interface Step {
  readonly next: Map<unknown, Step>;
  value?: unknown;
}

/** An open container on the way to a place: the key it is at, and whether a string that comes next in it is a key. */
interface Open {
  readonly step: Step;
  readonly object: boolean;
  awaitsKey: boolean;
  key?: unknown;
}

/** The bytes that JSON gives a role outside a string. source: RFC 8259, §2. */
const byteOf = (mark: string): number => mark.charCodeAt(0);
const QUOTE = byteOf('"');
const COMMA = byteOf(',');
const COLON = byteOf(':');
const BACKSLASH = byteOf('\\');
const OPENS = Buffer.from('{[');
const CLOSES = Buffer.from('}]');
const BLANKS = Buffer.from('\t\n\r ');

const newStep = (): Step => ({ next: new Map() });

/** The step that `place` ends at, from `root` on; those that are not there yet are made. */
const stepAt = (root: Step, place: readonly string[]): Step =>
  place.reduce((from, key) => {
    const to = from.next.get(key) ?? newStep();
    from.next.set(key, to);
    return to;
  }, root);

/**
 * A reader of the scalars at `places`, each the keys that lead to it from the root. Of a scalar or a key longer than
 * `bound` bytes nothing is read. A text that stops before its end, or that has something else than JSON for a key or a
 * scalar of a container on the way to a place, gives nothing.
 */
export function fieldReader(places: readonly (readonly string[])[], bound: number): FieldReader {
  const root = newStep();
  const ends = places.map((place) => stepAt(root, place));
  /** The open containers on the way to a place, from the root, and how many are open below them. */
  const open: Open[] = [];
  let below = 0;
  let quoted = false;
  let escaped = false;
  let broken = false;
  /** The bytes of the scalar or the key being read; `undefined` once they are too many. */
  let token: number[] | undefined = [];

  const take = (bytes: Uint8Array): void => {
    if (token === undefined || below > 0) return;
    if (token.length + bytes.length > bound) token = undefined;
    else for (const byte of bytes) token.push(byte);
  };
  /** Where the value that comes next stands, `undefined` when it leads to no place. */
  const here = (): Step | undefined => {
    const container = open.at(-1);
    return container === undefined ? root : container.step.next.get(container.key);
  };
  /** Ends the scalar or the key being read, if there is one. */
  const close = (): void => {
    const bytes = token;
    token = [];
    if (bytes?.length === 0) return;
    const value = bytes && jsonOf(Buffer.from(bytes).toString('utf8'));
    broken ||= bytes !== undefined && value === undefined;
    const container = open.at(-1);
    const step = here();
    if (container?.awaitsKey) container.key = value;
    else if (step !== undefined) step.value = value;
  };
  const opens = (object: boolean): void => {
    const step = here();
    if (step === undefined) below += 1;
    else open.push({ step, object, awaitsKey: object });
  };
  const closes = (): void => {
    if (below > 0) below -= 1;
    else broken ||= open.pop() === undefined;
  };
  const separates = (byte: number): void => {
    const container = open.at(-1);
    if (container !== undefined && below === 0) container.awaitsKey = byte === COMMA && container.object;
  };
  const outsideString = (byte: number): void => {
    const separator = byte === COMMA || byte === COLON;
    if (separator || OPENS.includes(byte) || CLOSES.includes(byte)) {
      close();
      if (separator) separates(byte);
      else if (CLOSES.includes(byte)) closes();
      else opens(byte === OPENS[0]);
    } else if (token?.length !== 0 || !BLANKS.includes(byte)) {
      quoted = byte === QUOTE;
      take(Uint8Array.of(byte));
    }
  };
  return {
    add: (bytes) => {
      const characters = bytes.toString('latin1');
      const marks = /["\\]/g;
      for (let at = 0; at < bytes.length; at += 1) {
        if (!quoted) outsideString(bytes[at]!);
        else if (escaped) {
          take(bytes.subarray(at, at + 1));
          escaped = false;
        } else {
          // What a string holds up to its next quote or backslash is taken at once.
          marks.lastIndex = at;
          const end = marks.exec(characters)?.index ?? bytes.length;
          take(bytes.subarray(at, end + 1));
          quoted = bytes[end] !== QUOTE;
          escaped = bytes[end] === BACKSLASH;
          at = end;
        }
      }
    },
    end: () => {
      close();
      const whole = !broken && open.length === 0;
      return ends.map(({ value }) => (whole ? value : undefined));
    },
  };
}
