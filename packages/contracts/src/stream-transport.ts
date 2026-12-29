import { constants } from 'node:buffer';
import type { Readable, Writable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';

/** An answer in place of another: the code of JSON-RPC for an internal error, and why, by name. */
const failure = (id: unknown, message: string): string =>
  JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32603, message } });

/** The first members of an answer: its identifier, or what it gives when the identifier is its last member. */
const FIRST =
  /^\s*\{\s*"(?:jsonrpc"\s*:\s*"2\.0"\s*,\s*"id"\s*:\s*(\d+)\s*,\s*"(?:result|error)"|result"|error")/;
/** The last member of a message, its identifier. Inside a text of the message, the quotes would be escaped. */
const LAST = /"id"\s*:\s*(\d+)\s*\}\s*$/;
/** Enough characters before a piece to hold a last member that it cuts. */
const END = 64;

/** What is kept of a line that no text can hold: whether it is an answer, to what, and its end. */
interface Lost {
  readonly answer: boolean;
  readonly id: string | undefined;
  end: string;
}

/**
 * MCP on two streams, one message a line, as the gateway and its children speak it: the only reader and writer of these
 * lines. The transports of the SDK close at 10 MiB (`STDIO_DEFAULT_MAX_BUFFER_SIZE`, @modelcontextprotocol/sdk/dist/esm/
 * shared/stdio.js) and copy what they hold at each piece. Here a line has no size of ours: a text of JavaScript has one
 * (`longest`, nodejs.org/api/buffer.html, `buffer.constants.MAX_STRING_LENGTH`). An answer that no text can hold fails
 * alone, by name, for the one who asked: the other calls of the same streams go on. A line that is not a message closes
 * the transport, and nothing is thrown out of the stream.
 *
 * It has the members of the `Transport` of the SDK (shared/transport.d.ts), which the contracts do not import: `read` is
 * its `deserializeMessage`.
 */
export class StreamTransport<Message extends object> {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: Message) => void;
  private readonly decoder = new StringDecoder();
  private line = '';
  private lost: Lost | undefined;

  constructor(
    protected readonly input: Readable,
    private readonly output: Writable,
    private readonly read: (line: string) => Message,
    private readonly longest: number = constants.MAX_STRING_LENGTH,
  ) {}

  async start(): Promise<void> {
    this.input.on('data', (chunk: Buffer) => this.take(this.decoder.write(chunk)));
  }

  /** A message for a side that is gone is refused: written after the end, it would raise on the stream. */
  async send(message: Message): Promise<void> {
    if (!this.output.writable) throw new Error('the other side is gone: its stream has ended');
    this.output.write(this.written(message));
  }

  /**
   * Closes the transport. The end of the input does not: a server whose client is leaving can still write what it owes,
   * as the last usage records of the broker (modules/broker/src/main.ts, `close`).
   */
  async close(): Promise<void> {
    this.input.destroy();
    this.onclose?.();
  }

  private take(text: string): void {
    const [first, ...lines] = text.split('\n') as [string, ...string[]];
    this.hold(first);
    try {
      for (const line of lines) {
        const message = this.message();
        this.hold(line);
        // Set by the Protocol before start() (shared/protocol.js, `connect`).
        this.onmessage!(message);
      }
    } catch {
      void this.close();
    }
  }

  /** Adds a piece to the line under way. */
  private hold(piece: string): void {
    if (this.lost === undefined && this.line.length + piece.length > this.longest) {
      const first = FIRST.exec(this.line);
      this.lost = { answer: first !== null, id: first?.[1], end: this.line };
      this.line = '';
    }
    if (this.lost === undefined) this.line += piece;
    else this.lost.end = this.lost.end.slice(-END) + piece;
  }

  /** The message of the line that ends, and an empty one begins. */
  private message(): Message {
    const { line, lost } = this;
    this.line = '';
    this.lost = undefined;
    if (lost === undefined) return this.read(line);
    const id = lost.answer ? (lost.id ?? LAST.exec(lost.end)?.[1]) : undefined;
    if (id === undefined) throw new Error('a line that no text can hold names no call');
    return this.read(
      failure(Number(id), `ANSWER_UNREADABLE: longer than the ${this.longest} characters of a text`),
    );
  }

  /** The line of a message. An answer that no text can hold is a failure in its place: without one, its caller waits. */
  private written(message: Message): string {
    try {
      return `${JSON.stringify(message)}\n`;
    } catch (error) {
      if (!('result' in message && 'id' in message)) throw error;
      return `${failure(message.id, `ANSWER_UNWRITABLE: ${String(error)}`)}\n`;
    }
  }
}

/**
 * The same for the side that calls. It closes with its input, whichever side ended it: the other side is gone, and every
 * call that waits for its answer is refused at once (shared/protocol.js, `_onclose`), however long it was ready to wait.
 */
export class StreamCallerTransport<Message extends object> extends StreamTransport<Message> {
  override async start(): Promise<void> {
    await super.start();
    this.input.on('close', () => this.onclose?.());
  }

  /** Who started the other side stops it. */
  override async close(): Promise<void> {
    this.input.destroy();
  }
}
