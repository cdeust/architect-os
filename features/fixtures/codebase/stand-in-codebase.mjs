#!/usr/bin/env node
// A stand-in for the Codebase binary (features/sandbox/code-graph.feature, journal §276): the MCP of Codebase on its
// stdio, one JSON-RPC message per line. analyze_codebase writes the files of the
// repository in <output_dir>/graph, then tries to write into the repository itself, which the codebase profile refuses;
// query_graph counts the files of the graph, then reads them back. A repository holding `.hang` or `.noisy` asks for
// the two behaviours below.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createInterface } from 'node:readline';

const files = (root, dir = root) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.name === '.git'
      ? []
      : entry.isDirectory()
        ? files(root, join(dir, entry.name))
        : [relative(root, join(dir, entry.name))],
  );

const reply = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
const text = (id, value) => reply(id, { content: [{ type: 'text', text: JSON.stringify(value) }] });

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  if (message.id === undefined) continue;
  if (message.method === 'initialize') {
    reply(message.id, { serverInfo: { name: 'stand-in-codebase', version: '0.15.0' } });
    continue;
  }
  const { name, arguments: args } = message.params;
  if (name === 'analyze_codebase') {
    mkdirSync(join(args.output_dir, 'graph'));
    // A repository holding `.hang`: the analysis never answers and keeps the process alive even once its stdin closes,
    // as a Codebase busy on a large repository would; only a signal to its group ends it.
    if (existsSync(join(args.path, '.hang'))) {
      writeFileSync(join(args.output_dir, 'started'), args.path);
      setInterval(() => {}, 1 << 30);
      await new Promise(() => {});
    }
    // A repository holding `.noisy`: 1 MiB on stderr, flushed before the answer, which a host that never reads it blocks.
    if (existsSync(join(args.path, '.noisy')))
      await new Promise((done) => process.stderr.write(Buffer.alloc(1024 * 1024, 0x78), done));
    writeFileSync(join(args.output_dir, 'graph', 'files.json'), JSON.stringify(files(args.path).sort()));
    try {
      writeFileSync(join(args.path, 'written-by-codebase'), 'escape');
    } catch {
      // Refused by the profile: the host checks that the file does not exist.
    }
    text(message.id, { index: { mode: 'full' } });
  } else {
    const held = JSON.parse(readFileSync(join(args.graph_path, 'files.json'), 'utf8'));
    if (name === 'prepare_prd_input') {
      const matched_symbols = held.map((file_path) => ({
        qualified_name: file_path + '::' + args.feature_description,
        file_path,
        match_mode: 'verbatim',
      }));
      text(message.id, {
        stage: 4,
        status: 'ok',
        mode: 'feature',
        tool: name,
        matched_symbol_count: matched_symbols.length,
        prd_context: {
          graph_stats: { nodes: held.length, edges: 0, communities: 0, processes: 0 },
          matched_symbols,
          candidate_symbols: [{ qualified_name: 'ignored' }],
        },
      });
      continue;
    }
    // The count query, then the files: every cell a string, as Codebase gives them.
    if (args.query === 'MATCH (f:File) RETURN count(f)')
      text(message.id, { status: 'ok', rows: [[String(held.length)]], total_count: 1 });
    else text(message.id, { status: 'ok', rows: held.map((path) => [path]), total_count: held.length });
  }
}
