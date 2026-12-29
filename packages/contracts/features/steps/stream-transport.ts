import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { PassThrough, type Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { Given, Then, When } from '@cucumber/cucumber';
import { StreamCallerTransport, StreamTransport, type StreamReading } from '@architect-os/contracts';

/** The transport of a scenario, the streams it is over, what it gave and what it wrote. */
interface Wire {
  readonly transport: StreamTransport<object>;
  readonly input: PassThrough;
  readonly messages: unknown[];
  readonly errors: string[];
  written: string;
  closed: number;
}
const wire = (world: object): Wire => (world as { wire: Wire }).wire;

const settled = () => new Promise((resolve) => setImmediate(resolve));

async function open(
  world: object,
  Kind: typeof StreamTransport<object>,
  reading?: StreamReading,
  file?: Readable,
): Promise<void> {
  const input = new PassThrough();
  const output = new PassThrough();
  const transport = new Kind(file ?? input, output, (line) => JSON.parse(line) as object, reading);
  const opened: Wire = { transport, input, messages: [], errors: [], written: '', closed: 0 };
  transport.onmessage = (message) => void opened.messages.push(message);
  transport.onclose = () => void (opened.closed += 1);
  transport.onerror = (error) => void opened.errors.push(error.message);
  output.on('data', (chunk: Buffer) => (opened.written += chunk.toString('utf8')));
  Object.assign(world, { wire: opened });
  await transport.start();
}

Given('a transport over two streams', function () {
  return open(this, StreamTransport);
});
Given('a transport over two streams, where a text holds {int} characters', function (longest: number) {
  return open(this, StreamTransport, { longest });
});
Given('a transport over two streams that serves {string} only', function (methods: string) {
  return open(this, StreamTransport, { serves: JSON.parse(methods) as string[] });
});
Given('a transport of a caller over two streams', function () {
  return open(this, StreamCallerTransport);
});
/** Nobody took what the transport says of its end and of its errors: an MCP server that is not connected yet, or not any more. */
async function unheard(world: object, Kind: typeof StreamTransport<object>): Promise<void> {
  await open(world, Kind);
  const { transport } = wire(world);
  delete transport.onclose;
  delete transport.onerror;
}
Given('a transport of a server over two streams that nobody listens to', function () {
  return unheard(this, StreamTransport);
});
Given('a transport of a caller over two streams that nobody listens to', function () {
  return unheard(this, StreamCallerTransport);
});

Given('a transport of a caller over an empty file', function () {
  const file = createReadStream('/dev/null', { autoClose: false });
  Object.assign(this, { file });
  return open(this, StreamCallerTransport, undefined, file);
});
const fileOf = (world: object): Readable => (world as { file: Readable }).file;
When('that file is read to its end', async function () {
  await finished(fileOf(this));
  await settled();
});

async function receive(world: object, text: string, piece: number): Promise<void> {
  const bytes = Buffer.from(text);
  for (let at = 0; at < bytes.length; at += piece) wire(world).input.write(bytes.subarray(at, at + piece));
  await settled();
}

When(
  'its input receives {string}, then {string}, one byte at a time',
  function (first: string, second: string) {
    return receive(this, `${first}\n${second}\n`, 1);
  },
);
When(
  'its input receives {string}, {string} and the beginning {string} in one piece',
  function (first: string, second: string, third: string) {
    return receive(this, `${first}\n${second}\n${third}`, 1000);
  },
);
When('its input receives {string} and the end of its line', function (rest: string) {
  return receive(this, `${rest}\n`, 1000);
});
When(
  'its input receives the line {string}, where "~" stands for {int} characters, in pieces of {int}',
  function (line: string, characters: number, piece: number) {
    return receive(
      this,
      `${line.replaceAll('~', 'x'.repeat(characters)).replace('<100 blanks>', ' '.repeat(100))}\n`,
      piece,
    );
  },
);
/** The other side writes the beginning of a line, then pieces without an end; what the transport keeps of it. */
When(
  'its input receives {string}, then {int} pieces {string}',
  async function (beginning: string, count: number, piece: string) {
    await receive(this, beginning + piece.repeat(count), piece.length);
  },
);
Then('it keeps {int} characters of the line under way', function (count: number) {
  assert.equal((wire(this).transport as unknown as { line: string }).line.length, count);
});
When('it asks the calls {string}', async function (ids: string) {
  for (const id of JSON.parse(ids) as number[])
    await wire(this).transport.send({ jsonrpc: '2.0', id, method: 'tools/call' });
});
When('it cancels the call {int}', async function (requestId: number) {
  await wire(this).transport.send({
    jsonrpc: '2.0',
    method: 'notifications/cancelled',
    params: { requestId },
  });
});
When('it sends another notification', async function () {
  await wire(this).transport.send({ jsonrpc: '2.0', method: 'notifications/progress', params: {} });
});
When('its input receives the line {string}', function (line: string) {
  return receive(this, `${line}\n`, 1000);
});
When(
  'its input receives the line {string} with the line {string} in the same piece',
  function (first: string, second: string) {
    return receive(this, `${first}\n${second}\n`, 1000);
  },
);
When('its input ends', async function () {
  wire(this).input.end();
  await settled();
  await settled();
});
When('its input is destroyed', async function () {
  wire(this).input.destroy();
  await settled();
});
When('its input fails with {string}', async function (message: string) {
  wire(this).input.destroy(new Error(message));
  await settled();
});
When('it closes', async function () {
  await wire(this).transport.close();
  await settled();
});
When('it sends the message {string}', async function (message: string) {
  await wire(this).transport.send(JSON.parse(message) as object);
});

/** What JavaScript says of a text longer than it holds. */
const endless = {
  toJSON: () => {
    throw new RangeError('Invalid string length');
  },
};
When('it sends an answer to the call {int} that no text can hold', async function (id: number) {
  await wire(this).transport.send({ jsonrpc: '2.0', id, result: endless });
});
Then('sending a request that no text can hold is refused with {string}', async function (message: string) {
  await assert.rejects(wire(this).transport.send({ jsonrpc: '2.0', id: 1, params: endless }), { message });
});
Then(
  'sending a notification that no text can hold is refused with {string}',
  async function (message: string) {
    await assert.rejects(wire(this).transport.send({ jsonrpc: '2.0', result: endless }), { message });
  },
);

Then('it gave the messages {string}', function (messages: string) {
  assert.deepEqual(wire(this).messages, JSON.parse(messages));
});

const failureTo = (id: number, message: string) => ({
  jsonrpc: '2.0',
  id,
  error: { code: -32603, message },
});
Then(
  'it gave a failure {string} to the call {int}, then the message {string}',
  function (message: string, id: number, next: string) {
    assert.deepEqual(wire(this).messages, [failureTo(id, message), JSON.parse(next)]);
  },
);
Then('it gave a failure {string} to the call {int}', function (message: string, id: number) {
  assert.deepEqual(wire(this).messages, [failureTo(id, message)]);
});
Then(
  'it gave the message {string}, where "~" stands for {int} characters',
  function (line: string, characters: number) {
    assert.deepEqual(wire(this).messages, [JSON.parse(line.replaceAll('~', 'x'.repeat(characters)))]);
  },
);
Then('it gave no message, and the transport is closed once', function () {
  assert.deepEqual(wire(this).messages, []);
  assert.equal(wire(this).closed, 1);
});
Then('the transport is open', function () {
  assert.equal(wire(this).closed, 0);
});
Then('its input has failed with {string}, which the transport said once', function (message: string) {
  assert.deepEqual([wire(this).input.errored?.message, wire(this).errors], [message, [message]]);
});
Then('its input is destroyed without a failure, and the transport said nothing', function () {
  const { input, errors } = wire(this);
  assert.deepEqual([input.destroyed, input.errored, errors], [true, null, []]);
});
Then('its input is let go', function () {
  assert.equal(wire(this).input.destroyed, true);
});
Then('the transport is closed once, and its file is not', function () {
  const file = fileOf(this);
  const left = !file.destroyed;
  file.destroy();
  assert.deepEqual([wire(this).closed, left], [1, true]);
});
Then('the transport is closed once', function () {
  assert.equal(wire(this).closed, 1);
  assert.equal(wire(this).input.destroyed, true);
});

const lines = (world: object): string[] => wire(world).written.split('\n');
Then(
  'it wrote the line {string}, its identifier first, then the line {string}',
  function (first: string, second: string) {
    assert.deepEqual(lines(this).slice(0, 2), [first, second]);
  },
);
Then('it wrote the line {string}', function (line: string) {
  assert.equal(lines(this)[0], line);
});
Then('it wrote a failure {string} to the call {int}', function (message: string, id: number) {
  assert.deepEqual(JSON.parse(lines(this)[2]!), failureTo(id, message));
  assert.deepEqual(lines(this).slice(3), ['']);
});
Then('it wrote nothing', function () {
  assert.equal(wire(this).written, '');
});
