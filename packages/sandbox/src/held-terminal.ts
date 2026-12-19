// What a terminal holds before a gate asks (journal §333). A terminal in its usual mode gives one line per read: what
// it still holds after the first line is not in the stream yet, and the stream cannot say when the terminal holds
// nothing more. In raw mode the terminal gives all it holds, the lines and a line begun; read through a descriptor that
// does not wait, it says it holds nothing by `EAGAIN`, a fact, not a delay.
import { readSync } from 'node:fs';
import type { Readable } from 'node:stream';
import { ReadStream } from 'node:tty';

/** The mode of a terminal: a line per read in its usual mode, all it holds in raw mode. */
export interface TerminalMode {
  readonly isRaw: boolean;
  setRawMode(raw: boolean): unknown;
}

/** A terminal that says what it holds: takes it now, without waiting, and gives the count of bytes, 0 once none. */
export interface HeldTerminal extends TerminalMode {
  takeHeld(): number;
}

/** At most what one read takes; the terminal gives the rest to the next. */
const HELD_BYTES = 65_536;

/**
 * Takes what the terminal of `fd`, a descriptor that does not wait, holds now: 0 once it holds nothing (`EAGAIN`). Any
 * other failure passes as it is.
 */
export function takeHeld(fd: number, read: (fd: number, bytes: Buffer) => number = readSync): number {
  try {
    return read(fd, Buffer.alloc(HELD_BYTES));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EAGAIN') throw error;
    return 0;
  }
}

/**
 * The descriptor libuv reads a terminal stream through: for a terminal it opens the device again by its name and makes
 * that descriptor not wait (`uv_tty_init`), so it reads the very terminal of the stream. Node does not publish it
 * (`ReadStream` in @types/node has no descriptor); a stream without one is refused by name.
 */
function handleDescriptor(input: ReadStream): number {
  const fd = (input as unknown as { readonly _handle?: { readonly fd?: unknown } })._handle?.fd;
  if (typeof fd !== 'number' || fd < 0)
    throw new Error('GATE_TERMINAL_UNREADABLE: the terminal has no descriptor');
  return fd;
}

/**
 * How to take what the terminal behind `input` holds: a stream that says it, or a terminal of the process. A gate asks
 * at a terminal alone (its command refuses any other input before): any other stream is refused by name, never read as
 * if it held nothing.
 */
export function heldTake(input: Readable): () => number {
  const held = input as Readable & Partial<HeldTerminal>;
  if (typeof held.takeHeld === 'function') return () => held.takeHeld!();
  if (!(input instanceof ReadStream)) throw new Error('GATE_TERMINAL_UNREADABLE: the input is no terminal');
  const fd = handleDescriptor(input);
  return () => takeHeld(fd);
}

/**
 * Drops all the terminal holds (journal §333): raw for that time, so that each line it holds and a line begun can be
 * taken by `take`, until it holds none; its mode is the one it had after, whatever happens.
 */
export function dropHeld(terminal: TerminalMode, take: () => number): void {
  const raw = terminal.isRaw;
  terminal.setRawMode(true);
  try {
    while (take() > 0);
  } finally {
    terminal.setRawMode(raw);
  }
}
