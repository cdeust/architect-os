import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { z } from 'zod';
import { defineGrounding, type DefineGrounding } from '@architect-os/contracts';
import { quoted, type Sandbox, type SandboxRunner } from '@architect-os/sandbox';
import {
  byUtf8,
  codeGraphFailure,
  interrupted,
  interruptedBy,
  type CodeGraph,
  type CodeGraphErrorCode,
  type CodeGraphProducer,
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

/**
 * What the host keeps of the stderr of the process: its last bytes, for the diagnostic of a process that ends before it
 * answers. The pipe is always read, so a process that writes much on its stderr never blocks on it.
 */
export const STDERR_TAIL_BYTES = 4096;

/**
 * What makes Codebase itself refuse a write in the repository, or anywhere outside the folder that follows, the private
 * one of the launch (Codebase `src/runtime_policy.rs`, since release 0.16.0). The profile of the sandbox refuses both
 * too: neither has to hold for the other to.
 */
const WRITES_ONLY_IN = ['--read-only-repo', '--state-dir'] as const;

/** The MCP protocol version the host asks for (MCP specification, revision 2025-06-18). */
const PROTOCOL_VERSION = '2025-06-18';

/**
 * Every `File` node of the graph, in one stable order, so that pages neither skip nor repeat a row. Codebase compares
 * strings by their UTF-8 bytes; the host checks that order on every row.
 */
const FILES_QUERY = 'MATCH (f:File) RETURN f.id ORDER BY f.id';

/**
 * The number of `File` nodes, asked once before the pages. The `total_count` of a page cannot bound the reading: under
 * the row window Codebase puts on a query without LIMIT, it counts only the rows up to that window, a lower bound that
 * grows from page to page (Codebase 0.16.0, `src/query_handlers.rs:238-242`). It refuses an offset past 100 000, so the
 * reading of a larger repository ends in a named refusal, never in a part of its files.
 */
const COUNT_QUERY = 'MATCH (f:File) RETURN count(f)';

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

/** The process closed its stdout before it answered; what it wrote last on its stderr is read once it is stopped. */
class Ended extends Refusal {
  constructor(readonly lastWords: () => Promise<string>) {
    super('CODE_GRAPH_UNAVAILABLE', 'the process ended before it answered');
  }
}

const invalid = (message: string) => new Refusal('CODE_GRAPH_INVALID', message);

type Projection<T> = (client: LineClient, graph: string, producer: CodeGraphProducer) => Promise<T>;

// Codebase v0.16.0 src/prd_handlers.rs, feature mode; what it answers to each cited reference, and an answer in pages,
// come with the release that holds its ADR-0060. Strip candidates, incidental symbol details and machine-local paths
// before crossing the Spec boundary.
const Observed = z.object({
  graph_stats: defineGrounding.shape.graph_stats,
  matched_symbols: z.array(defineGrounding.shape.matched_symbols.element.strip()),
});
const Prepared = z.object({
  stage: z.literal(4),
  status: z.literal('ok'),
  mode: z.literal('feature'),
  tool: z.literal('prepare_prd_input'),
  /** The matches of the whole answer, whatever this page holds of them. */
  matched_symbol_count: z.number(),
  /** The entries of all its lists together, and the entry the next page starts at. Release 0.16 has one page alone. */
  total_count: z.number().optional(),
  next_offset: z.number().nullish(),
  // Both answers to the cited references, or neither: one alone is no answer of any release.
  prd_context: z.union([
    Observed.extend({
      matched_paths: z.array(z.string()),
      unresolved_references: z.array(z.object({ reference: z.string(), reason: z.string() })),
    }),
    Observed.extend({ matched_paths: z.never().optional(), unresolved_references: z.never().optional() }),
  ]),
});

// Each schema names the fields the host reads; other fields of an answer are ignored, never trusted.
const Response = z.union([
  z.object({ jsonrpc: z.literal('2.0'), id: z.number(), result: z.unknown() }),
  z.object({ jsonrpc: z.literal('2.0'), id: z.number(), error: z.object({ message: z.string() }) }),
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
  next_offset: z.number().int().positive().optional(),
});
/** Codebase gives every cell as a string; a count is one row of one cell, in decimal digits, a safe integer. */
const FilesCount = z.object({
  status: z.literal('ok'),
  rows: z.tuple([
    z.tuple([
      z
        .string()
        .regex(/^[0-9]+$/)
        .transform(Number)
        .pipe(z.number().max(Number.MAX_SAFE_INTEGER)),
    ]),
  ]),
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
  private readonly onData = (chunk: Buffer) => this.take(chunk);

  constructor(
    private readonly input: Readable,
    private readonly output: Writable,
    lastWords: () => Promise<string>,
  ) {
    input.on('data', this.onData);
    input.on('close', () => this.fail(new Ended(lastWords)));
  }

  /** Ends the reading at once, with the refusal given: an interruption by the operator. */
  interrupt(refusal: Refusal): void {
    this.fail(refusal);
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
      if ('error' in response.data) throw invalid(`${method}: ${quoted(response.data.error.message)}`);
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

  /** Splits the output into lines. Once a frame passed the limit the client stops listening: nothing more is kept. */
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

  /** The first refusal ends the reading; the client stops listening to the process, whose output is no longer kept. */
  private fail(refusal: Refusal): void {
    this.failure ??= refusal;
    this.input.off('data', this.onData);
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
  if (answer.data.isError === true) throw invalid(`${name}: ${quoted(text)}`);
  return parse(text);
}

type Observations = z.output<typeof Prepared>['prd_context'];

/**
 * What the graph answers to a feature, every page of it: a long answer comes in several, and none of its entries is
 * left out (journal §426). Each page starts after the last and before the end the first one gave, so that a server
 * cannot page without end.
 */
async function preparedPages(client: LineClient, graph: string, feature: string): Promise<Observations[]> {
  const pages: Observations[] = [];
  let offset = 0;
  let matches = 0;
  let total = 0;
  for (;;) {
    const prepared = Prepared.safeParse(
      await callTool(client, 'prepare_prd_input', {
        feature_description: feature,
        graph_path: join(graph, 'graph'),
        output_dir: graph,
        ...(offset > 0 && { offset }),
      }),
    );
    if (!prepared.success) throw invalid('prepare_prd_input: inconsistent feature response');
    const { prd_context, matched_symbol_count, total_count, next_offset } = prepared.data;
    if (pages.length === 0) total = total_count ?? 0;
    pages.push(prd_context);
    matches += prd_context.matched_symbols.length;
    if (next_offset == null) {
      if (matches !== matched_symbol_count) throw invalid('prepare_prd_input: inconsistent feature response');
      return pages;
    }
    if (next_offset <= offset || next_offset >= total)
      throw invalid('prepare_prd_input: a page that does not follow the last');
    offset = next_offset;
  }
}

/**
 * Every file of the graph: its count first, then its pages, each checked as it arrives against that count, so that a
 * server can neither repeat nor page without end. Each id follows the last in the order of the query, the files never
 * pass the count, a page that announces another holds at least one row and ends where the next starts, and the last
 * page reaches the count. The reading therefore ends after at most the count plus one pages, and its ids are sorted.
 */
async function graphFiles(client: LineClient, graph: string): Promise<string[]> {
  const graphPath = join(graph, 'graph');
  const counted = FilesCount.safeParse(
    await callTool(client, 'query_graph', { graph_path: graphPath, query: COUNT_QUERY }),
  );
  if (!counted.success) throw invalid('query_graph: not a count of files');
  const [[count]] = counted.data.rows;
  const files: string[] = [];
  let offset = 0;
  for (;;) {
    const page = FilesPage.safeParse(
      await callTool(client, 'query_graph', { graph_path: graphPath, query: FILES_QUERY, offset }),
    );
    if (!page.success) throw invalid('query_graph: not a page of files');
    const { rows, next_offset: next } = page.data;
    for (const [path] of rows) {
      const last = files.at(-1);
      if (last !== undefined && byUtf8(last, path) >= 0)
        throw invalid('query_graph: an id that does not follow the last');
      files.push(path);
    }
    if (files.length > count) throw invalid('query_graph: more files than the count');
    if (next === undefined) {
      if (files.length !== count) throw invalid('query_graph: pages short of the count');
      return files;
    }
    if (rows.length === 0 || next !== offset + rows.length)
      throw invalid('query_graph: a page that does not follow the last');
    offset = next;
  }
}

/**
 * Reads `stream` as it comes and keeps its last `bytes` bytes: the pipe never fills, the diagnostic stays bounded. What
 * is kept is given once the stream ended, or at once when the operator interrupts: the end of the stdout of a process
 * can reach the host before the last piece of its stderr.
 */
function tail(stream: Readable, bytes: number, interruption: AbortSignal): () => Promise<string> {
  let kept = Buffer.alloc(0);
  stream.on('data', (chunk: Buffer) => (kept = Buffer.concat([kept, chunk]).subarray(-bytes)));
  return async () => {
    await Promise.allSettled([finished(stream, { signal: interruption })]);
    return kept.toString('utf8');
  };
}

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

/** The failure of a reading; of a process that ended, with what it wrote last on its stderr, once it is stopped. */
async function failureOf(error: unknown): Promise<CodeGraphResult<never>> {
  if (error instanceof Ended)
    return codeGraphFailure(
      error.code,
      `${error.message}; its stderr ends with ${quoted(await error.lastWords())}`,
    );
  return error instanceof Refusal
    ? codeGraphFailure(error.code, error.message)
    : codeGraphFailure('CODE_GRAPH_UNAVAILABLE', String(error));
}

/**
 * Adapter of the CodeGraph port on the real binary (journal §276): one srt sandbox under the `codebase` profile per
 * reading, its MCP server on stdio. Before the launch the host compares the SHA-256 of the binary with the pin; at
 * `initialize`, the version the server reports. The graph is written in a private folder the host makes outside the
 * repository; after every reading the host stops the sandbox and removes that folder. The repository is read, never
 * written: neither the profile nor Codebase, by the flags of its launch, allows it.
 */
export class SandboxCodeGraph implements CodeGraph {
  constructor(private readonly options: SandboxCodeGraphOptions) {}

  async files(
    repo: string,
    interruption: AbortSignal = new AbortController().signal,
  ): Promise<CodeGraphResult> {
    return this.query(repo, interruption, async (client, graph, producer) => ({
      files: await graphFiles(client, graph),
      producer,
    }));
  }

  async grounding(
    repo: string,
    snapshot: Pick<DefineGrounding, 'commit' | 'tree'>,
    feature: string,
    interruption: AbortSignal = new AbortController().signal,
  ): Promise<DefineGrounding> {
    const result = await this.query(repo, interruption, async (client, graph, producer) => {
      const pages = await preparedPages(client, graph, feature);
      const { graph_stats, matched_paths } = pages[0]!;
      const packet = defineGrounding.safeParse({
        ...snapshot,
        producer,
        graph_stats,
        matched_symbols: pages.flatMap((page) => page.matched_symbols),
        ...(matched_paths !== undefined && {
          matched_paths: pages.flatMap((page) => page.matched_paths),
          unresolved_references: pages.flatMap((page) => page.unresolved_references),
        }),
      });
      if (!packet.success) throw invalid('prepare_prd_input: invalid Define observations');
      return packet.data;
    });
    if (result.leftover) throw Error(result.leftover.code);
    if (result.status === 'failed') throw Error(result.error.code, { cause: result.error.message });
    return result.graph;
  }

  private async query<T>(
    repo: string,
    interruption: AbortSignal,
    project: Projection<T>,
  ): Promise<CodeGraphResult<T>> {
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
    if (interruption.aborted) return interrupted(interruption);
    let graph: string;
    try {
      graph = realpathSync(mkdtempSync(join(this.options.graphParent, 'code-graph-')));
    } catch (error) {
      return codeGraphFailure('CODE_GRAPH_UNAVAILABLE', `no private graph folder: ${String(error)}`);
    }
    let sandbox: Sandbox | undefined;
    let read: { readonly graph: T } | { readonly error: unknown };
    try {
      sandbox = await this.options.runner({ graph }).start({
        profile: CODEBASE_PROFILE,
        cwd: repo,
        command: [binary, ...WRITES_ONLY_IN, graph],
      });
      const producer = { version: pin.version, binary_sha256: digest };
      read = { graph: await this.read(sandbox, realpathSync(repo), graph, producer, interruption, project) };
    } catch (error) {
      read = { error };
    }
    const left = await release(sandbox, graph);
    const result: CodeGraphResult<T> =
      'error' in read ? await failureOf(read.error) : { status: 'ok', graph: read.graph };
    return left.length === 0
      ? result
      : { ...result, leftover: { code: 'CODE_GRAPH_LEFTOVER', message: left.join('; ') } };
  }

  private async read<T>(
    sandbox: Sandbox,
    repo: string,
    graph: string,
    producer: CodeGraphProducer,
    interruption: AbortSignal,
    project: Projection<T>,
  ): Promise<T> {
    const client = new LineClient(
      sandbox.stdout,
      sandbox.stdin,
      tail(sandbox.stderr, STDERR_TAIL_BYTES, interruption),
    );
    // An abort before or during the start of the sandbox is seen here; one during the reading ends it at once.
    const stop = () => client.interrupt(new Refusal('CODE_GRAPH_INTERRUPTED', interruptedBy(interruption)));
    if (interruption.aborted) stop();
    interruption.addEventListener('abort', stop);
    try {
      await this.analyze(client, repo, graph, producer.version);
      return await project(client, graph, producer);
    } finally {
      // The signal can outlive the reading: nothing of it is held by a reading that is over.
      interruption.removeEventListener('abort', stop);
    }
  }

  /** The server says the pinned version, then analyzes the repository into the private folder. */
  private async analyze(client: LineClient, repo: string, graph: string, version: string): Promise<void> {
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
        `server version ${quoted(hello.data.serverInfo.version)}, pinned ${version}`,
      );
    client.notify('notifications/initialized');
    await callTool(client, 'analyze_codebase', { path: repo, output_dir: graph });
  }
}
