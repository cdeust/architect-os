// The take of what a terminal holds (journal §333): one read, the stream it is taken behind, and the mode around it.
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { ReadStream } from 'node:tty';
import { dropHeld, heldTake, takeHeld } from '../../src/held-terminal.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';

/** A failure of node:fs as `readSync` throws it. */
const failure = (code: string) => Object.assign(new Error(code), { code });

/** What a call gave, or the code (or message) of what it threw. */
function outcome(call: () => unknown): unknown {
  try {
    return call();
  } catch (error) {
    return (error as NodeJS.ErrnoException).code ?? (error as Error).message;
  }
}

const READS: Record<string, () => number> = {
  'reads 5 bytes': () => 5,
  'fails with EAGAIN': () => {
    throw failure('EAGAIN');
  },
  'fails with EIO': () => {
    throw failure('EIO');
  },
};

When('what the terminal holds is taken through a read that {}', function (this: SandboxWorld, read: string) {
  this.state['taken'] = String(outcome(() => takeHeld(3, READS[read]!)));
});

Then('the take gives {string}', function (this: SandboxWorld, taken: string) {
  assert.equal(stored<string>(this, 'taken'), taken);
});

/** A terminal stream of the process as Node builds it, its handle as given, never read. */
const terminalStream = (handle?: { fd: number }) =>
  Object.assign(Object.create(ReadStream.prototype) as ReadStream, handle ? { _handle: handle } : {});

const STREAMS: Record<string, () => PassThrough | ReadStream> = {
  'a stream that is no terminal': () => new PassThrough(),
  'a stream that says what it holds': () => Object.assign(new PassThrough(), { takeHeld: () => 7 }),
  'a terminal stream read through descriptor 0': () => terminalStream({ fd: 0 }),
  'a terminal stream without a handle': () => terminalStream(),
  'a terminal stream whose descriptor is -1': () => terminalStream({ fd: -1 }),
  'a terminal stream read through descriptor 9999': () => terminalStream({ fd: 9999 }),
};

When(
  'the gate asks how to take what the terminal behind {} holds',
  function (this: SandboxWorld, stream: string) {
    const take = outcome(() => heldTake(STREAMS[stream]!())) as (() => number) | string;
    const answers: Record<string, () => string> = {
      // The descriptor 0 of these scenarios is no terminal that does not wait: its take is not called.
      'a terminal stream read through descriptor 0': () =>
        typeof take === 'function' ? 'a take through its descriptor' : String(take),
      'a stream that says what it holds': () =>
        typeof take === 'function' && take() === 7 ? 'its own take' : String(take),
      'a terminal stream read through descriptor 9999': () =>
        String(typeof take === 'function' ? outcome(take) : take),
    };
    this.state['answer'] = answers[stream]?.() ?? String(take);
  },
);

Then('the take behind the stream is {string}', function (this: SandboxWorld, answer: string) {
  assert.equal(stored<string>(this, 'answer'), answer);
});

interface Moded {
  isRaw: boolean;
  readonly modes: boolean[];
  held: number;
  takes: number;
}

Given(
  'a terminal in its {word} mode that holds {int} bytes',
  function (this: SandboxWorld, mode: string, held: number) {
    this.state['moded'] = { isRaw: mode === 'raw', modes: [], held, takes: 0 } satisfies Moded;
  },
);

When('the gate drops what it holds', function (this: SandboxWorld) {
  const terminal = stored<Moded>(this, 'moded');
  const moded = {
    get isRaw() {
      return terminal.isRaw;
    },
    setRawMode(raw: boolean) {
      terminal.isRaw = raw;
      terminal.modes.push(raw);
    },
  };
  dropHeld(moded, () => {
    terminal.takes += 1;
    const taken = terminal.held;
    terminal.held = 0;
    return taken;
  });
});

Then(
  'the terminal was set raw, then back to its {word} mode, after {int} takes',
  function (this: SandboxWorld, mode: string, takes: number) {
    const terminal = stored<Moded>(this, 'moded');
    assert.deepEqual(terminal.modes, [true, mode === 'raw']);
    assert.equal(terminal.takes, takes);
  },
);
