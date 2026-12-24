import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { EventEmitter, getEventListeners } from 'node:events';
import { PassThrough } from 'node:stream';
import { Given, Then, When } from '@cucumber/cucumber';
import {
  SandboxError,
  type Sandbox,
  type SandboxExit,
  type SandboxRequest,
  type SandboxRunner,
} from '@architect-os/sandbox';
import type { CodeGraph, CodeGraphResult } from '../../src/domain/code-graph.js';
import { pinFor, type CodebasePin } from '../../src/infrastructure/codebase-pin.js';
import { InMemoryCodeGraph } from '../../src/infrastructure/in-memory-code-graph.js';
import {
  MAX_FRAME_BYTES,
  SandboxCodeGraph,
  STDERR_TAIL_BYTES,
} from '../../src/infrastructure/sandbox-code-graph.js';
import { productionCodeGraph, runPlan } from '../../src/main.js';

interface World {
  state: Record<string, unknown>;
  cleanups: (() => Promise<void> | void)[];
}

const VERSION = '0.16.0';
const PINS = join('tools', 'runtime', 'codebase-pins');

/** How many declarations, paths and references the long answer holds, each, and how many entries one page of it. */
const CITED = 1000;
const PAGE = 700;
/** Long after the reading has seen the end of the stdout, which takes no timer. */
const LATE_MS = 50;

/** One page of the long answer, its lists filled in the order of Codebase (its src/prd_input/page.rs); all of it for `answers`. */
function citedPage(offset: number, script: Script) {
  const each = <T>(entry: (rank: number) => T) => Array.from({ length: CITED }, (_, rank) => entry(rank));
  const entries = [
    ...each((rank) => ({ list: 'unresolved', value: { reference: `new${rank}`, reason: 'no_declaration' } })),
    ...each((rank) => ({ list: 'paths', value: `src/${rank}.ts` })),
    ...each((rank) => ({
      list: 'symbols',
      value: {
        qualified_name: `${rank}::total`,
        file_path: `src/${rank}.ts`,
        match_mode: 'exact_name' as const,
      },
    })),
    ...each((rank) => ({ list: 'candidates', value: { qualified_name: `candidate${rank}` } })),
  ];
  const end = script === 'answers' ? entries.length : offset + PAGE;
  const held = entries.slice(offset, end);
  const list = (name: string): unknown[] =>
    held.filter((entry) => entry.list === name).map(({ value }) => value);
  const next = script === 'cited-back' ? PAGE : script === 'cited-past' ? entries.length : end;
  return {
    stage: 4,
    status: 'ok',
    mode: 'feature',
    tool: 'prepare_prd_input',
    matched_symbol_count: script === 'cited-lost' ? CITED + 1 : CITED,
    // A server that never ends says a larger total with each page.
    total_count: script === 'cited-growing' ? end + PAGE : entries.length,
    next_offset: script === 'cited-growing' || end < entries.length ? next : null,
    prd_context: {
      graph_stats: { nodes: 2, edges: 1, communities: 1, processes: 0 },
      matched_symbols: list('symbols'),
      candidate_symbols: list('candidates'),
      matched_paths: list('paths'),
      unresolved_references: list('unresolved'),
    },
  };
}

/** What the scripted server does instead of answering as Codebase does. */
type Script =
  | 'wrong-count'
  | 'wrong-mode'
  | 'unverified'
  | 'answers'
  | 'pages'
  | 'frame-limit'
  | 'other-version'
  | 'no-version'
  | 'rpc-error'
  | 'tool-error'
  | 'no-text'
  | 'not-json'
  | 'other-id'
  | 'own-request'
  | 'not-a-page'
  | 'gap'
  | 'short'
  | 'oversize'
  | 'oversize-line'
  | 'ends'
  | 'ends-noisy'
  | 'ends-late'
  | 'escape-version'
  | 'endless'
  | 'repeat'
  | 'disorder'
  | 'empty-page'
  | 'empty-id'
  | 'count-negative'
  | 'count-fraction'
  | 'count-number'
  | 'count-unsafe'
  | 'count-safe'
  | 'zero-next'
  | 'fractional-next'
  | 'cites'
  | 'cites-half'
  | 'cites-twice'
  | 'cites-hidden'
  | 'cited-pages'
  | 'cited-back'
  | 'cited-past'
  | 'cited-growing'
  | 'cited-lost'
  | 'abort-at-start'
  | 'ends-open'
  | 'hang';

/** The order of the ids Codebase gives (`ORDER BY f.id`): by their UTF-8 bytes. */
const byBytes = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));

interface Launch {
  readonly request: SandboxRequest;
  readonly variables: { readonly graph: string };
}

/**
 * A SandboxRunner that holds, in process, a scripted MCP server shaped like Codebase 0.16.0 on the stdio of the sandbox:
 * initialize, analyze_codebase (it writes a marker in `output_dir`), query_graph by pages of `File` ids.
 */
class ScriptedCodebase {
  readonly launches: Launch[] = [];
  readonly analyzed: Record<string, unknown>[] = [];
  /** What the server checked of each launch: its graph folder is a real path, its protocol the expected one. */
  readonly seen: { graphReal: boolean; initialize?: unknown; notified: string[] } = {
    graphReal: false,
    notified: [],
  };
  started = 0;
  stopped = 0;
  /** The stdout of the last launch, to see whether the host still listens to it. */
  out: PassThrough | undefined;
  /** Called once the server waits for ever on analyze_codebase (script hang), or as the sandbox starts (abort-at-start). */
  onWait: () => void = () => {};
  private readonly files: readonly string[];

  constructor(
    files: readonly string[],
    private readonly script: Script,
    private readonly refuse = false,
    /** What the host cannot release after the reading: a sandbox whose stop fails, a graph folder it cannot remove. */
    private readonly stuck: { stop?: boolean; graph?: boolean } = {},
  ) {
    // A server pages its files in the order of the query; script disorder pages them the other way.
    const sorted = [...files].sort(byBytes);
    this.files = script === 'disorder' ? sorted.reverse() : sorted;
  }

  runner(variables: { readonly graph: string }): SandboxRunner {
    return { start: (request) => this.start(request, variables) };
  }

  private async start(request: SandboxRequest, variables: { readonly graph: string }): Promise<Sandbox> {
    this.launches.push({ request, variables });
    if (this.refuse) throw new SandboxError('ISOLATION_UNAVAILABLE', 'scripted refusal');
    this.started++;
    this.seen.graphReal = realpathSync(variables.graph) === variables.graph;
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    this.out = stdout;
    let done: (exit: SandboxExit) => void = () => {};
    const exited = new Promise<SandboxExit>((resolve) => (done = resolve));
    const end = (exit: SandboxExit) => {
      stdout.end();
      done(exit);
      // The interruption comes once the host waits for the end of a stderr that something still holds.
      if (this.script === 'ends-open') return void setTimeout(() => this.onWait(), LATE_MS);
      if (this.script === 'ends-late')
        return void setTimeout(() => stderr.end(`${'x'.repeat(5000)}END`), LATE_MS);
      stderr.end();
    };
    let pending = '';
    stdin.on('data', (chunk: Buffer) => {
      pending += chunk.toString('utf8');
      for (let at = pending.indexOf('\n'); at !== -1; at = pending.indexOf('\n')) {
        const line = pending.slice(0, at);
        pending = pending.slice(at + 1);
        this.answer(JSON.parse(line) as Message, stdout, () => {
          // Its last words on stderr, more than the host keeps, before it ends.
          if (this.script === 'ends-noisy') stderr.write(`${'x'.repeat(5000)}END`);
          // Its stdout is over before what it wrote on its stderr reaches the host, later than its own end.
          if (this.script === 'ends-late') return void stdout.end();
          end({ code: 0, signal: null });
        });
      }
    });
    if (this.script === 'abort-at-start') this.onWait();
    return {
      stdin,
      stdout,
      stderr,
      exited,
      stop: async () => {
        this.stopped++;
        end({ code: null, signal: 'SIGTERM' });
        if (this.stuck.stop) throw new Error('scripted stop failure');
        return exited;
      },
    };
  }

  private answer(message: Message, out: PassThrough, end: () => void): void {
    assert.equal(message.jsonrpc, '2.0');
    if (message.id === undefined) return void this.seen.notified.push(message.method);
    // In pages, a notification precedes each answer in the same write: two lines in one chunk.
    const before =
      this.script === 'pages'
        ? `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message' })}\n`
        : '';
    const send = (value: unknown): void => void out.write(`${before}${JSON.stringify(value)}\n`);
    const reply = (result: unknown) => send({ jsonrpc: '2.0', id: message.id, result });
    const text = (value: unknown, isError?: boolean) =>
      reply({ content: [{ type: 'text', text: JSON.stringify(value) }], ...(isError ? { isError } : {}) });
    if (message.method === 'initialize') return this.hello(message, out, end, send, reply);
    assert.equal(message.method, 'tools/call');
    const call = message.params as { name: string; arguments: Record<string, unknown> };
    if (call.name === 'analyze_codebase') {
      this.analyzed.push(call.arguments);
      const output = call.arguments['output_dir'] as string;
      writeFileSync(join(output, 'graph-marker'), 'graph');
      if (this.stuck.graph) {
        // A folder of the graph closed for writing: the host cannot remove what it holds.
        mkdirSync(join(output, 'locked'));
        writeFileSync(join(output, 'locked', 'held'), 'held');
        chmodSync(join(output, 'locked'), 0o500);
      }
      if (this.script === 'tool-error')
        return reply({ content: [{ type: 'text', text: 'analysis failed' }], isError: true });
      if (this.script === 'hang') return this.onWait();
      if (this.script === 'no-text') return reply({ content: [] });
      return text({ index: { mode: 'full' } });
    }
    if (call.name === 'prepare_prd_input') {
      const directory = this.launches[0]!.variables.graph;
      assert.equal(this.analyzed.length, 1);
      const { offset = 0, ...asked } = call.arguments as { offset?: number };
      // The release pinned today has no pages: the first call names none.
      assert.notEqual((call.arguments as { offset?: number }).offset, 0);
      assert.deepEqual(asked, {
        feature_description: 'Explain total',
        graph_path: join(directory, 'graph'),
        output_dir: directory,
      });
      if (this.script.startsWith('cited-')) return text(citedPage(offset, this.script));
      return text({
        stage: 4,
        status: 'ok',
        mode: this.script === 'wrong-mode' ? 'finding' : 'feature',
        tool: 'prepare_prd_input',
        matched_symbol_count: this.script === 'wrong-count' ? 2 : 1,
        artifact_path: directory,
        prd_context: {
          graph_stats: { nodes: 2, edges: 1, communities: 1, processes: 0 },
          matched_symbols: [
            {
              qualified_name: 'billing.ts::total',
              file_path: 'billing.ts',
              match_mode: this.script === 'unverified' ? 'lexical' : 'exact_name',
              calls: ['helper'],
            },
          ],
          candidate_symbols: [{ qualified_name: 'tax.ts::totals' }],
          ...(this.script.startsWith('cites') && {
            matched_paths:
              this.script === 'cites-twice'
                ? ['docs/', 'docs/']
                : ['docs/', this.script === 'cites-hidden' ? 'bill\u200bing.ts' : 'billing.ts'],
          }),
          ...(this.script.startsWith('cites') &&
            this.script !== 'cites-half' && {
              unresolved_references: [{ reference: 'subtotal', reason: 'no_declaration', since: 'today' }],
            }),
        },
      });
    }
    assert.equal(call.name, 'query_graph');
    const { graph_path, query, offset } = call.arguments as {
      graph_path: string;
      query: string;
      offset: number;
    };
    assert.equal(graph_path, join(this.launches[0]!.variables.graph, 'graph'));
    if (query === 'MATCH (f:File) RETURN count(f)')
      return text({ status: 'ok', rows: [[this.count()]], total_count: 1 });
    assert.equal(query, 'MATCH (f:File) RETURN f.id ORDER BY f.id');
    if (this.script === 'not-a-page') return text({ status: 'ok', rows: 'none' });
    const page = this.page(offset);
    if (page !== undefined) return text(page);
    const size = this.script === 'pages' || this.script === 'gap' ? 2 : this.files.length;
    const rows = this.files.slice(offset, offset + size).map((path) => [path]);
    const more = offset + rows.length < this.files.length;
    const next = this.script === 'gap' ? offset + rows.length + 1 : offset + rows.length;
    return text({
      status: 'ok',
      rows,
      // As Codebase under its row window: a page that announces another counts only the rows up to its end, a lower
      // bound that grows from page to page; the host reads the count of the count query, never this one.
      total_count: more ? offset + rows.length : this.files.length,
      ...(more ? { next_offset: next } : {}),
    });
  }

  /** The one cell of the count query: a string of digits, as Codebase gives every cell, unless the script says else. */
  private count(): unknown {
    const counts: Partial<Record<Script, unknown>> = {
      short: String(this.files.length + 1),
      endless: '3',
      repeat: '2',
      'empty-page': '2',
      'empty-id': '1',
      'zero-next': '1',
      'fractional-next': '3',
      'count-negative': '-1',
      'count-fraction': '1.5',
      'count-number': this.files.length,
      'count-unsafe': '9007199254740992',
      'count-safe': '9007199254740991',
    };
    return this.script in counts ? counts[this.script] : String(this.files.length);
  }

  /** The pages of the scripts that page outside the protocol; `undefined` for the others. */
  private page(offset: number): unknown {
    const ok = (rows: string[][], next_offset?: number) => ({
      status: 'ok',
      rows,
      total_count: offset + rows.length,
      ...(next_offset === undefined ? {} : { next_offset }),
    });
    if (this.script === 'endless') return ok([[`f${String(offset).padStart(6, '0')}`]], offset + 1);
    if (this.script === 'repeat') return ok([['a.js']], offset + 1);
    if (this.script === 'empty-page') return offset === 0 ? ok([['a.js']], 1) : ok([], 1);
    if (this.script === 'empty-id') return ok([['']]);
    if (this.script === 'zero-next') return ok([], 0);
    if (this.script === 'fractional-next') return ok([['a.js']], 1.5);
    return undefined;
  }

  private hello(
    message: Message,
    out: PassThrough,
    end: () => void,
    send: (value: unknown) => void,
    reply: (result: unknown) => void,
  ): void {
    this.seen.initialize = message.params;
    if (this.script.startsWith('ends')) return end();
    if (this.script === 'not-json') return void out.write('not json\n');
    if (this.script === 'other-id') return send({ jsonrpc: '2.0', id: message.id! + 1, result: {} });
    if (this.script === 'own-request') return send({ jsonrpc: '2.0', id: message.id, method: 'roots/list' });
    if (this.script === 'rpc-error')
      return send({ jsonrpc: '2.0', id: message.id, error: { code: -32600, message: 'refused' } });
    if (this.script === 'oversize') {
      // A frame one byte past the limit, then its end and a valid answer: neither may be read.
      out.write(Buffer.alloc(MAX_FRAME_BYTES + 1, 0x20));
      out.write('\n');
    }
    // A frame one byte past the limit with its end in the same chunk, then a valid answer.
    if (this.script === 'oversize-line')
      out.write(Buffer.alloc(MAX_FRAME_BYTES + 2, 0x20).fill(10, MAX_FRAME_BYTES + 1));
    if (this.script === 'frame-limit') {
      // One chunk: a whole line, then a line of exactly the limit without its end, which the next chunk brings.
      const head = '{"jsonrpc":"2.0","method":"notifications/message","params":"';
      const whole = `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message' })}\n`;
      out.write(whole + head + 'x'.repeat(MAX_FRAME_BYTES - head.length - 2) + '"}');
      out.write('\n');
    }
    const version =
      this.script === 'other-version'
        ? '0.14.0'
        : this.script === 'escape-version'
          ? `\u001b[2J${VERSION}\u009b`
          : VERSION;
    return reply(
      this.script === 'no-version' ? { serverInfo: {} } : { serverInfo: { name: 'codebase', version } },
    );
  }
}

interface Message {
  readonly jsonrpc: string;
  readonly id?: number;
  readonly method: string;
  readonly params?: unknown;
}

function scratch(world: World, prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const listed = (text: string): string[] => (text === '' ? [] : text.split(', '));

/** A binary to pin (its bytes only matter for the digest) and the pin of it. */
function pinnedBinary(world: World): { binary: string; pin: CodebasePin } {
  const binary = join(scratch(world, 'aos-cb-bin-'), 'ai-architect-mcp-codebase');
  writeFileSync(binary, 'scripted codebase');
  const sha = createHash('sha256').update('scripted codebase').digest('hex');
  return {
    binary,
    pin: { version: VERSION, target: 'any', asset: 'a.tar.gz', asset_sha256: sha, binary_sha256: sha },
  };
}

interface Arranged {
  readonly graph: CodeGraph;
  readonly repo: string;
  readonly parent: string;
  readonly server?: ScriptedCodebase;
  readonly binary?: string;
  /** The real path of the repository, when `repo` names it through a link. */
  readonly real?: string;
}

function arrange(
  world: World,
  adapter: string,
  files: readonly string[],
  options: {
    script?: Script;
    refuse?: boolean;
    pin?: 'none' | 'other';
    binary?: 'absent';
    parent?: 'absent';
    stuck?: { stop?: boolean; graph?: boolean };
  } = {},
): Arranged {
  const repo = scratch(world, 'aos-cb-repo-');
  const parent = scratch(world, 'aos-cb-graphs-');
  if (adapter === 'in-memory') {
    const graph = new InMemoryCodeGraph(
      { [repo]: files },
      { version: VERSION, binary_sha256: 'c'.repeat(64) },
    );
    return { graph, repo, parent };
  }
  assert.equal(adapter, 'sandbox');
  const server = new ScriptedCodebase(files, options.script ?? 'answers', options.refuse, options.stuck);
  // A graph folder the scripted server closed is opened again, before the parent is removed (cleanups run in reverse).
  world.cleanups.push(() => {
    for (const name of readdirSync(parent))
      if (existsSync(join(parent, name, 'locked'))) chmodSync(join(parent, name, 'locked'), 0o700);
  });
  const { binary, pin } = pinnedBinary(world);
  // The repository and the parent of the graph folders are named through links: the adapter works on their real paths.
  const links = scratch(world, 'aos-cb-links-');
  symlinkSync(repo, join(links, 'repo'));
  symlinkSync(parent, join(links, 'graphs'));
  const graph = new SandboxCodeGraph({
    runner: (variables) => server.runner(variables),
    binary: options.binary === 'absent' ? join(parent, 'absent') : binary,
    pin:
      options.pin === 'none'
        ? undefined
        : options.pin === 'other'
          ? { ...pin, binary_sha256: 'd'.repeat(64) }
          : pin,
    graphParent: options.parent === 'absent' ? join(parent, 'absent') : join(links, 'graphs'),
  });
  world.state['pinned'] = pin.binary_sha256;
  return { graph, repo: join(links, 'repo'), real: repo, parent, server, binary };
}

Given(
  'the {string} code graph over a repository holding {string}',
  function (this: World, adapter: string, files: string) {
    this.state['arranged'] = arrange(this, adapter, listed(files));
  },
);

Given(
  'the {string} code graph over a repository holding {string}, in pages of two that count only the rows up to their end, with notifications',
  function (this: World, adapter: string, files: string) {
    this.state['arranged'] = arrange(this, adapter, listed(files), { script: 'pages' });
  },
);

Given(
  'the {string} code graph over a repository holding {string}, sending first a notification of exactly the frame limit',
  function (this: World, adapter: string, files: string) {
    this.state['arranged'] = arrange(this, adapter, listed(files), { script: 'frame-limit' });
  },
);

Given('the {string} code graph over a repository it cannot read', function (this: World, adapter: string) {
  const arranged = arrange(this, adapter, ['a.js'], { script: 'ends' });
  // The in-memory adapter holds a graph for its own repository only: another one has none.
  this.state['arranged'] =
    adapter === 'in-memory' ? { ...arranged, repo: scratch(this, 'aos-cb-other-') } : arranged;
});

const CASES: Record<string, Parameters<typeof arrange>[3]> = {
  'binary differs from its pin': { pin: 'other' },
  'platform has no pin': { pin: 'none' },
  'binary is absent': { binary: 'absent' },
  'server reports another version': { script: 'other-version' },
  'server answers initialize with no version': { script: 'no-version' },
  'server answers with a JSON-RPC error': { script: 'rpc-error' },
  'server reports a tool error': { script: 'tool-error' },
  'server answers a tool with no text': { script: 'no-text' },
  'server writes a line that is not JSON': { script: 'not-json' },
  'server answers another request': { script: 'other-id' },
  'server sends a request of its own': { script: 'own-request' },
  'server answers a page that is not of files': { script: 'not-a-page' },
  'server skips rows between two pages': { script: 'gap' },
  'server announces more files than it pages': { script: 'short' },
  'server writes a frame beyond the limit': { script: 'oversize' },
  'server writes a whole line beyond the limit': { script: 'oversize-line' },
  'server ends before it answers': { script: 'ends' },
  'server ends before it answers, after more on its stderr than the host keeps': { script: 'ends-noisy' },
  'server ends its stdout before the host receives that stderr': { script: 'ends-late' },
  'server reports a version holding terminal escapes': { script: 'escape-version' },
  'server pages without end': { script: 'endless' },
  'server repeats its page': { script: 'repeat' },
  'server pages its ids out of order': { script: 'disorder' },
  'server announces another page after an empty one': { script: 'empty-page' },
  'server pages a file with an empty id': { script: 'empty-id' },
  'server counts its files with a negative number': { script: 'count-negative' },
  'server counts its files with a fraction': { script: 'count-fraction' },
  'server counts its files with a JSON number': { script: 'count-number' },
  'server counts more files than a safe integer holds': { script: 'count-unsafe' },
  'server counts as many files as a safe integer holds': { script: 'count-safe' },
  'server announces a next offset of zero': { script: 'zero-next' },
  'server announces a next offset that is not whole': { script: 'fractional-next' },
  'sandbox refuses to start': { refuse: true },
  'graph folder cannot be made': { parent: 'absent' },
};

Given(/^the sandbox code graph whose (.+)$/, function (this: World, which: string) {
  const options = CASES[which];
  assert.ok(options !== undefined, `no case named "${which}"`);
  this.state['arranged'] = arrange(this, 'sandbox', ['a.js', 'b.js', 'c.js'], options);
});

const STUCK: Record<string, Parameters<typeof arrange>[3]> = {
  'its sandbox does not stop': { stuck: { stop: true } },
  'its graph folder cannot be removed': { stuck: { graph: true } },
  'its sandbox does not stop and its graph folder cannot be removed': { stuck: { stop: true, graph: true } },
  'the server ends before it answers and its sandbox does not stop': {
    script: 'ends',
    stuck: { stop: true },
  },
};

Given(/^the sandbox code graph of a reading after which (.+)$/, function (this: World, which: string) {
  const options = STUCK[which];
  assert.ok(options !== undefined, `no case named "${which}"`);
  this.state['arranged'] = arrange(this, 'sandbox', ['a.js', 'b.js'], options);
});

Then(
  'the reading is {string} and names, beside it, what it left: {string}',
  function (this: World, outcome: string, left: string) {
    const read = readOf(this);
    if (read.status === 'ok') assert.equal(`ok: ${read.graph.files.join(', ')}`, outcome);
    else assert.equal(`failed: ${read.error.code}`, outcome);
    const { parent, server } = this.state['arranged'] as Arranged;
    const [folder] = readdirSync(parent);
    const expected = left
      .split('; ')
      .map((part) =>
        part === 'stop'
          ? 'the sandbox did not stop: Error: scripted stop failure'
          : `the graph folder ${join(realpathSync(parent), folder!)} was not removed: `,
      );
    assert.equal(read.leftover?.code, 'CODE_GRAPH_LEFTOVER');
    const parts = read.leftover.message.split('; ');
    assert.equal(parts.length, expected.length, read.leftover.message);
    parts.forEach((part, i) => assert.ok(part.startsWith(expected[i]!), part));
    assert.equal(server!.stopped, 1);
  },
);

When('the host reads the code graph of that repository', async function (this: World) {
  const arranged = this.state['arranged'] as Arranged;
  this.state['read'] = await arranged.graph.files(arranged.repo);
});

const readOf = (world: World) => world.state['read'] as CodeGraphResult;

Then('the code graph holds exactly {string} from the pinned binary', function (this: World, files: string) {
  const read = readOf(this);
  assert.equal(read.status, 'ok', JSON.stringify(read));
  if (read.status !== 'ok') return;
  assert.deepEqual(read.graph.files, listed(files));
  assert.equal(read.graph.producer.version, VERSION);
  const arranged = this.state['arranged'] as Arranged;
  if (arranged.server !== undefined) assert.equal(read.graph.producer.binary_sha256, this.state['pinned']);
});

Then('the code graph reading failed with {string}', function (this: World, code: string) {
  const read = readOf(this);
  assert.equal(read.status, 'failed');
  if (read.status === 'failed') assert.equal(read.error.code, code, read.error.message);
});

Then(
  'the code graph reading failed with {string}, saying {string}',
  function (this: World, code: string, said: string) {
    const read = readOf(this);
    assert.equal(read.status, 'failed');
    if (read.status !== 'failed') return;
    assert.equal(read.error.code, code, read.error.message);
    assert.ok(read.error.message.includes(said), read.error.message);
  },
);

Then(
  'the binary was launched once, under profile {string}, from the repository, to write in its graph folder alone',
  function (this: World, profile: string) {
    const { server, repo, parent, binary } = this.state['arranged'] as Arranged;
    assert.equal(server!.launches.length, 1);
    const [{ request, variables }] = server!.launches as [Launch];
    const command = [binary, '--read-only-repo', '--state-dir', variables.graph];
    assert.deepEqual(request, { profile, cwd: repo, command });
    assert.deepEqual(Object.keys(variables), ['graph']);
    assert.match(relative(parent, variables.graph), /^code-graph-[A-Za-z0-9]{6}$/);
    assert.equal(server!.seen.graphReal, true, 'the graph folder is named by its real path');
    assert.deepEqual(server!.seen.initialize, {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'architect-os-plan', version: '0.1.0' },
    });
    assert.deepEqual(server!.seen.notified, ['notifications/initialized']);
  },
);

Then(
  'the analysis read the real path of the repository and wrote its graph in that folder, outside the repository',
  function (this: World) {
    const { server, real } = this.state['arranged'] as Arranged;
    const [{ variables }] = server!.launches as [Launch];
    assert.deepEqual(server!.analyzed, [{ path: real, output_dir: variables.graph }]);
    assert.equal(variables.graph.startsWith(`${real!}/`), false);
  },
);

Then(
  'the Define projection holds {int} declarations, {int} paths and {int} references that Codebase gives by pages of {int}',
  async function (this: World, symbols: number, paths: number, references: number, page: number) {
    assert.deepEqual([symbols, paths, references, page], [CITED, CITED, CITED, PAGE]);
    const arranged = arrange(this, 'sandbox', [], { script: 'cited-pages' });
    this.state['arranged'] = arranged;
    const { graph, repo } = arranged;
    assert.ok(graph instanceof SandboxCodeGraph);
    const read = await graph.grounding(
      repo,
      { commit: 'a'.repeat(40), tree: 'b'.repeat(40) },
      'Explain total',
    );
    const { matched_symbols, matched_paths, unresolved_references } = read;
    const whole = citedPage(0, 'answers').prd_context;
    assert.deepEqual(
      { matched_symbols, matched_paths, unresolved_references },
      {
        matched_symbols: whole.matched_symbols,
        matched_paths: whole.matched_paths,
        unresolved_references: whole.unresolved_references,
      },
    );
    assert.deepEqual([matched_symbols.length, matched_paths?.length], [CITED, CITED]);
  },
);

Then('the Define projection handles {string} from Codebase', async function (this: World, script: Script) {
  const arranged = arrange(this, 'sandbox', [], { script });
  this.state['arranged'] = arranged;
  const { graph, repo } = arranged;
  assert.ok(graph instanceof SandboxCodeGraph);
  const source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40) };
  const read = graph.grounding(repo, source, 'Explain total');
  if (script !== 'answers' && script !== 'cites')
    return assert.rejects(read, {
      message: 'CODE_GRAPH_INVALID',
      cause:
        script === 'cites-twice' || script === 'cites-hidden'
          ? 'prepare_prd_input: invalid Define observations'
          : ['cited-back', 'cited-past', 'cited-growing'].includes(script)
            ? 'prepare_prd_input: a page that does not follow the last'
            : 'prepare_prd_input: inconsistent feature response',
    });
  const cited = {
    matched_paths: ['docs/', 'billing.ts'],
    unresolved_references: [{ reference: 'subtotal', reason: 'no_declaration' }],
  };
  assert.deepEqual(await read, {
    ...source,
    producer: { version: VERSION, binary_sha256: this.state['pinned'] },
    graph_stats: { nodes: 2, edges: 1, communities: 1, processes: 0 },
    matched_symbols: [
      { qualified_name: 'billing.ts::total', file_path: 'billing.ts', match_mode: 'exact_name' },
    ],
    ...(script === 'cites' && cited),
  });
});

Then(
  'the Define projection stops on invalid evidence or a sandbox left behind',
  async function (this: World) {
    for (const stop of [false, true]) {
      const { graph, repo, parent } = arrange(this, 'sandbox', [], { stuck: { stop } });
      assert.ok(graph instanceof SandboxCodeGraph);
      await assert.rejects(
        graph.grounding(repo, { commit: 'a'.repeat(40), tree: 'b'.repeat(stop ? 40 : 41) }, 'Explain total'),
        {
          message: stop ? 'CODE_GRAPH_LEFTOVER' : 'CODE_GRAPH_INVALID',
          ...(!stop && { cause: 'prepare_prd_input: invalid Define observations' }),
        },
      );
      assert.deepEqual(readdirSync(parent), []);
    }
  },
);

Then('the graph folder is removed and the sandbox stopped', function (this: World) {
  const { server, parent } = this.state['arranged'] as Arranged;
  assert.deepEqual(readdirSync(parent), []);
  assert.equal(server!.stopped, 1);
});

Then('no graph folder is left', function (this: World) {
  const { parent, server } = this.state['arranged'] as Arranged;
  assert.deepEqual(readdirSync(parent), []);
  assert.equal(readOf(this).leftover, undefined);
  // Every sandbox that started was stopped; one refused at its start has nothing to stop.
  assert.equal(server!.stopped, server!.started);
});

// The committed pin and its broken copies.

When(
  'I read the committed Codebase pin for {string} and {string}',
  function (this: World, a: string, b: string) {
    const text = readFileSync(PINS, 'utf8');
    this.state['pins'] = [pinFor(text, a), pinFor(text, b)];
    this.state['targets'] = [a, b];
  },
);

Then(
  'each names version {string}, its release archive and two SHA-256',
  function (this: World, version: string) {
    const pins = this.state['pins'] as (CodebasePin | undefined)[];
    const targets = this.state['targets'] as string[];
    pins.forEach((pin, index) => {
      assert.ok(pin !== undefined, `no pin for ${targets[index]}`);
      assert.equal(pin.version, version);
      assert.equal(pin.target, targets[index]);
      assert.match(pin.asset, /^ai-architect-mcp-codebase-(macos-aarch64|linux-x86_64)\.tar\.gz$/);
      assert.match(pin.asset_sha256, /^[0-9a-f]{64}$/);
      assert.match(pin.binary_sha256, /^[0-9a-f]{64}$/);
    });
  },
);

const BROKEN: Record<string, (text: string) => string> = {
  'a line that is not a pin': (text) => text.replace(`${VERSION} linux-x64`, `${VERSION}  linux-x64`),
  'the target darwin-arm64 twice': (text) =>
    text + text.split('\n').find((l) => l.includes('darwin-arm64'))! + '\n',
  'a second version for linux-x64': (text) => text.replace(`${VERSION} linux-x64`, `${VERSION}1 linux-x64`),
  'no line for darwin-arm64': (text) =>
    text
      .split('\n')
      .filter((line) => !line.includes(' darwin-arm64 '))
      .join('\n'),
  'a sixth field after a pin': (text) => text.replace(/(darwin-arm64 .*)$/m, '$1 extra'),
  'a character before a pin': (text) => text.replace(`${VERSION} darwin-arm64`, `v${VERSION} darwin-arm64`),
  'an upper-case digest for darwin-arm64': (text) =>
    text
      .split('\n')
      .map((line) => {
        if (!line.includes(' darwin-arm64 ')) return line;
        const fields = line.split(' ');
        return [...fields.slice(0, 4), fields[4]!.toUpperCase()].join(' ');
      })
      .join('\n'),
};

Given(/^the committed Codebase pin with (.+)$/, function (this: World, change: string) {
  const broken = BROKEN[change];
  assert.ok(broken !== undefined, `no change named "${change}"`);
  const text = readFileSync(PINS, 'utf8');
  assert.ok(pinFor(text, 'darwin-arm64') !== undefined, 'the committed pin names darwin-arm64');
  this.state['broken'] = broken(text);
});

Then('the pin names nothing for {string}', function (this: World, target: string) {
  assert.equal(pinFor(this.state['broken'] as string, target), undefined);
});

// The production composition, over the committed pin.

When(
  'the production code graph reads a repository with a binary that is not the pinned one',
  async function (this: World) {
    const binary = join(scratch(this, 'aos-cb-bin-'), 'ai-architect-mcp-codebase');
    writeFileSync(binary, 'not the pinned binary');
    this.state['read'] = await (await productionCodeGraph(binary)).files(scratch(this, 'aos-cb-repo-'));
  },
);

Given('a Codebase pin line {string}', function (this: World, line: string) {
  this.state['line'] = line;
});

Then(
  'it is read whole for {string}: version {string}, archive {string}',
  function (this: World, target: string, version: string, asset: string) {
    const pin = pinFor(`${this.state['line'] as string}\n`, target);
    assert.deepEqual(pin && [pin.version, pin.target, pin.asset], [version, target, asset]);
    assert.equal(pin!.asset_sha256, 'a'.repeat(64));
    assert.equal(pin!.binary_sha256, 'b'.repeat(64));
  },
);

When('the production code graph reads a repository with no pin file', async function (this: World) {
  const binary = join(scratch(this, 'aos-cb-bin-'), 'ai-architect-mcp-codebase');
  writeFileSync(binary, 'any binary');
  const pins = join(scratch(this, 'aos-cb-pins-'), 'absent');
  this.state['read'] = await (await productionCodeGraph(binary, pins)).files(scratch(this, 'aos-cb-repo-'));
});

When('the production code graph reads a repository with an absent binary', async function (this: World) {
  const binary = join(scratch(this, 'aos-cb-bin-'), 'absent');
  this.state['read'] = await (await productionCodeGraph(binary)).files(scratch(this, 'aos-cb-repo-'));
});

Then(
  'the code graph reading failed with {string}, naming the committed digest of this platform',
  function (this: World, code: string) {
    const read = readOf(this);
    assert.equal(read.status, 'failed');
    if (read.status !== 'failed') return;
    assert.equal(read.error.code, code);
    const pin = pinFor(readFileSync(PINS, 'utf8'), `${process.platform}-${process.arch}`);
    assert.ok(pin !== undefined, 'the committed pin names this platform');
    assert.ok(read.error.message.endsWith(`pinned ${pin.binary_sha256}`), read.error.message);
  },
);

// plan prepare-graph, through the entry of the command.

const EXAMPLE = join('docs', 'examples', 'first-plan');

interface Printed {
  code: number;
  out: string;
  err: string;
}

async function plan(
  argv: readonly string[],
  graph: (binary: string) => Promise<CodeGraph>,
  signals?: EventEmitter,
): Promise<Printed> {
  const printed = { code: -1, out: '', err: '' };
  printed.code = await runPlan(
    {
      argv: [process.execPath, 'plan', ...argv],
      stdout: { write: (text: string) => (printed.out += text) },
      stderr: { write: (text: string) => (printed.err += text) },
      ...(signals === undefined
        ? {}
        : {
            on: (name: string, handler: () => void) => signals.on(name, handler),
            off: (name: string, handler: () => void) => signals.off(name, handler),
          }),
    },
    undefined,
    undefined,
    graph,
  );
  return printed;
}

Given('a Plan proposal naming the files {string}', function (this: World, files: string) {
  const dir = scratch(this, 'aos-cb-plan-');
  const proposal = JSON.parse(readFileSync(join(EXAMPLE, 'proposal.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  writeFileSync(join(dir, 'proposal.json'), JSON.stringify({ ...proposal, files: listed(files) }));
  this.state['sources'] = [
    join(EXAMPLE, 'define.json'),
    join(dir, 'proposal.json'),
    join(EXAMPLE, 'policy.json'),
  ];
});

Given('the bundled first Plan example, which names no file', function (this: World) {
  this.state['sources'] = ['define', 'proposal', 'policy'].map((name) => join(EXAMPLE, `${name}.json`));
});

When(
  'I prepare that Plan with the {string} code graph of a repository holding {string}',
  async function (this: World, adapter: string, files: string) {
    const arranged = arrange(this, adapter, listed(files));
    this.state['arranged'] = arranged;
    const sources = this.state['sources'] as string[];
    this.state['asked'] = [] as string[];
    const graph = async (binary: string) => {
      (this.state['asked'] as string[]).push(binary);
      return arranged.graph;
    };
    this.state['prepared'] = await plan(['prepare', ...sources], graph);
    this.state['printed'] = await plan(['prepare-graph', ...sources, arranged.repo, '/opt/codebase'], graph);
  },
);

When(
  'I prepare that Plan with the {string} code graph of another repository',
  async function (this: World, adapter: string) {
    const arranged = arrange(this, adapter, ['src/index.js']);
    const other = scratch(this, 'aos-cb-other-');
    const sources = this.state['sources'] as string[];
    this.state['printed'] = await plan(
      ['prepare-graph', ...sources, other, '/opt/codebase'],
      async () => arranged.graph,
    );
  },
);

When(
  'I prepare that Plan with a sandbox code graph whose sandbox does not stop',
  async function (this: World) {
    const arranged = arrange(this, 'sandbox', ['src/index.js'], { stuck: { stop: true } });
    this.state['arranged'] = arranged;
    const sources = this.state['sources'] as string[];
    this.state['printed'] = await plan(
      ['prepare-graph', ...sources, arranged.repo, '/opt/codebase'],
      async () => arranged.graph,
    );
  },
);

Then(
  'plan prepare-graph exits 0, prints the preview, and says on its error output only {string}',
  function (this: World, said: string) {
    const printed = printedOf(this);
    assert.equal(printed.code, 0, printed.err);
    const part = (JSON.parse(printed.out) as { code_graph: Record<string, unknown> }).code_graph;
    assert.deepEqual(part['known'], ['src/index.js']);
    assert.equal(printed.err, `architect-os plan: ${said}\n`);
  },
);

When('I prepare that Plan with a relative {word}', async function (this: World, which: string) {
  const sources = this.state['sources'] as string[];
  this.state['asked'] = [] as string[];
  const args = which === 'repo' ? ['clsx', '/opt/codebase'] : ['/repo', 'codebase'];
  this.state['printed'] = await plan(['prepare-graph', ...sources, ...args], async (binary) => {
    (this.state['asked'] as string[]).push(binary);
    return new InMemoryCodeGraph({}, { version: VERSION, binary_sha256: 'c'.repeat(64) });
  });
});

const printedOf = (world: World) => world.state['printed'] as Printed;

Then('the printed Plan is the one plan prepare prints', function (this: World) {
  const prepared = this.state['prepared'] as Printed;
  const printed = printedOf(this);
  assert.equal(prepared.code, 0, prepared.err);
  assert.equal(printed.code, 0, printed.err);
  assert.deepEqual((JSON.parse(printed.out) as { plan: unknown }).plan, JSON.parse(prepared.out));
  assert.equal(printed.err, '');
  assert.deepEqual(this.state['asked'], ['/opt/codebase']);
});

Then(
  'the code graph part names known {string} and unknown {string}, with no approval binding',
  function (this: World, known: string, unknown: string) {
    const part = (JSON.parse(printedOf(this).out) as { code_graph: Record<string, unknown> }).code_graph;
    assert.deepEqual(part['known'], listed(known));
    assert.deepEqual(part['unknown'], listed(unknown));
    assert.equal(part['graph_files'], 2);
    assert.equal(part['approval_binding'], 'none');
    assert.equal((part['producer'] as { version: string }).version, VERSION);
    assert.equal(part['repo'], (this.state['arranged'] as Arranged).repo);
  },
);

Then('the code graph part names no known and no unknown file', function (this: World) {
  const part = (JSON.parse(printedOf(this).out) as { code_graph: Record<string, unknown> }).code_graph;
  assert.deepEqual([part['known'], part['unknown']], [[], []]);
});

Then('plan prepare-graph exits 2 with {string} and prints nothing', function (this: World, code: string) {
  const printed = printedOf(this);
  assert.equal(printed.code, 2);
  assert.equal(printed.out, '');
  assert.ok(printed.err.startsWith(`architect-os plan: ${code}: `), printed.err);
});

Then('plan prepare-graph exits 2 with its usage, reading no code graph', function (this: World) {
  const printed = printedOf(this);
  assert.equal(printed.code, 2);
  assert.equal(printed.out, '');
  assert.ok(
    printed.err.includes('plan prepare-graph <define> <proposal> <policy> <absolute-repo>'),
    printed.err,
  );
  assert.deepEqual(this.state['asked'], []);
});

// Interruptions: an aborted signal, before the reading, as the sandbox starts, or while the server analyses.

Given(
  'the {string} code graph of a reading interrupted by {string} before it starts',
  function (this: World, adapter: string, signal: string) {
    this.state['arranged'] = arrange(this, adapter, ['a.js']);
    const controller = new AbortController();
    controller.abort(signal);
    this.state['interruption'] = controller.signal;
  },
);

const INTERRUPTED: Record<string, Script> = {
  'while the sandbox starts': 'abort-at-start',
  'while its stderr stays open': 'ends-open',
};

Given(
  /^the sandbox code graph of a reading interrupted by (SIGINT|SIGTERM|SIGHUP) (while the sandbox starts|while the server analyses|as the process ends|while its stderr stays open)$/,
  function (this: World, signal: string, when: string) {
    const arranged = arrange(this, 'sandbox', ['a.js'], {
      script: INTERRUPTED[when] ?? 'hang',
    });
    const controller = new AbortController();
    arranged.server!.onWait = () => {
      controller.abort(signal);
      // The end reaches the client before the reading wakes on the interruption: the first refusal stands.
      if (when === 'as the process ends') arranged.server!.out!.emit('close');
    };
    this.state['arranged'] = arranged;
    this.state['interruption'] = controller.signal;
  },
);

Given('a signal that would interrupt that reading, never sent', function (this: World) {
  this.state['interruption'] = new AbortController().signal;
});

When('the host reads the code graph of that repository, interruptible', async function (this: World) {
  const arranged = this.state['arranged'] as Arranged;
  this.state['read'] = await arranged.graph.files(arranged.repo, this.state['interruption'] as AbortSignal);
});

function interruptedBy(world: World, signal: string): Arranged {
  const read = readOf(world);
  assert.equal(read.status, 'failed');
  if (read.status === 'failed')
    assert.deepEqual(read.error, { code: 'CODE_GRAPH_INTERRUPTED', message: `interrupted by ${signal}` });
  assert.equal(read.leftover, undefined);
  const arranged = world.state['arranged'] as Arranged;
  assert.deepEqual(readdirSync(arranged.parent), []);
  return arranged;
}

Then('nothing of that reading listens to the signal any more', function (this: World) {
  assert.deepEqual(getEventListeners(this.state['interruption'] as AbortSignal, 'abort'), []);
});

Then('the reading was interrupted by {string}, launching nothing', function (this: World, signal: string) {
  const { server } = interruptedBy(this, signal);
  assert.equal(server?.launches.length ?? 0, 0);
});

Then(
  'the reading was interrupted by {string}, its sandbox stopped and its graph folder removed',
  function (this: World, signal: string) {
    const { server } = interruptedBy(this, signal);
    assert.deepEqual([server!.started, server!.stopped], [1, 1]);
  },
);

Then('the reading failed, ending with the last bytes of the stderr of the process', function (this: World) {
  const read = readOf(this);
  assert.equal(read.status, 'failed');
  if (read.status !== 'failed') return;
  const kept = `${'x'.repeat(STDERR_TAIL_BYTES - 3)}END`;
  assert.deepEqual(read.error, {
    code: 'CODE_GRAPH_UNAVAILABLE',
    message: `the process ended before it answered; its stderr ends with ${JSON.stringify(kept)}`,
  });
});

Then('the refusal names the version as data, with no control character', function (this: World) {
  const read = readOf(this);
  assert.equal(read.status, 'failed');
  if (read.status !== 'failed') return;
  assert.equal(read.error.code, 'CODE_GRAPH_UNPINNED');
  assert.equal(read.error.message, `server version "\\u001b[2J${VERSION}\\u009b", pinned ${VERSION}`);
  assert.doesNotMatch(read.error.message, /[\u0000-\u001f\u007f-\u009f]/);
});

Then('the host listens no more to the output of the process', function (this: World) {
  const { server } = this.state['arranged'] as Arranged;
  assert.equal(server!.out!.listenerCount('data'), 0);
});

When(
  'I prepare that Plan with a sandbox code graph and the operator sends {string} during the reading',
  async function (this: World, signal: string) {
    const arranged = arrange(this, 'sandbox', ['src/index.js'], { script: 'hang' });
    this.state['arranged'] = arranged;
    const signals = new EventEmitter();
    this.state['signals'] = signals;
    arranged.server!.onWait = () => signals.emit(signal);
    const sources = this.state['sources'] as string[];
    this.state['printed'] = await plan(
      ['prepare-graph', ...sources, arranged.repo, '/opt/codebase'],
      async () => arranged.graph,
      signals,
    );
  },
);

Then(
  'plan prepare-graph exits 2 saying only {string}, and listens to no signal any more',
  function (this: World, said: string) {
    const printed = printedOf(this);
    assert.deepEqual(printed, { code: 2, out: '', err: `architect-os plan: ${said}\n` });
    const signals = this.state['signals'] as EventEmitter;
    assert.deepEqual(signals.eventNames(), []);
    const { server, parent } = this.state['arranged'] as Arranged;
    assert.deepEqual([server!.started, server!.stopped], [1, 1]);
    assert.deepEqual(readdirSync(parent), []);
  },
);
