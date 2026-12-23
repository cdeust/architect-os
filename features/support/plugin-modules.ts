import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The Claude Code plugin of this checkout. */
export const PLUGIN = fileURLToPath(new URL('../../plugins/architect-os', import.meta.url));

export interface Engine {
  readonly kind: 'named' | 'checkout' | 'installed';
  readonly directory: string;
  readonly repository: string;
  readonly record: string;
  readonly commit?: string;
}

export interface Tool {
  readonly name: string;
  readonly inputSchema: object;
  readonly call: (context: unknown, input: unknown) => Promise<ToolResult>;
}

export interface ToolResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface CallHandles {
  readonly say: (message?: string) => void;
  readonly own: (stop: () => void) => void;
}

interface PluginModules {
  readonly engine: {
    engineOf(where: { pluginRoot: string; dataRoot: string; env: NodeJS.ProcessEnv }): Engine;
    missingOf(engine: Engine, env: NodeJS.ProcessEnv): string[];
    codebaseOf(directory: string, platform?: string): { version: string; root: string; binary: string };
  };
  readonly setup: { keepEngine(engine: Engine, now?: number): string[] };
  readonly mcp: {
    serve(options: {
      input: Readable;
      output: Writable;
      server: object;
      tools: readonly object[];
      call: (tool: Tool, input: Record<string, unknown>, handles: CallHandles) => Promise<ToolResult>;
      every?: number;
    }): Promise<void>;
  };
  readonly run: {
    start(
      file: string,
      args: readonly string[],
      options: { cwd: string; env: NodeJS.ProcessEnv; heard?: (line: string) => void },
    ): { done: Promise<ToolResult & { signal?: string }>; stop: () => void };
  };
}

/** A module of the plugin, which Claude Code runs as it is: plain JavaScript, typed here for the scenarios. */
export async function pluginModule<Name extends keyof PluginModules>(
  name: Name,
): Promise<PluginModules[Name]> {
  return import(pathToFileURL(join(PLUGIN, 'lib', `${name}.mjs`)).href) as Promise<PluginModules[Name]>;
}
