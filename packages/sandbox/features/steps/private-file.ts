import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { mock } from 'node:test';
import { readIntentFile } from '../../src/intent-source.js';
import { ownedPrivately, readBoundedFile } from '../../src/private-text.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';

interface Watched {
  path: string;
  opens: unknown[][];
  closed: unknown[];
  descriptors: number[];
  bytes: number;
  value?: Buffer;
  error?: unknown;
}

Given('a file of {int} bytes for the bounded reader', function (this: SandboxWorld, size: number) {
  const root = fs.mkdtempSync(join(tmpdir(), 'aos-bounded-'));
  this.cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'file');
  fs.writeFileSync(path, Buffer.alloc(size, 0x61), { mode: 0o600 });
  this.state['bounded file'] = path;
});

Then(
  'reading the directory {string} beside it as an intent is refused with {string}',
  function (this: SandboxWorld, name: string, refusal: string) {
    // The reader of an intent follows no link, and the temporary directory of macOS is reached by one.
    const root = fs.realpathSync(dirname(stored<string>(this, 'bounded file')));
    fs.mkdirSync(join(root, name));
    assert.throws(() => readIntentFile(join(root, name)), { message: refusal });
  },
);

/** What a change does to the reading: the stat the reader sees, the path it opens, the rule of its caller. */
function changed(world: SandboxWorld, change: string, path: string) {
  const announced = (stat: fs.Stats, size: number) =>
    Object.assign(Object.create(Object.getPrototypeOf(stat) as object) as fs.Stats, stat, { size });
  switch (change) {
    case 'nothing':
      return { path, stat: (stat: fs.Stats) => stat, accepts: () => true };
    case 'the file grows to one mebibyte':
    case 'the file grows by one byte': {
      // Opened before the reader is watched, so that only the reader's own descriptor is seen.
      const appender = fs.openSync(path, 'a');
      world.cleanups.push(() => fs.closeSync(appender));
      return {
        path,
        stat: (stat: fs.Stats) => {
          fs.writeSync(appender, Buffer.alloc(change.endsWith('one byte') ? 1 : 1024 * 1024 - stat.size));
          return stat;
        },
        accepts: () => true,
      };
    }
    case 'the size is announced one byte short':
      return { path, stat: (stat: fs.Stats) => announced(stat, stat.size - 1), accepts: () => true };
    case 'the size is announced one byte long':
      return { path, stat: (stat: fs.Stats) => announced(stat, stat.size + 1), accepts: () => true };
    case 'the rule of the caller refuses the file':
      return { path, stat: (stat: fs.Stats) => stat, accepts: () => false };
    case 'the path names a directory':
      return { path: join(path, '..'), stat: (stat: fs.Stats) => stat, accepts: () => true };
    default:
      return assert.fail(change);
  }
}

function watch(world: SandboxWorld, bound: number, change: string) {
  const plan = changed(world, change, stored<string>(world, 'bounded file'));
  const seen: Watched = { path: plan.path, opens: [], closed: [], descriptors: [], bytes: 0 };
  const open = fs.openSync;
  const stat = fs.fstatSync;
  const read = fs.readSync;
  const close = fs.closeSync;
  const opened = mock.method(fs, 'openSync', (...args: Parameters<typeof fs.openSync>) => {
    const fd = open(...args);
    seen.opens.push(args);
    seen.descriptors.push(fd);
    return fd;
  });
  const statted = mock.method(fs, 'fstatSync', (fd: number) => plan.stat(stat(fd)));
  const reads = mock.method(fs, 'readSync', (...args: Parameters<typeof fs.readSync>) => {
    const count = (read as (...a: Parameters<typeof fs.readSync>) => number)(...args);
    seen.bytes += count;
    return count;
  });
  const closed = mock.method(fs, 'closeSync', (fd: number) => {
    seen.closed.push(fd);
    close(fd);
  });
  syncBuiltinESMExports();
  try {
    seen.value = readBoundedFile(plan.path, bound, 'FIXTURE_REFUSED', plan.accepts);
  } catch (error) {
    seen.error = error;
  } finally {
    for (const method of [opened, statted, reads, closed]) method.mock.restore();
    syncBuiltinESMExports();
  }
  world.state['bounded read'] = seen;
}

When(
  'the bounded reader reads it with a bound of {int} bytes, watching the descriptor',
  function (this: SandboxWorld, bound: number) {
    watch(this, bound, 'nothing');
  },
);

When(
  'the bounded reader reads it with a bound of {int} bytes, watching the descriptor, after {string}',
  function (this: SandboxWorld, bound: number, change: string) {
    watch(this, bound, change);
  },
);

Then('the bounded reader returned the {int} bytes of the file', function (this: SandboxWorld, size: number) {
  const seen = stored<Watched>(this, 'bounded read');
  assert.equal(seen.error, undefined);
  assert.deepEqual(seen.value, Buffer.alloc(size, 0x61));
});

Then(
  'the bounded reader refused with {string} having read at most {int} bytes',
  function (this: SandboxWorld, refusal: string, most: number) {
    const seen = stored<Watched>(this, 'bounded read');
    assert.equal(seen.value, undefined);
    assert.equal((seen.error as Error).message, refusal);
    assert.ok(seen.bytes <= most, `${seen.bytes} bytes read`);
  },
);

Then(
  'the bounded reader opened one descriptor without following a link or waiting, and closed it',
  function (this: SandboxWorld) {
    const seen = stored<Watched>(this, 'bounded read');
    assert.deepEqual(seen.opens, [
      [seen.path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK],
    ]);
    assert.deepEqual(seen.closed, seen.descriptors);
  },
);

When(
  'the private rule of this account judges that file with {string}',
  function (this: SandboxWorld, change: string) {
    const path = stored<string>(this, 'bounded file');
    const uid = process.getuid!();
    const mode = /^mode (0[0-7]{3})$/.exec(change)?.[1];
    if (mode !== undefined) fs.chmodSync(path, Number.parseInt(mode, 8));
    else assert.equal(change, 'another owner');
    const stat = fs.lstatSync(path);
    this.state['private rule'] = ownedPrivately(mode === undefined ? uid + 1 : uid)(stat);
  },
);

Then('the private rule answers {string}', function (this: SandboxWorld, answer: string) {
  assert.equal(stored<boolean>(this, 'private rule'), answer === 'admits');
});
