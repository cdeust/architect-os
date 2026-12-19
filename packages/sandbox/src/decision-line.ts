// One bounded terminal line: a decision (accept an intent or a specification, approve a Plan), or the operator's
// answer to a question of Spec (journal §333).
import type { Readable } from 'node:stream';

/**
 * One line of at most `limit` bytes, its LF and a CR before it left out; `null` past the bound or at end of input. What
 * the stream gave after the line stays in it for the next read: one process reads several answers (journal §333).
 */
export async function readTerminalLine(input: Readable, limit: number): Promise<string | null> {
  const line = Buffer.alloc(limit);
  let length = 0;
  const stream: AsyncIterable<Buffer | string> = input.iterator({ destroyOnReturn: false });
  for await (const value of stream) {
    const bytes = Buffer.from(value);
    const newline = bytes.indexOf(0x0a);
    const count = newline < 0 ? bytes.length : newline;
    if (length + count > line.length) return null;
    bytes.copy(line, length, 0, count);
    length += count;
    if (newline < 0) continue;
    // What follows the line in the same chunk is the next answer's: it goes back to the stream, unread.
    if (newline + 1 < bytes.length) input.unshift(bytes.subarray(newline + 1));
    return line.toString('utf8', 0, length).replace(/\r$/, '');
  }
  // An incomplete line at EOF is not an explicit confirmation.
  return null;
}

/** A decision is one short word. */
export function readApprovalLine(input: Readable): Promise<string | null> {
  return readTerminalLine(input, 64);
}
