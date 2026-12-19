// A terminal at which a person types (journal §333): each entry is typed once the host has asked, that is once the
// host wrote a prompt, a text that ends with a colon. A gate drops what was typed before it asked, so a scenario that
// types ahead says so: `ahead` is in the stream before the host reads it, `held` is what the terminal holds, not read
// yet. As a terminal does, it gives the stream one line of what it holds per read, a turn after the read asked, and a
// line begun not at all; in raw mode it gives all it holds. An entry is typed as given (its line feed included), in
// several chunks when it is a list; past the last entry, the next prompt ends the input.
import { Readable } from 'node:stream';

export interface Typing {
  /** The entries, typed one per prompt. */
  readonly entries: readonly (string | readonly string[])[];
  /** Standard input and standard error are not terminals. */
  readonly redirected?: boolean;
  /** Typed before the host runs: in the stream before its first read. */
  readonly ahead?: string;
  /** Held by the terminal, not read yet: a line per read, a turn after the read, all of it in raw mode. */
  readonly held?: string;
  /** Taking what the terminal holds fails with this message. */
  readonly heldFails?: string;
  /** The input ends after the last entry is typed, before any other prompt. */
  readonly closeAfter?: boolean;
}

export interface Typist {
  readonly stdin: Readable & { readonly isTTY: boolean; readonly isRaw: boolean };
  readonly stderr: { readonly isTTY: boolean; write(text: string): boolean };
  /** What the host showed on standard error, each typed line echoed after its prompt. */
  readonly written: () => string;
  /** The entries not typed. */
  readonly left: () => number;
  /** What the terminal still holds, and whether it was ever raw. */
  readonly held: () => string;
  readonly wasRaw: () => boolean;
}

const isPrompt = (text: string) => /:\s*$/.test(text);

export function typist(typing: Typing): Typist {
  const left = [...typing.entries];
  let held = typing.held ?? '';
  let raw = false;
  let wasRaw = false;
  let written = '';
  // One line in the usual mode, nothing of a line begun; all of it in raw mode. What is taken is held no more.
  const take = () => {
    const bytes = raw ? held : held.slice(0, held.indexOf('\n') + 1);
    held = held.slice(bytes.length);
    return bytes;
  };
  const terminal = Object.assign(
    new Readable({
      read() {
        setImmediate(() => {
          const bytes = take();
          if (bytes !== '') this.push(bytes);
        });
      },
    }),
    {
      isTTY: !typing.redirected,
      setRawMode(mode: boolean) {
        raw = mode;
        wasRaw ||= mode;
      },
      takeHeld() {
        if (typing.heldFails !== undefined) throw new Error(typing.heldFails);
        return take().length;
      },
    },
  );
  // A getter, not a value copied once: the mode is the one the host set last.
  const stdin = Object.defineProperty(terminal, 'isRaw', { get: () => raw }) as typeof terminal & {
    readonly isRaw: boolean;
  };
  if (typing.ahead !== undefined) stdin.push(typing.ahead);
  let ended = false;
  const end = () => {
    if (!ended) stdin.push(null);
    ended = true;
  };
  // Each chunk in its own turn, as a terminal gives what is typed: the stream does not join them.
  const chunks = (list: readonly string[]) => {
    const [chunk, ...rest] = list;
    if (chunk === undefined) return void (left.length === 0 && typing.closeAfter && end());
    // A terminal echoes what is typed, so what follows the prompt starts on its own line.
    written += chunk;
    stdin.push(chunk);
    setImmediate(() => chunks(rest));
  };
  const type = () => {
    if (ended) return;
    const next = left.shift();
    if (next === undefined) return end();
    chunks(typeof next === 'string' ? [next] : next);
  };
  const stderr = {
    isTTY: !typing.redirected,
    write(text: string) {
      written += text;
      if (isPrompt(text)) setImmediate(type);
      return true;
    },
  };
  return {
    stdin,
    stderr,
    written: () => written,
    left: () => left.length,
    held: () => held,
    wasRaw: () => wasRaw,
  };
}
