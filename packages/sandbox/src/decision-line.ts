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

/** A turn of the event loop that polls the terminal: what it held when asked is read into the stream by then. */
const polled = () => new Promise<void>((resolve) => setImmediate(() => setImmediate(resolve)));

/**
 * Drops what was typed before a gate shows what it asks (journal §333): the rest of a line read before, and what the
 * terminal held, asked for (`read(0)`) and read into the stream within a turn of the loop that polls it. A `read()`
 * without a size takes the whole buffer of a stream of bytes, as the terminal's is.
 */
export async function discardTypeahead(input: Readable): Promise<void> {
  input.read(0);
  await polled();
  input.read();
}

/**
 * The decision typed at a gate once `ask` has shown what it asks (journal §333): what was typed before is dropped, and
 * an empty line asks again (`ask(true)`), so only a word typed after the question decides; `null` at end of input or
 * past the bound.
 */
export async function readGateDecision(
  input: Readable,
  ask: (again: boolean) => void,
): Promise<string | null> {
  await discardTypeahead(input);
  ask(false);
  for (;;) {
    const line = await readApprovalLine(input);
    if (line === null || line.trim() !== '') return line;
    ask(true);
  }
}
