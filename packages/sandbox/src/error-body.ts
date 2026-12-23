import { ERROR_BODY_BOUND } from './upstream-reason.js';

/**
 * The body of a refused answer of the upstream (status 400 or more) as the relay keeps it (docs/design/journal/284.md):
 * up to `ERROR_BODY_BOUND` bytes; past them, nothing of it is kept, not even what came before the bound. The bytes are
 * kept as they came, never decoded chunk by chunk. Of any other answer the relay keeps nothing (`usage-reader.ts`).
 */
export interface ErrorBody {
  /** Takes the next chunk of the body. */
  add(chunk: Buffer): void;
  /** The bytes kept, as they came: the whole body, or none for a body over its bound. */
  bytes(): Buffer;
  /** The body read as UTF-8, once, from the bytes kept; `null` for a body over its bound, which is not read. */
  text(): string | null;
}

/** The body of a refused answer, empty until its chunks are added. */
export function errorBody(): ErrorBody {
  const parts: Buffer[] = [];
  let read = 0;
  const over = () => read > ERROR_BODY_BOUND;
  return {
    add: (chunk) => {
      read += chunk.length;
      if (over()) parts.length = 0;
      else parts.push(chunk);
    },
    bytes: () => Buffer.concat(parts),
    text: () => (over() ? null : Buffer.concat(parts).toString('utf8')),
  };
}
