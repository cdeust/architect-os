import type { Readable, Writable } from 'node:stream';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { deserializeMessage } from '@modelcontextprotocol/sdk/shared/stdio.js';
import { StreamTransport } from '@architect-os/contracts';

/**
 * Serves a module on the stdio of its process until its parent closes its stdin (docs/design/platform-v3-srt.md, §2:
 * the children of the gateway die with it, at the end of their stdin), then closes the server.
 */
export async function serveStdio(server: McpServer, stdin: Readable, stdout: Writable): Promise<void> {
  const ended = new Promise((resolve) => stdin.once('close', resolve));
  await server.connect(new StreamTransport(stdin, stdout, deserializeMessage));
  await ended;
  await server.close();
}
