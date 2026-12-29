import { constants } from 'node:buffer';
import { finished, type Readable, type Writable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';

/**
 * Resolves once nothing more comes in: the stream ended, closed or failed, now or before. Gives the error it failed
 * with; without one, whoever wrote it ended it or is gone. Its `close` alone does not say it, since Node never closes a
 * standard input that is a file (`autoClose`, nodejs.org/api/fs.html), nor its `end`, which a connection that is lost
 * does not give.
 */
export const inputOver = (input: Readable): Promise<Error | null> =>
  new Promise((resolve) => void finished(input, () => resolve(input.errored)));

/** An answer in place of another: the code of JSON-RPC for an internal error, and why, by name. */
const failure = (id: unknown, message: string): string =>
  JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32603, message } });

/**
 * How a message begins, blanks removed and its identifier written 0: `jsonrpc` and `id` in any order or later, then what
 * says whether it answers or asks. An identifier is a whole number, as the SDK counts them on both sides of these
 * streams (shared/protocol.js, `_requestMessageId`): sixteen digits at most, as many as Number.MAX_SAFE_INTEGER has.
 */
const BEGINNINGS = [
  '',
  '"jsonrpc":"2.0",',
  '"id":0,',
  '"jsonrpc":"2.0","id":0,',
  '"id":0,"jsonrpc":"2.0",',
].flatMap((members) => ['"result":', '"error":', '"method":"'].map((says) => `{${members}${says}`));
const IDENTIFIER = /"id":(\d{1,16})/;
/** The last member of a message, its identifier. Inside a text of the message, the quotes would be escaped. */
const LAST = /"id"\s*:\s*(\d+)\s*\}\s*$/;
const lastOf = (end: string): number | undefined => {
  const found = LAST.exec(end);
  return found === null ? undefined : Number(found[1]);
};
/** Enough characters before a piece to hold a last member that it cuts. */
const END = 64;

/** The methods whose handling by the SDK reads nothing of their content. */
const BARE = ['ping', 'tools/list', 'notifications/initialized'];

/** What the beginning of a line says of it. */
interface Beginning {
  /** The method it asks for; undefined for an answer. */
  readonly method: string | undefined;
  /** Its identifier; undefined when it is not among its first members. */
  readonly id: number | undefined;
  /** Whether someone here reads its content. When nobody does, the line passes without being kept. */
  read: boolean;
  /** Whether no text can hold it, which its end tells to the one who asked: only there does it name its call. */
  lost?: boolean;
}

/** Who reads what comes in, and how much a text holds. */
export interface StreamReading {
  /** The methods whose content this side reads, when the other side is not trusted with more; every one without it. */
  readonly serves?: readonly string[];
  readonly longest?: number;
}

/**
 * MCP on two streams, one message a line, as the gateway and its children speak it: the only reader and writer of these
 * lines. The transports of the SDK close at 10 MiB (`STDIO_DEFAULT_MAX_BUFFER_SIZE`, @modelcontextprotocol/sdk/dist/esm/
 * shared/stdio.js) and copy what they hold at each piece. Here a line has no size of ours: a text of JavaScript has one
 * (`longest`, nodejs.org/api/buffer.html, `buffer.constants.MAX_STRING_LENGTH`). An answer that no text can hold fails
 * alone, by name, for the one who asked: the other calls of the same streams go on.
 *
 * A line is kept only for someone who reads it, whatever its size, and its beginning says for whom. An answer has a
 * reader while its call is under way; a call that is cancelled frees what was kept of its answer. A method has one when
 * this side serves it; otherwise its message arrives without its content. A line that does not begin as a message, or
 * that is not one, closes the transport: its input fails with the reason, and nothing is thrown out of the stream.
 *
 * It has the members of the `Transport` of the SDK (shared/transport.d.ts), which the contracts do not import: `read` is
 * its `deserializeMessage`.
 */
export class StreamTransport<Message extends object> {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: Message) => void;
  private readonly decoder = new StringDecoder();
  private readonly serves: readonly string[] | undefined;
  private readonly longest: number;
  /** The calls of this side that wait for their answer. */
  private readonly calls = new Set<unknown>();
  /** The line under way: what is kept of it, its last characters, and what its beginning says once it does. */
  private line = '';
  private end = '';
  private beginning: Beginning | undefined;

  constructor(
    protected readonly input: Readable,
    private readonly output: Writable,
    private readonly read: (line: string) => Message,
    { serves, longest = constants.MAX_STRING_LENGTH }: StreamReading = {},
  ) {
    this.serves = serves;
    this.longest = longest;
  }

  async start(): Promise<void> {
    this.input.on('error', (error) => this.onerror?.(error));
    this.input.on('data', (chunk: Buffer) => this.take(this.decoder.write(chunk)));
  }

  /** A message for a side that is gone is refused: written after the end, it would raise on the stream. */
  async send(message: Message): Promise<void> {
    if (!this.output.writable) throw new Error('the other side is gone: its stream has ended');
    const line = this.written(message);
    if ('method' in message) this.asked(message);
    this.output.write(line);
  }

  /**
   * Closes the transport. The end of the input does not: a server whose client is leaving can still write what it owes,
   * as the last usage records of the broker (modules/broker/src/main.ts, `close`).
   */
  async close(): Promise<void> {
    this.input.destroy();
    this.onclose?.();
  }

  /** A call waits for its answer from now on; one that is cancelled does not wait any more. */
  private asked(message: { method: unknown; id?: unknown; params?: unknown }): void {
    if (message.id !== undefined) this.calls.add(message.id);
    if (message.method !== 'notifications/cancelled') return;
    this.calls.delete((message.params as { requestId: unknown }).requestId);
    if (this.beginning !== undefined) this.keepOrPass(this.beginning);
  }

  private take(text: string): void {
    const [first, ...lines] = text.split('\n') as [string, ...string[]];
    try {
      this.hold(first);
      for (const line of lines) {
        const message = this.message();
        // Set by the Protocol before start() (shared/protocol.js, `connect`).
        if (message !== undefined) this.onmessage!(message);
        this.hold(line);
      }
    } catch (error) {
      // The input has failed, for whoever waits for its end (`inputOver`) as for `onerror`.
      this.input.destroy(error as Error);
      void this.close();
    }
  }

  /** Adds a piece to the line under way, when someone reads it. */
  private hold(piece: string): void {
    this.end = this.end.slice(-END) + piece;
    if (this.beginning === undefined) {
      this.line += piece;
      this.beginning = this.begun();
      if (this.beginning !== undefined) this.keepOrPass(this.beginning);
      // Blanks without an end are no more than one.
      else this.line = this.line.replace(/\s+/g, ' ');
    } else if (this.beginning.read) {
      if (this.line.length + piece.length > this.longest) this.lose(this.beginning);
      else this.line += piece;
    }
  }

  /** What the beginning of the line says, undefined as long as it does not; a line that cannot be a message is refused. */
  private begun(): Beginning | undefined {
    const compact = this.line.replace(/\s/g, '');
    const generic = compact.replace(IDENTIFIER, '"id":0');
    const found = BEGINNINGS.find((beginning) => generic.startsWith(beginning));
    if (found === undefined) {
      if (BEGINNINGS.some((beginning) => beginning.startsWith(generic))) return undefined;
      throw new Error('a line does not begin as a message');
    }
    const id = found.includes('"id"') ? Number(IDENTIFIER.exec(compact)![1]) : undefined;
    if (!found.endsWith('"')) return { method: undefined, id, read: true };
    const [method, ...rest] = generic.slice(found.length).split('"', 2) as [string, ...string[]];
    if (this.serves === undefined) return { method, id, read: true };
    // A name that its end has not reached yet, and that can still be one of those known here.
    if (rest.length === 0 && [...this.serves, ...BARE].some((known) => known.startsWith(method)))
      return undefined;
    return { method, id, read: rest.length > 0 && this.serves.includes(method) };
  }

  /** Lets a line pass without keeping it when nobody waits for it, or not any more. */
  private keepOrPass(beginning: Beginning): void {
    const { method, id } = beginning;
    if (method === undefined) beginning.read &&= id === undefined ? this.calls.size > 0 : this.calls.has(id);
    if (!beginning.read) this.line = '';
  }

  /**
   * A line that no text can hold: an answer fails for the one who asked, as soon as the line names the call, at its
   * beginning or at its end.
   */
  private lose(beginning: Beginning): void {
    if (beginning.method !== undefined) throw new Error('a request that no text can hold');
    beginning.read = false;
    this.line = '';
    if (beginning.id === undefined) beginning.lost = true;
    else this.onmessage!(this.unreadable(beginning.id));
  }

  /** The failure of a call whose answer no text can hold; the call does not wait any more. */
  private unreadable(id: number): Message {
    this.calls.delete(id);
    return this.read(failure(id, `ANSWER_UNREADABLE: longer than the ${this.longest} characters of a text`));
  }

  /** The message of the line that ends, when it has a reader; an empty line begins. */
  private message(): Message | undefined {
    const { line, end, beginning } = this;
    this.line = '';
    this.end = '';
    this.beginning = undefined;
    if (beginning === undefined) throw new Error('a line ends before it is a message');
    const { method, id = lastOf(end), read, lost } = beginning;
    if (read) {
      const message = this.parsed(line);
      const wanted = method !== undefined || this.calls.delete((message as { id?: unknown }).id);
      return wanted ? message : undefined;
    }
    // Undefined is dropped: a notification has no identifier.
    if (method !== undefined) return this.read(JSON.stringify({ jsonrpc: '2.0', id, method }));
    if (lost === undefined) return undefined;
    if (id === undefined) throw new Error('an answer that no text can hold names no call');
    return this.calls.has(id) ? this.unreadable(id) : undefined;
  }

  /** The message of a line kept whole. The refusal does not quote it, as the one of JSON.parse would. */
  private parsed(line: string): Message {
    try {
      return this.read(line);
    } catch {
      throw new Error('a line is not a message');
    }
  }

  /**
   * The line of a message, its identifier first: whoever reads an answer knows from its beginning which call it is for.
   * An answer that no text can hold is a failure in its place: without one, its caller waits.
   */
  private written(message: Message): string {
    try {
      if (!('id' in message)) return `${JSON.stringify(message)}\n`;
      const { id, ...members } = message;
      return `${JSON.stringify({ jsonrpc: '2.0', id, ...members })}\n`;
    } catch (error) {
      if (!('result' in message && 'id' in message)) throw error;
      return `${failure(message.id, `ANSWER_UNWRITABLE: ${String(error)}`)}\n`;
    }
  }
}

/**
 * The same for the side that calls. It closes once its input is over, whichever side ended it: the other side is gone,
 * and every call that waits for its answer is refused at once (shared/protocol.js, `_onclose`), however long it was
 * ready to wait.
 */
export class StreamCallerTransport<Message extends object> extends StreamTransport<Message> {
  override async start(): Promise<void> {
    await super.start();
    void inputOver(this.input).then(() => this.onclose?.());
  }

  /** Who started the other side stops it. */
  override async close(): Promise<void> {
    this.input.destroy();
  }
}
