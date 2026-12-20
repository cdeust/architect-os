import { ERROR_BODY_BOUND } from './upstream-reason.js';

/**
 * The body of an answer of the upstream as the relay keeps it (docs/design/journal/284.md). An answer of 2xx is kept
 * whole, for its usage. An error body (status 400 or more) is kept up to `ERROR_BODY_BOUND` bytes; past them, nothing
 * of it is kept, not even what came before the bound. The bytes are kept as they came, never decoded chunk by chunk.
 */
export interface AnswerBody {
  /** Takes the next chunk of the body. */
  add(chunk: Buffer): void;
  /** The bytes kept, as they came: the whole body, or none for an error body over its bound. */
  bytes(): Buffer;
  /** The body read as UTF-8, once, from the bytes kept; `null` for an error body over its bound, which is not read. */
  text(): string | null;
}

/** The body of an answer of status `status`, empty until its chunks are added. */
export function answerBody(status: number): AnswerBody {
  const parts: Buffer[] = [];
  let read = 0;
  const over = () => status >= 400 && read > ERROR_BODY_BOUND;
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
