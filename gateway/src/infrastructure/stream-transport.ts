import type { Readable, Writable } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { deserializeMessage } from '@modelcontextprotocol/sdk/shared/stdio.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { StreamCallerTransport } from '@architect-os/contracts';

/**
 * The client side of MCP on the stdio of a child the gateway did not spawn itself: a sandbox gives its stdout and its
 * stdin as streams (packages/sandbox, `Sandbox`). The transport closes when the stdout of the child closes, and when the
 * child writes what is not MCP: a module that breaks the protocol is treated as ended. The sandbox of the module is
 * stopped by its host (ModuleHost).
 */
export class StreamClientTransport extends StreamCallerTransport<JSONRPCMessage> implements Transport {
  /** @param serves the methods of the child whose content this side reads: no module and no worker is trusted with more. */
  constructor(input: Readable, output: Writable, ...serves: readonly string[]) {
    super(input, output, deserializeMessage, { serves });
  }
}

/**
 * The MCP client of the gateway on the streams of a child (its stdout to read, its stdin to write), once initialized:
 * a module in its sandbox, data, the broker. They all see the same client. `serves` are the notifications it reads.
 */
export async function connectOverStreams(
  input: Readable,
  output: Writable,
  ...serves: readonly string[]
): Promise<Client> {
  const client = new Client({ name: 'architect-os-gateway', version: '0.1.0' });
  await client.connect(new StreamClientTransport(input, output, ...serves));
  return client;
}
