// Steps of output-guard.feature: the guard of an output channel (src/output-guard.ts), alone and as a stream.
import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { guardedStream, outputGuard, type OutputGuard } from '../../src/output-guard.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';

interface Guarding {
  secrets: string[];
  maxBytes: number;
  guard: OutputGuard;
  given: Buffer[];
  beforeEnd?: string;
  told: number;
}

const own = (world: SandboxWorld) => stored<Guarding>(world, 'outputGuard');
const text = (parts: readonly Buffer[]): string => Buffer.concat(parts).toString('utf8');

function start(world: SandboxWorld, secrets: string[], maxBytes: number): void {
  world.state['outputGuard'] = {
    secrets,
    maxBytes,
    guard: outputGuard(secrets, maxBytes),
    given: [],
    told: 0,
  } satisfies Guarding;
}

/** Gives each chunk to the guard, then ends the stream. */
function feed(world: SandboxWorld, chunks: readonly Uint8Array[]): void {
  const state = own(world);
  for (const chunk of chunks) state.given.push(state.guard.push(chunk));
  state.beforeEnd = text(state.given);
  state.given.push(state.guard.end());
}

Given(
  'an output guard for the secret {string} bounded at {int} bytes',
  function (secret: string, maxBytes: number) {
    start(this, [secret], maxBytes);
  },
);

Given(
  'an output guard for the secrets {string} and {string} bounded at {int} bytes',
  function (first: string, second: string, maxBytes: number) {
    start(this, [first, second], maxBytes);
  },
);

When('the guard is given {string} and the stream ends', function (chunk: string) {
  feed(this, [Buffer.from(chunk)]);
});

When(
  'the guard is given {string}, then {string} and the stream ends',
  function (first: string, second: string) {
    feed(this, [Buffer.from(first), Buffer.from(second)]);
  },
);

When('the guard is given {string} one byte at a time and the stream ends', function (chunk: string) {
  const bytes = Buffer.from(chunk);
  feed(
    this,
    [...bytes].map((byte) => Uint8Array.of(byte)),
  );
});

When(
  'the guard is given the bytes of {string} cut after its first byte and the stream ends',
  function (chunk: string) {
    const bytes = Buffer.from(chunk);
    feed(this, [bytes.subarray(0, 1), bytes.subarray(1)]);
  },
);

Then('the guard gave {string}', function (expected: string) {
  assert.equal(text(own(this).given), expected);
});

Then('before the end, the guard had given {string}', function (expected: string) {
  assert.equal(own(this).beforeEnd, expected);
});

Then('the guard has overflowed', function () {
  assert.equal(own(this).guard.overflowed, true);
});

Then('the guard has not overflowed', function () {
  assert.equal(own(this).guard.overflowed, false);
});

Then(
  'for every offset of {string} that cuts the secret, the guard gives {string}',
  function (input: string, expected: string) {
    const { secrets, maxBytes } = own(this);
    const secret = secrets[0] as string;
    const bytes = Buffer.from(input);
    const first = bytes.indexOf(secret);
    assert.ok(first >= 0);
    // Each cut strictly inside the secret: after its first byte, up to before its last.
    for (let cut = first + 1; cut < first + Buffer.byteLength(secret); cut++) {
      const guard = outputGuard(secrets, maxBytes);
      const out = [guard.push(bytes.subarray(0, cut)), guard.push(bytes.subarray(cut)), guard.end()];
      assert.equal(text(out), expected, `cut at ${cut}`);
    }
  },
);

async function stream(world: SandboxWorld, chunks: string[]): Promise<void> {
  const state = own(world);
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      state.given.push(chunk);
      done();
    },
  });
  await pipeline(
    Readable.from(chunks.map((chunk) => Buffer.from(chunk))),
    guardedStream(state.guard, () => void state.told++),
    sink,
  );
}

When(
  'the guarded stream reads {string}, {string} and {string}',
  async function (first: string, second: string, third: string) {
    await stream(this, [first, second, third]);
  },
);

When('the guarded stream reads {string} and {string}', async function (first: string, second: string) {
  await stream(this, [first, second]);
});

Then('the guarded stream gave {string}', function (expected: string) {
  assert.equal(text(own(this).given), expected);
});

Then('the guarded stream told its caller {int} time(s)', function (count: number) {
  assert.equal(own(this).told, count);
});
