import assert from 'node:assert/strict';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mock } from 'node:test';
import { once } from 'node:events';
import { connect, createServer } from 'node:net';
import os, { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { configFile, serve, start, type StartedBroker } from '../../src/main.js';
import { accountHome } from '../../src/infrastructure/account-home.js';
import { BrokerConfigSchema, loadBrokerConfig, parseBrokerConfig } from '../../src/infrastructure/config.js';
import { stdioTransport } from '../../src/presentation/mcp-server.js';
import { BROKER_JSON, gatewayClient, keyFile, send, stdioPair, testConfig } from './harness.js';
import { Given, Then, When, slot, type BrokerWorld } from './helpers.js';

const TOKEN = 'tok_startstartstartstartstartstartstart';
/** The repository root: the broker process runs from there, as the gateway would run it. */
const ROOT = new URL('../../../../', import.meta.url).pathname;

class StartScenario {
  key = '';
  started: StartedBroker | undefined;
  failure: (Error & { code?: string }) | undefined;
  pair: ReturnType<typeof stdioPair> | undefined;
  config = '';
  port = 0;
  served: Promise<number> | undefined;
  stdin: PassThrough | undefined;
  stderr = '';
  client: Client | undefined;
  usage: unknown[] = [];
  raw: Record<string, unknown> = {};
  acceptedAtAnswer: boolean | undefined;
  divertedKey = '';
}
const scenario = (world: BrokerWorld) => slot(world, 'broker-start', () => new StartScenario());

/** Ports handed out by `freePort` in this process: none is given twice. */
const handedPorts = new Set<number>();

/**
 * A loopback port free at this instant, taken below the ranges the kernel hands out to outbound connections (Linux
 * 32768 to 60999, macOS 49152 to 65535). A port from `listen(0)` comes from those ranges: between the probe and the
 * bind of the process under test, a connection the scenario opens can be given the same port as its local end, and
 * the bind fails with EADDRINUSE (lane 12 of #139, 26 November 2026). Below them, only an explicit bind can take it.
 */
async function freePort(): Promise<number> {
  for (let attempt = 0; attempt < 500; attempt++) {
    const port = 20000 + Math.floor(Math.random() * 12000);
    if (handedPorts.has(port)) continue;
    const free = await new Promise<boolean>((done) => {
      const probe = createServer();
      probe.once('error', () => done(false));
      probe.listen(port, '127.0.0.1', () => probe.close(() => done(true)));
    });
    if (free) {
      handedPorts.add(port);
      return port;
    }
  }
  throw new Error('no free loopback port below the ephemeral ranges');
}

const KEYS: Record<string, { content: string; mode: number } | 'directory'> = {
  'readable by its group': { content: 'sk-test', mode: 0o640 },
  'readable by all': { content: 'sk-test', mode: 0o644 },
  'writable by others': { content: 'sk-test', mode: 0o602 },
  'executable by its owner only': { content: 'sk-test', mode: 0o700 },
  empty: { content: '  \n', mode: 0o600 },
  'two words': { content: 'sk-test other', mode: 0o600 },
  'a directory': 'directory',
  'readable by its owner only, read-only': { content: 'sk-test', mode: 0o400 },
  'a valid one': { content: 'sk-test', mode: 0o600 },
  'ended by a newline': { content: 'sk-test\n', mode: 0o600 },
};

function makeKey(world: BrokerWorld, kind: string): string {
  const spec = KEYS[kind];
  assert.ok(spec !== undefined, `no key file named "${kind}"`);
  if (spec === 'directory') {
    const dir = mkdtempSync(join(tmpdir(), 'aos-broker-keydir-'));
    world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  }
  const file = keyFile(spec.content, spec.mode);
  world.cleanups.push(file.remove);
  return file.file;
}

Given('a key file that is {}', function (kind: string) {
  scenario(this).key = makeKey(this, kind);
});

async function startWith(world: BrokerWorld, port: number, waiting = '') {
  const s = scenario(world);
  const pair = stdioPair();
  s.pair = pair;
  pair.stdin.write(waiting);
  try {
    s.started = await start(
      testConfig('https://upstream.invalid', s.key),
      stdioTransport(pair.stdin, pair.stdout),
      port,
    );
    world.cleanups.push(() => s.started?.close());
  } catch (error) {
    s.failure = error as Error & { code?: string };
  }
}

When('I start a broker with that key file', async function () {
  await startWith(this, 0);
});

/** The bytes of an MCP request, as a gateway would write them on the stdin of the broker. */
const WAITING = '{"jsonrpc":"2.0","id":1,"method":"ping"}\n';

When(
  'I start a broker with that key file on a port already taken, an MCP request waiting on its stdin',
  async function () {
    const taken = createServer();
    await new Promise<void>((listening) => taken.listen(0, '127.0.0.1', listening));
    this.cleanups.push(() => new Promise<void>((closed) => taken.close(() => closed())));
    await startWith(this, (taken.address() as { port: number }).port, WAITING);
  },
);

Then(
  'the request that waited on the stdin of the broker is still there, unread, and nothing was written on its stdout',
  function () {
    const pair = scenario(this).pair as ReturnType<typeof stdioPair>;
    // A server that had opened would have taken the request from the stream, and answered it.
    assert.deepEqual([pair.stdin.read()?.toString('utf8'), pair.stdout.read()], [WAITING, null]);
  },
);

When(
  'I start a broker with that key file on a free port and a transport that cannot start because {string}',
  async function (reason: string) {
    const s = scenario(this);
    s.port = await freePort();
    const pair = stdioPair();
    const transport = stdioTransport(pair.stdin, pair.stdout);
    transport.start = async () => {
      throw new Error(reason);
    };
    try {
      s.started = await start(testConfig('https://upstream.invalid', s.key), transport, s.port);
      this.cleanups.push(() => s.started?.close());
    } catch (error) {
      s.failure = error as Error;
    }
  },
);

/** Whether a connection to the port is accepted now. */
const accepts = (port: number) =>
  new Promise<boolean>((done) => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => socket.end(() => done(true)));
    socket.once('error', () => done(false));
  });

Then('the port given to that broker refuses connections', async function () {
  assert.equal(await accepts(scenario(this).port), false);
});

When(
  'I start a broker with that key file on a free port, and connect the gateway while it starts',
  async function () {
    const s = scenario(this);
    s.port = await freePort();
    const pair = stdioPair();
    const starting = start(
      testConfig('https://upstream.invalid', s.key),
      stdioTransport(pair.stdin, pair.stdout),
      s.port,
    );
    this.cleanups.push(async () => (await starting).close());
    // The gateway is connected once the MCP server answered `initialize`: what the port does then is what is asked.
    await gatewayClient(pair.client);
    s.acceptedAtAnswer = await accepts(s.port);
  },
);

Then(
  'at the answer of the MCP server to the gateway the port of the broker accepted a connection',
  function () {
    assert.equal(scenario(this).acceptedAtAnswer, true);
  },
);

Then('the start is refused with {string}', function (message: string) {
  const s = scenario(this);
  assert.equal(s.failure?.message, message.replace('KEY', s.key));
});

Then('the start is refused with code {string}', function (code: string) {
  assert.equal(scenario(this).failure?.code, code);
});

Then('the broker started', function () {
  const s = scenario(this);
  assert.deepEqual([s.failure, s.started?.relay.port !== undefined], [undefined, true]);
});

/** A configuration file: the committed broker.json over a free port and a key file of the given kind. */
async function configWith(world: BrokerWorld, kind: string) {
  const s = scenario(world);
  const dir = mkdtempSync(join(tmpdir(), 'aos-broker-config-'));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  s.key = makeKey(world, kind);
  s.port = await freePort();
  const raw = JSON.parse(JSON.stringify(loadBrokerConfig(BROKER_JSON, '/fixture/home'))) as Record<
    string,
    unknown
  >;
  s.config = join(dir, 'broker.json');
  writeFileSync(s.config, JSON.stringify({ ...raw, keyFile: s.key, port: s.port }));
}

Given('a broker configuration file with a valid key file and a free port', async function () {
  await configWith(this, 'a valid one');
});

Given('a broker configuration file with a key file readable by all', async function () {
  await configWith(this, 'readable by all');
});

When('I serve the broker with that configuration over a pair of streams', async function () {
  const s = scenario(this);
  const pair = stdioPair();
  const stderr = new PassThrough();
  stderr.on('data', (chunk: Buffer) => (s.stderr += chunk.toString('utf8')));
  s.stdin = pair.stdin;
  s.served = serve({ BROKER_CONFIG: s.config }, pair.stdin, pair.stdout, stderr);
  this.cleanups.push(async () => {
    // Its client too: one whose broker never answered would wait a minute for `initialize`, and the process with it.
    await pair.client.close();
    await s.served;
  });
  // A broker that started answers its gateway; one that did not has already given its code.
  const outcome = await Promise.race([s.served, gatewayClient(pair.client)]);
  if (typeof outcome !== 'number') Object.assign(s, outcome);
});

When(
  'I serve the broker with that configuration over a stdin that had ended, its end already read',
  async function () {
    const s = scenario(this);
    const pair = stdioPair();
    // The 'end' of this stdin was emitted before serve: a serve that waited for it would wait for ever.
    pair.stdin.end();
    pair.stdin.resume();
    await once(pair.stdin, 'end');
    s.served = serve({ BROKER_CONFIG: s.config }, pair.stdin, pair.stdout, new PassThrough());
    this.cleanups.push(async () => {
      await s.served;
    });
  },
);

When('I serve the broker with that configuration over a stdin that ends at once', function () {
  const s = scenario(this);
  const pair = stdioPair();
  // The stdin ends before the broker reads it: its 'end' comes while the broker starts.
  pair.stdin.end();
  s.served = serve({ BROKER_CONFIG: s.config }, pair.stdin, pair.stdout, new PassThrough());
  this.cleanups.push(async () => {
    await s.served;
  });
});

When('I serve the broker with that configuration over an empty file as its stdin', function () {
  const s = scenario(this);
  const file = createReadStream('/dev/null', { autoClose: false });
  s.served = serve({ BROKER_CONFIG: s.config }, file, new PassThrough(), new PassThrough());
  this.cleanups.push(async () => {
    file.destroy();
    await s.served;
  });
});

function serveOver(world: BrokerWorld, stdin: Readable): void {
  const s = scenario(world);
  const stderr = new PassThrough();
  stderr.on('data', (chunk: Buffer) => (s.stderr += chunk.toString('utf8')));
  s.served = serve({ BROKER_CONFIG: s.config }, stdin, new PassThrough(), stderr);
  world.cleanups.push(async () => {
    stdin.destroy();
    await s.served;
  });
}
When(
  'I serve the broker with that configuration over a stdin that fails with {string}',
  function (message: string) {
    const stdin = new Readable({ read: () => void stdin.destroy(new Error(message)) });
    serveOver(this, stdin);
  },
);
When(
  'I serve the broker with that configuration over a stdin that gives the line {string}',
  function (line: string) {
    const stdin = new PassThrough();
    stdin.write(`${line}\n`);
    serveOver(this, stdin);
  },
);

/** The worker spends the granted token once, on the broker of the scenario's configuration (the upstream is unreachable). */
async function spend(world: BrokerWorld) {
  const s = scenario(world);
  const client = s.client;
  assert.ok(client !== undefined, 'no gateway connected');
  const granted = await client.callTool({
    name: 'token_grant',
    arguments: { token: TOKEN, task: 'task-s', parent: 'call-s' },
  });
  assert.equal(granted.isError, undefined);
  // The policy refuses this body before any upstream: one record, no network.
  const answer = await send(s.port, 'POST', '/v1/messages', { 'x-api-key': TOKEN }, '{"mcp_servers":[]}');
  assert.equal(answer.status, 403);
}

When('the gateway grants a token over those streams and the worker spends it', async function () {
  await spend(this);
});

const recordOfSpending = async (world: BrokerWorld) => {
  await new Promise((settled) => setTimeout(settled, 50));
  const [record] = scenario(world).usage as Record<string, unknown>[];
  assert.deepEqual(
    [scenario(world).usage.length, record?.['task'], record?.['parent'], record?.['error_type']],
    [1, 'task-s', 'call-s', 'refused_by_policy'],
  );
};

Then('the gateway got the usage record of that spending over those streams', async function () {
  await recordOfSpending(this);
});

When("the gateway ends the broker's stdin", function () {
  scenario(this).stdin?.end();
});

const refuses = (port: number) =>
  send(port, 'POST', '/v1/messages', {}).then(
    () => false,
    (error: NodeJS.ErrnoException) => error.code === 'ECONNREFUSED',
  );

Then('serve of the broker gives {int} and its port refuses connections', async function (code: number) {
  const s = scenario(this);
  assert.equal(await s.served, code);
  assert.equal(await refuses(s.port), true);
});

Then('serve of the broker gives {int} and wrote {string}', async function (code: number, line: string) {
  const s = scenario(this);
  assert.deepEqual([await s.served, s.stderr], [code, `${line.replace('KEY', s.key)}\n`]);
});

Then('the configuration file of the environment {string} is {string}', function (pair: string, file: string) {
  const [name, value] = pair.split('=') as [string, string];
  assert.equal(configFile({ [name]: value }), file);
});

Then('the configuration file of an empty environment is the committed broker.json', function () {
  assert.equal(configFile({}), BROKER_JSON);
});

When('the gateway launches the broker process with that configuration', async function () {
  const s = scenario(this);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'modules/broker/src/serve.ts'],
    cwd: ROOT,
    env: { BROKER_CONFIG: s.config, TSX_TSCONFIG_PATH: join(ROOT, 'features/tsconfig.json') },
    stderr: 'pipe',
  });
  transport.stderr?.on('data', (chunk: Buffer) => (s.stderr += chunk.toString('utf8')));
  const { client, usage } = await gatewayClient(transport);
  Object.assign(s, { client, usage });
  this.cleanups.push(() => client.close());
});

When('the gateway grants a token to the process and the worker spends it', async function () {
  await spend(this);
});

Then('the gateway got the usage record of that spending from the process', async function () {
  await recordOfSpending(this);
  assert.equal(scenario(this).stderr, '');
});

When('the gateway closes the broker process', async function () {
  await scenario(this).client?.close();
});

Then('the port of the broker process refuses connections', async function () {
  const s = scenario(this);
  let refused = await refuses(s.port);
  for (let tries = 0; tries < 50 && !refused; tries++) {
    await new Promise((settled) => setTimeout(settled, 100));
    refused = await refuses(s.port);
  }
  assert.equal(refused, true);
});

Given('the committed broker.json', function () {
  // The file as committed, `${home}` unresolved: the schema alone, not the loader.
  const raw = JSON.parse(readFileSync(BROKER_JSON, 'utf8')) as Record<string, unknown>;
  BrokerConfigSchema.parse(raw);
  scenario(this).raw = raw;
});

Then(
  'it relays to {string} on port {int} the routes {string}',
  function (upstream: string, port: number, route: string) {
    const raw = scenario(this).raw;
    assert.deepEqual([raw['upstream'], raw['port'], raw['routes']], [upstream, port, [route]]);
  },
);

Then('its key file is under the home of the account', function () {
  const config = loadBrokerConfig(BROKER_JSON, accountHome());
  assert.ok(config.keyFile.startsWith(`${realpathSync.native(userInfo().homedir)}/`), config.keyFile);
  assert.ok(!config.keyFile.includes('${home}'));
});

Then(
  'the home of an account written in another case than the disk is given in the case of the disk',
  function () {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'aos-broker-account-')));
    const home = join(root, 'HomeDir');
    mkdirSync(home, { mode: 0o700 });
    // Where the file system folds case, the account database may write the home in another case than the disk does;
    // where it keeps case, that name is another directory, and the home is written as the disk holds it.
    const written = existsSync(join(root, 'homedir')) ? join(root, 'homedir') : home;
    const user = os.userInfo();
    const info = mock.method(os, 'userInfo', () => ({ ...user, homedir: written }));
    syncBuiltinESMExports();
    try {
      assert.equal(accountHome(), home);
    } finally {
      info.mock.restore();
      syncBuiltinESMExports();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

// `${home}` of the broker that serves: HOME diverted to a folder holding a valid key file at the configured place; a
// broker that followed HOME would start, the broker of the account refuses, naming the place under the account's home.

Given(
  'HOME is diverted to a folder holding a valid key file at the place a broker configuration names under the home variable',
  async function () {
    const s = scenario(this);
    const diverted = realpathSync(mkdtempSync(join(tmpdir(), 'aos-broker-home-')));
    this.cleanups.push(() => rmSync(diverted, { recursive: true, force: true }));
    const relative = `.aos-broker-diverted-${process.pid}-${Date.now()}/key`;
    mkdirSync(join(diverted, relative, '..'), { recursive: true, mode: 0o700 });
    writeFileSync(join(diverted, relative), 'fake-broker-key\n', { mode: 0o600 });
    const home = process.env['HOME'];
    this.cleanups.push(() => {
      if (home === undefined) delete process.env['HOME'];
      else process.env['HOME'] = home;
    });
    process.env['HOME'] = diverted;
    await configWith(this, 'a valid one');
    const written = JSON.parse(readFileSync(s.config, 'utf8')) as Record<string, unknown>;
    writeFileSync(s.config, JSON.stringify({ ...written, keyFile: `\${home}/${relative}` }));
    s.divertedKey = relative;
  },
);

Then('the broker refused to start, naming the key file under the home of the account', async function () {
  const s = scenario(this);
  assert.equal(await s.served, 1);
  const expected = join(realpathSync.native(userInfo().homedir), s.divertedKey);
  assert.ok(s.stderr.includes(expected), s.stderr);
  assert.ok(!s.stderr.includes(process.env['HOME']!), s.stderr);
});

Then(
  'a copy where {word} is {} is accepted with the betas {}',
  function (field: string, value: string, betas: string) {
    const copy = { ...scenario(this).raw, [field]: JSON.parse(value) as unknown };
    assert.deepEqual(parseBrokerConfig(copy, '/fixture/home').betas, JSON.parse(betas));
  },
);

Then('the committed broker.json names no scheme, and its scheme is then {string}', function (scheme: string) {
  const raw = scenario(this).raw;
  assert.equal('scheme' in raw, false);
  assert.equal(parseBrokerConfig(raw, '/fixture/home').scheme, scheme);
});

Then('a copy where scheme is {string} is accepted with that scheme', function (scheme: string) {
  assert.equal(parseBrokerConfig({ ...scenario(this).raw, scheme }, '/fixture/home').scheme, scheme);
});

Then('a copy where {word} is {} is rejected', function (field: string, value: string) {
  const copy = { ...scenario(this).raw, [field]: JSON.parse(value) as unknown };
  assert.throws(() => parseBrokerConfig(copy, '/fixture/home'));
});

Then('a copy where the bound {word} is {} is rejected', function (field: string, value: string) {
  const raw = scenario(this).raw;
  const copy = { ...raw, bounds: { ...(raw['bounds'] as object), [field]: JSON.parse(value) as unknown } };
  assert.throws(() => parseBrokerConfig(copy, '/fixture/home'));
});

Then('a copy where the bound {word} is {} is accepted with it', function (field: string, value: string) {
  const raw = scenario(this).raw;
  const copy = { ...raw, bounds: { ...(raw['bounds'] as object), [field]: JSON.parse(value) as unknown } };
  assert.deepEqual(
    (parseBrokerConfig(copy, '/fixture/home').bounds as Record<string, unknown>)[field],
    JSON.parse(value),
  );
});

Then('a copy without its bound is rejected', function () {
  const { bounds: _bounds, ...copy } = scenario(this).raw;
  assert.throws(() => parseBrokerConfig(copy, '/fixture/home'));
});

Then(
  'its bound admits the models {string}, a ceiling of {int}, {int} requests per token',
  function (models: string, ceiling: number, requests: number) {
    const bounds = parseBrokerConfig(scenario(this).raw, '/fixture/home').bounds;
    assert.deepEqual(
      [bounds.models, bounds.maxTokens, bounds.requestsPerToken],
      [models.split(','), ceiling, requests],
    );
  },
);

Then('its bound asks no max_tokens on the routes {string}', function (route: string) {
  assert.deepEqual(parseBrokerConfig(scenario(this).raw, '/fixture/home').bounds.routesWithoutMaxTokens, [
    route,
  ]);
});
