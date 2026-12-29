import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { DataOpName } from '@architect-os/contracts';
import type { Sandbox } from '@architect-os/sandbox';
import type { ServiceResponse } from '../../src/domain/ports.js';
import { McpDataClient, toResponse } from '../../src/infrastructure/mcp-routing.js';
import { ModuleHost } from '../../src/infrastructure/module-host.js';
import { connectOverStreams } from '../../src/infrastructure/stream-transport.js';
import { Given, Then, When, required } from './helpers.js';

const MEBIBYTE = 1024 * 1024;

/** The streams of a child whose tool `large` answers that many characters, and any other tool its name. */
async function childAnswering(characters: number): Promise<Pick<Sandbox, 'stdin' | 'stdout'>> {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const server = new Server({ name: 'child', version: '0.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(CallToolRequestSchema, async ({ params: { name } }) => ({
    content: [{ type: 'text', text: name === 'large' ? 'x'.repeat(characters) : name }],
  }));
  await server.connect(new StdioServerTransport(stdin, stdout));
  return { stdin, stdout };
}

type Ask = (tool: string) => Promise<ServiceResponse>;

/** How the gateway asks each kind of child, through its adapter. */
const ASKING: Record<string, (streams: Pick<Sandbox, 'stdin' | 'stdout'>) => Promise<Ask>> = {
  module: async (streams) => {
    const sandbox: Sandbox = {
      ...streams,
      stderr: new PassThrough(),
      exited: new Promise(() => undefined),
      stop: () => assert.fail('the module is not stopped'),
    };
    const host = new ModuleHost(
      { mcpServers: { judge: { command: 'node', args: ['modules/judge/serve.js'] } } },
      { start: async () => sandbox },
      { profile: 'module', cwd: '.' },
    );
    const { signal } = new AbortController();
    return (tool) => host.call({ module: 'judge', tool, args: {}, call: tool, timeoutMs: 60_000, signal });
  },
  data: async ({ stdin, stdout }) => {
    const data = new McpDataClient(await connectOverStreams(stdout, stdin));
    return (tool) => data.execute(tool as DataOpName, {});
  },
};

const ask = (state: Record<string, unknown>): Ask => required(state['ask'] as Ask | undefined, 'a child');

Given(
  'a child {string} of the gateway whose tool "large" answers {int} MiB',
  async function (kind: string, mebibytes: number) {
    const asking = required(ASKING[kind], `the child ${kind}`);
    this.state['ask'] = await asking(await childAnswering(mebibytes * MEBIBYTE));
  },
);

Given(
  'a module of the gateway that writes {string} and {int} MiB once it is started',
  async function (beginning: string, mebibytes: number) {
    const child = await childAnswering(0);
    const link = await connectOverStreams(child.stdout, child.stdin);
    (child.stdout as PassThrough).write(beginning + 'x'.repeat(mebibytes * MEBIBYTE));
    await new Promise((resolve) => setImmediate(resolve));
    Object.assign(this.state, { link, stdout: child.stdout });
    this.state['ask'] = (tool: string) =>
      link.callTool({ name: tool }).then((answer) => toResponse(answer as Record<string, unknown>));
  },
);

Then('the gateway keeps nothing of it', function () {
  assert.equal((this.state['link'] as { transport: { line: string } }).transport.line, '');
  assert.equal((this.state['stdout'] as PassThrough).readableLength, 0);
});

When('the module ends its line with {string}', function (end: string) {
  (this.state['stdout'] as PassThrough).write(`${end}\n`);
});

When('the gateway calls the tool "large" of the child, and the tool "small" beside it', async function () {
  const call = ask(this.state);
  this.state['answers'] = await Promise.all([call('large'), call('small')]);
});

Then(
  'the tool "large" answered {int} MiB, and the tool "small" answered "small"',
  function (mebibytes: number) {
    const [large, small] = this.state['answers'] as ServiceResponse[];
    assert.equal(large!.text.length, mebibytes * MEBIBYTE);
    assert.equal(small!.text, 'small');
  },
);

Then('the gateway calls the tool "small" of the child again, and it answers "small"', async function () {
  assert.equal((await ask(this.state)('small')).text, 'small');
});
