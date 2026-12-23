import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineEnvironment, engineOf, missingOf } from '../lib/engine.mjs';
import { serve } from '../lib/mcp.mjs';
import { start } from '../lib/run.mjs';
import { keepEngine } from '../lib/setup.mjs';
import { flags, TOOLS } from '../lib/tools.mjs';

// The MCP server of the plugin (docs/design/journal/428.md): Claude Code starts it with Node, as it starts Spec's.
// CLAUDE_PLUGIN_ROOT is the installed plugin and CLAUDE_PLUGIN_DATA the directory Claude Code keeps across its versions.
const env = process.env;
const pluginRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const dataRoot = env.CLAUDE_PLUGIN_DATA ?? join(homedir(), '.architect-os-plugin');
const read = (...path) => readFileSync(join(pluginRoot, ...path), 'utf8');
const manifest = JSON.parse(read('.claude-plugin', 'plugin.json'));
mkdirSync(dataRoot, { recursive: true, mode: 0o700 });

/** One call: the engine as it is now, and commands that end with the call. */
function call(tool, input, { say, own }) {
  const engine = engineOf({ pluginRoot, dataRoot, env });
  const missing = tool.early ? [] : missingOf(engine, env);
  if (missing.length > 0)
    throw new Error(`ENGINE_NOT_READY: call setup first (missing: ${missing.join(', ')})`);
  if (!tool.early) keepEngine(engine);
  const run = (file, args, options) => {
    const { done, stop } = start(file, args, {
      ...options,
      group: true,
      heard: (line) => line.trim() && say(line),
    });
    own(stop);
    return done;
  };
  // The one implementation of each command is the one of the terminal, run by the same Node.
  const deliver = (subcommand, values) => {
    const words = flags({ launcher: engine.directory, ...values });
    const entry = join(pluginRoot, 'libexec', 'deliver-entry.mjs');
    return run(process.execPath, [entry, subcommand, ...words], {
      cwd: homedir(),
      env: engineEnvironment(env),
    });
  };
  return tool.call({ pluginRoot, dataRoot, env, engine, run, deliver, say }, input);
}

const stopped = new AbortController();
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => stopped.abort());
await serve({
  input: process.stdin,
  output: process.stdout,
  signal: stopped.signal,
  server: {
    serverInfo: { name: manifest.name, title: 'Architect OS', version: basename(pluginRoot) },
    instructions: read('libexec', 'instructions.md'),
  },
  tools: TOOLS,
  call: async (...args) => call(...args),
});
// After a signal the client may keep its end open.
process.stdin.destroy();
