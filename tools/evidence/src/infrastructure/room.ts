import { constants } from 'node:buffer';

/**
 * The size of the largest file the process can hold with what it makes of it, in bytes: a guard of its memory, not a
 * length of what an author writes. The operator moves it with the memory of the machine and `--max-old-space-size`.
 */
export interface Room {
  /** A source: read, hashed, copied to the ledger. */
  text(): number;
  /** An answer or a rejection: parsed into objects of the heap. */
  json(): number;
}

/** The memory of the machine, and the limit the kernel sets this process: 0 when it sets none. In bytes. */
export interface Memory {
  readonly total: number;
  readonly limit: number;
}

/**
 * `heap`: what the heap of V8 can still take, in bytes. The memory is what the host has, not what is free now: the
 * kernel counts the files it caches as used, so that a busy moment would refuse for good a text the host can hold.
 */
export function roomOf({ total, limit }: Memory, heap: () => number): Room {
  const memory = limit === 0 ? total : Math.min(total, limit);
  // What Node holds in one text, https://nodejs.org/api/buffer.html#bufferconstantsmax_string_length.
  const longest = constants.MAX_STRING_LENGTH;
  return {
    // Its text, of two bytes a unit at most, and its bytes, when it is read then when it is written: three times. Node
    // holds a large text outside the heap of V8, which does not bound it: a text of 160 million units, of one byte then
    // of two, left a heap of 196 MB as it was (measured on 23 December 2026, Node 26.11.1).
    text: () => Math.min(longest, memory / 3),
    // Lists of `{}` parsed and refused, answers accepted, a key for every ten bytes: each held in 64 times its size
    // (measured on 23 December 2026, Node 26.11.1, 9 MB of each in a heap of 550 MB).
    json: () => Math.min(longest, heap() / 64),
  };
}
