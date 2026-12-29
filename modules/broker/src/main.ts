import type { Readable, Writable } from 'node:stream';
import { inputOver } from '@architect-os/contracts';
import type { Relay } from '@architect-os/sandbox';
import { BrokerService } from './application/broker-service.js';
import { RequestCounts, SpendBound } from './domain/bounds.js';
import { TokenTable } from './domain/tokens.js';
import { accountHome } from './infrastructure/account-home.js';
import { loadBrokerConfig, type BrokerConfig } from './infrastructure/config.js';
import { readKeyFile } from './infrastructure/key-file.js';
import { startBrokerRelay } from './infrastructure/relay.js';
import { openChannel, stdioTransport } from './presentation/mcp-server.js';

/** The transport of the broker's MCP server: its stdio in production, a pair of streams in a scenario. */
export type BrokerTransport = Parameters<typeof openChannel>[1];

export interface StartedBroker {
  readonly service: BrokerService;
  readonly relay: Relay;
  close(): Promise<void>;
}

/**
 * Starts the broker (docs/design/platform-v3-srt.md, §2, Broker): its key file is checked first (a broker that cannot
 * spend does not start), then its one listener, then its MCP server on `transport`. The server comes last so that its
 * answer means the broker is whole: a parent that got an answer to `initialize` can send a worker to the listener at
 * once, and a broker that cannot listen never answers. An MCP server that cannot open closes the listener.
 */
export async function start(
  config: BrokerConfig,
  transport: BrokerTransport,
  port = config.port,
): Promise<StartedBroker> {
  readKeyFile(config.keyFile);
  const service = new BrokerService(
    new TokenTable(),
    new SpendBound(config.bounds),
    new RequestCounts(config.bounds.requestsPerToken),
  );
  // The channel opens after the listener, which reports each answer on it: no answer is relayed before a token is
  // granted, and a token is granted over the channel.
  let channel: Awaited<ReturnType<typeof openChannel>>;
  const relay = await startBrokerRelay(
    config,
    {
      authorize: (key) => service.authorize(key),
      bound: (key, path, body) => service.admit(key, path, body),
    },
    (record) => channel.notify(record),
    port,
  );
  try {
    channel = await openChannel(service, transport);
  } catch (error) {
    await relay.close();
    throw error;
  }
  return {
    service,
    relay,
    close: async () => {
      await relay.close();
      await channel.close();
    },
  };
}

/** The file of the configuration: `BROKER_CONFIG`, or the `broker.json` of the module. */
export const configFile = (env: Readonly<Record<string, string | undefined>>): string =>
  env['BROKER_CONFIG'] ?? new URL('../broker.json', import.meta.url).pathname;

/**
 * The process of the broker, child of the gateway: MCP on stdin and stdout, nothing else written to stdout. It ends when
 * its stdin ends, its parent gone: 0; a broker that cannot start or read its stdin writes why on stderr: 1.
 */
export async function serve(
  env: Readonly<Record<string, string | undefined>>,
  stdin: Readable,
  stdout: Writable,
  stderr: Writable,
): Promise<number> {
  let broker: StartedBroker;
  try {
    broker = await start(loadBrokerConfig(configFile(env), accountHome()), stdioTransport(stdin, stdout));
  } catch (error) {
    stderr.write(`broker: ${(error as Error).message}\n`);
    return 1;
  }
  const failed = await inputOver(stdin);
  await broker.close();
  if (failed === null) return 0;
  stderr.write(`broker: its stdin failed: ${failed.message}\n`);
  return 1;
}
