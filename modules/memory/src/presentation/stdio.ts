import type { Readable, Writable } from 'node:stream';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { deserializeMessage } from '@modelcontextprotocol/sdk/shared/stdio.js';
import { inputOver, StreamTransport } from '@architect-os/contracts';

/**
 * Serves a module on the stdio of its process until its stdin is over (docs/design/platform-v3-srt.md, §2:
 * the children of the gateway die with it, at the end of their stdin), then closes the server. Gives the error its
 * stdin failed with, if it did.
 */
export async function serveStdio(
  server: McpServer,
  stdin: Readable,
  stdout: Writable,
): Promise<Error | null> {
  await server.connect(new StreamTransport(stdin, stdout, deserializeMessage));
  const failed = await inputOver(stdin);
  await server.close();
  return failed;
}
