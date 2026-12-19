// One bounded terminal line: a decision (accept an intent or a specification, approve a Plan), or the operator's
// answer to a question of Spec (journal §333).
import type { Readable } from 'node:stream';
import { dropHeld, heldTake, type TerminalMode } from './held-terminal.js';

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
    // What follows the line in the same chunk is the next answer's: it goes back to the stream, unread (nothing, when
    // the line ends the chunk: a stream takes no empty chunk back).
    input.unshift(bytes.subarray(newline + 1));
    return line.toString('utf8', 0, length).replace(/\r$/, '');
  }
  // An incomplete line at EOF is not an explicit confirmation.
  return null;
}

/** A decision is one short word. */
export function readApprovalLine(input: Readable): Promise<string | null> {
  return readTerminalLine(input, 64);
}

/**
 * Drops what was typed before a gate shows what it asks (journal §333): what the stream read from the terminal before
 * (a `read()` without a size takes the whole buffer of a stream of bytes, as the terminal's is), then all the terminal
 * still holds (`dropHeld`). Both are taken without a turn of the loop, so nothing typed after the prompt is dropped.
 */
export function discardTypeahead(input: Readable): void {
  input.read();
  dropHeld(input as Readable & TerminalMode, heldTake(input));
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
  discardTypeahead(input);
  ask(false);
  for (;;) {
    const line = await readApprovalLine(input);
    if (line === null || line.trim() !== '') return line;
    ask(true);
  }
}
