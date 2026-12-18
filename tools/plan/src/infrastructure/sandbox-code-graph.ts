import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { z } from 'zod';
import type { Sandbox, SandboxRunner } from '@architect-os/sandbox';
import {
  codeGraphFailure,
  type CodeGraph,
  type CodeGraphErrorCode,
  type CodeGraphResult,
} from '../domain/code-graph.js';
import type { CodebasePin } from './codebase-pin.js';

/** The profile of packages/sandbox/profiles/codebase.json: no network, writes only `${graph}` and `${tmp}`. */
export const CODEBASE_PROFILE = 'codebase';

/**
 * The largest frame one side of the MCP stdio of Codebase accepts (Codebase `src/stdio_frame.rs`, `MAX_RPC_FRAME_BYTES`,
 * 32 MiB). A line from the process beyond it is outside the protocol.
 */
export const MAX_FRAME_BYTES = 32 * 1024 * 1024;

/** The MCP protocol version the host asks for (MCP specification, revision 2025-06-18). */
const PROTOCOL_VERSION = '2025-06-18';

/** Every `File` node of the graph, in one stable order, so that pages neither skip nor repeat a row. */
const FILES_QUERY = 'MATCH (f:File) RETURN f.id ORDER BY f.id';

export interface SandboxCodeGraphOptions {
  /** The srt runner of one launch, given the private folder `${graph}` of the profile. */
  readonly runner: (variables: { readonly graph: string }) => SandboxRunner;
  /** Absolute path of the binary the operator provisioned. */
  readonly binary: string;
  /** The pin of this platform, `undefined` when the pin file names none. */
  readonly pin: CodebasePin | undefined;
  /** The folder under which the host makes the private graph folder of a launch: the `tmp` of the run. */
  readonly graphParent: string;
}

class Refusal extends Error {
  constructor(
    readonly code: CodeGraphErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const invalid = (message: string) => new Refusal('CODE_GRAPH_INVALID', message);

const Response = z.union([
  z.object({ jsonrpc: z.literal('2.0'), id: z.number().int(), result: z.unknown() }),
  z.object({
    jsonrpc: z.literal('2.0'),
    id: z.number().int().nullable(),
    error: z.object({ code: z.number().int(), message: z.string() }),
  }),
]);
const Notification = z.object({ jsonrpc: z.literal('2.0'), method: z.string() });
const Initialized = z.object({ serverInfo: z.object({ name: z.string(), version: z.string() }) });
const ToolResult = z.object({
  content: z.tuple([z.object({ type: z.literal('text'), text: z.string() })]),
  isError: z.boolean().optional(),
});
const FilesPage = z.object({
  status: z.literal('ok'),
  rows: z.array(z.tuple([z.string().min(1)])),
  total_count: z.number().int().nonnegative(),
  next_offset: z.number().int().positive().optional(),
});

/**
 * JSON-RPC over the stdio of the sandbox, one message per line (MCP specification, stdio transport). Requests go one at a
 * time: each waits for the answer that carries its id; a notification from the server between them is skipped.
 */
class LineClient {
  private buffered: Buffer[] = [];
  private size = 0;
  private readonly lines: string[] = [];
  private failure: Refusal | undefined;
  private wake: () => void = () => {};
  private id = 0;

  constructor(
    input: Readable,
    private readonly output: Writable,
  ) {
    input.on('data', (chunk: Buffer) => this.take(chunk));
    input.on('close', () =>
      this.fail(new Refusal('CODE_GRAPH_UNAVAILABLE', 'the process ended before it answered')),
    );
  }

  notify(method: string): void {
    this.output.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`);
  }

  async request(method: string, params: unknown): Promise<unknown> {
    const id = ++this.id;
    this.output.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    for (;;) {
      const message = parse(await this.line());
      if (Notification.safeParse(message).success && !('id' in (message as object))) continue;
      const response = Response.safeParse(message);
      if (!response.success || response.data.id !== id)
        throw invalid(`${method}: not the answer to request ${id}`);
      if ('error' in response.data) throw invalid(`${method}: ${response.data.error.message}`);
      return response.data.result;
    }
  }

  private async line(): Promise<string> {
    for (;;) {
      const next = this.lines.shift();
      if (next !== undefined) return next;
      if (this.failure !== undefined) throw this.failure;
      await new Promise<void>((done) => (this.wake = done));
    }
  }

  /**
   * Splits the output into lines. A frame past the limit stays the frame being read: every later chunk overflows it too,
   * so nothing more of the process is read.
   */
  private take(chunk: Buffer): void {
    let start = 0;
    for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
      if (this.overflows(chunk.subarray(start, end))) return;
      this.lines.push(Buffer.concat(this.buffered).toString('utf8'));
      this.buffered = [];
      this.size = 0;
      start = end + 1;
    }
    this.overflows(chunk.subarray(start));
    this.wake();
  }

  /** Adds a piece to the frame being read; true, and the reading failed, once the frame passed the limit. */
  private overflows(piece: Buffer): boolean {
    this.buffered.push(piece);
    this.size += piece.length;
    if (this.size <= MAX_FRAME_BYTES) return false;
    this.fail(invalid(`a frame of more than ${MAX_FRAME_BYTES} bytes`));
    return true;
  }

  private fail(refusal: Refusal): void {
    this.failure = refusal;
    this.wake();
  }
}

function parse(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    throw invalid('a line that is not JSON');
  }
}

/** The JSON text of a tool answer, refused when the tool reports an error. */
async function callTool(client: LineClient, name: string, args: Record<string, unknown>): Promise<unknown> {
  const answer = ToolResult.safeParse(await client.request('tools/call', { name, arguments: args }));
  if (!answer.success) throw invalid(`${name}: not a text tool result`);
  const [{ text }] = answer.data.content;
  if (answer.data.isError === true) throw invalid(`${name}: ${text}`);
  return parse(text);
}

/** Every page of the files of the graph: each page starts after the last, and the rows add up to the count announced. */
async function graphFiles(client: LineClient, graph: string): Promise<string[]> {
  const files: string[] = [];
  let offset = 0;
  for (;;) {
    const page = FilesPage.safeParse(
      await callTool(client, 'query_graph', { graph_path: join(graph, 'graph'), query: FILES_QUERY, offset }),
    );
    if (!page.success) throw invalid('query_graph: not a page of files');
    files.push(...page.data.rows.map(([path]) => path));
    const next = page.data.next_offset;
    if (next === undefined) {
      if (files.length !== page.data.total_count) throw invalid('query_graph: pages short of the count');
      return files.sort();
    }
    if (next !== offset + page.data.rows.length)
      throw invalid('query_graph: a page that does not follow the last');
    offset = next;
  }
}

/**
 * Adapter of the CodeGraph port on the real binary (journal §276): one srt sandbox under the `codebase` profile per
 * reading, its MCP server on stdio. Before the launch the host compares the SHA-256 of the binary with the pin; after it,
 * the version the server reports. The graph is written in a private folder the host makes outside the repository and
 * removes after the reading; the repository is read, never written (the profile does not allow it).
 */
/**
 * Stops the sandbox, if it started, and removes the private graph folder; neither failure throws. What could not be
 * released is returned, named, for the result to carry beside what was read.
 */
async function release(sandbox: Sandbox | undefined, graph: string): Promise<string[]> {
  const left: string[] = [];
  if (sandbox !== undefined)
    await sandbox.stop().catch((error: unknown) => left.push(`the sandbox did not stop: ${String(error)}`));
  try {
    rmSync(graph, { recursive: true });
  } catch (error) {
    left.push(`the graph folder ${graph} was not removed: ${String(error)}`);
  }
  return left;
}

export class SandboxCodeGraph implements CodeGraph {
  constructor(private readonly options: SandboxCodeGraphOptions) {}

  async files(repo: string): Promise<CodeGraphResult> {
    const { pin, binary } = this.options;
    if (pin === undefined) return codeGraphFailure('CODE_GRAPH_UNPINNED', 'no pin for this platform');
    let digest: string;
    try {
      digest = createHash('sha256').update(readFileSync(binary)).digest('hex');
    } catch {
      return codeGraphFailure('CODE_GRAPH_UNPINNED', `no binary at ${binary}`);
    }
    if (digest !== pin.binary_sha256)
      return codeGraphFailure('CODE_GRAPH_UNPINNED', `binary SHA-256 ${digest}, pinned ${pin.binary_sha256}`);
    let graph: string;
    try {
      graph = realpathSync(mkdtempSync(join(this.options.graphParent, 'code-graph-')));
    } catch (error) {
      return codeGraphFailure('CODE_GRAPH_UNAVAILABLE', `no private graph folder: ${String(error)}`);
    }
    let sandbox: Sandbox | undefined;
    let result: CodeGraphResult;
    try {
      sandbox = await this.options
        .runner({ graph })
        .start({ profile: CODEBASE_PROFILE, cwd: repo, command: [binary] });
      const files = await this.read(sandbox, realpathSync(repo), graph, pin.version);
      result = { status: 'ok', graph: { files, producer: { version: pin.version, binary_sha256: digest } } };
    } catch (error) {
      result =
        error instanceof Refusal
          ? codeGraphFailure(error.code, error.message)
          : codeGraphFailure('CODE_GRAPH_UNAVAILABLE', String(error));
    }
    const left = await release(sandbox, graph);
    return left.length === 0
      ? result
      : { ...result, leftover: { code: 'CODE_GRAPH_LEFTOVER', message: left.join('; ') } };
  }

  private async read(sandbox: Sandbox, repo: string, graph: string, version: string): Promise<string[]> {
    const client = new LineClient(sandbox.stdout, sandbox.stdin);
    const hello = Initialized.safeParse(
      await client.request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'architect-os-plan', version: '0.1.0' },
      }),
    );
    if (!hello.success) throw invalid('initialize: no server version');
    if (hello.data.serverInfo.version !== version)
      throw new Refusal(
        'CODE_GRAPH_UNPINNED',
        `server version ${hello.data.serverInfo.version}, pinned ${version}`,
      );
    client.notify('notifications/initialized');
    await callTool(client, 'analyze_codebase', { path: repo, output_dir: graph });
    return graphFiles(client, graph);
  }
}
