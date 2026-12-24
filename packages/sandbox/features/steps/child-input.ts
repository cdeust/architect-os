import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import crypto from 'node:crypto';
import fs, {
  fstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from 'node:test';
import { withInput } from '../../src/child-input.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';

// The scenarios of child-input.feature. The temporary directory of each is its own: what a launch leaves is seen there.

/** What the program finds on its standard input: the file (type, names, mode), then its bytes in hexadecimal. */
const READER = [
  'import json, os, stat, sys',
  'seen = os.fstat(0)',
  'print(json.dumps({"regular": stat.S_ISREG(seen.st_mode), "names": seen.st_nlink,',
  '  "mode": oct(stat.S_IMODE(seen.st_mode)), "bytes": sys.stdin.buffer.read().hex()}))',
].join('\n');

interface Seen {
  regular: boolean;
  names: number;
  mode: string;
  bytes: string;
}

interface Launch {
  input: string | Buffer | undefined;
  given: (number | 'ignore')[];
  /** The names the file of the input still had when each of its writes began. */
  namesAtWrite: number[];
  descriptors: { before: number; after: number };
  ran?: SpawnSyncReturns<string>;
  error?: unknown;
}

type Write = (fd: number, bytes: Buffer, from: number, length: number, at: number) => number;

const launchOf = (world: SandboxWorld) => stored<Launch>(world, 'launch given an input');

const seenBy = (world: SandboxWorld): Seen => {
  const { ran, error } = launchOf(world);
  assert.ifError(error);
  assert.ok(ran);
  assert.equal(ran.status, 0, ran.stderr);
  return JSON.parse(ran.stdout) as Seen;
};

/** How many descriptors this process holds open (`/dev/fd` lists them on Linux and macOS). */
const openDescriptors = (): number => readdirSync('/dev/fd').length;

function inputNamed(name: string): string | Buffer | undefined {
  if (name === 'no input') return undefined;
  if (name === 'an empty text') return '';
  if (name === 'a text with accents') return 'été, « reçu »';
  if (name === 'bytes that are not UTF-8') return Buffer.from([0xff, 0x00, 0xfe, 0x0a]);
  const size = /^a text of (\d+) bytes?$/.exec(name);
  assert.ok(size, `no input named "${name}"`);
  // The place of each byte shows in the text: one that is missing, or read twice, changes what follows it.
  return Array.from({ length: Math.ceil(Number(size[1]) / 8) }, (_, at) => String(at).padStart(8, '0'))
    .join('')
    .slice(0, Number(size[1]));
}

/** The temporary directory of this process, the scenario's own until it ends. */
export function ownTemporaryDirectory(world: SandboxWorld): string {
  const known = world.state['temporary directory of the input'];
  if (known !== undefined) return known as string;
  const before = process.env['TMPDIR'];
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'aos-child-input-')));
  process.env['TMPDIR'] = directory;
  world.state['temporary directory of the input'] = directory;
  world.cleanups.push(() => {
    if (before === undefined) delete process.env['TMPDIR'];
    else process.env['TMPDIR'] = before;
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

/** Runs `start` through withInput under a mask that hides no mode, each write of the file watched, then as `write` does. */
function launch(
  world: SandboxWorld,
  name: string,
  start: (stdin: number | 'ignore') => SpawnSyncReturns<string>,
): void {
  ownTemporaryDirectory(world);
  const real = fs.writeSync as Write;
  const write = (world.state['write of the input'] as ((real: Write) => Write) | undefined)?.(real) ?? real;
  const before = openDescriptors();
  const run: Launch = {
    input: inputNamed(name),
    given: [],
    namesAtWrite: [],
    descriptors: { before, after: before },
  };
  world.state['launch given an input'] = run;
  const watched = mock.method(fs, 'writeSync', ((fd, bytes, from, length, at) => {
    run.namesAtWrite.push(fstatSync(fd).nlink);
    return write(fd, bytes, from, length, at);
  }) as Write as typeof fs.writeSync);
  syncBuiltinESMExports();
  const mask = process.umask(0);
  try {
    run.ran = withInput(run.input, (stdin) => {
      run.given.push(stdin);
      return start(stdin);
    });
  } catch (error) {
    run.error = error;
  } finally {
    process.umask(mask);
    watched.mock.restore();
    syncBuiltinESMExports();
  }
  run.descriptors.after = openDescriptors();
}

Given('the temporary directory of the input does not exist', function (this: SandboxWorld) {
  rmSync(ownTemporaryDirectory(this), { recursive: true });
});

Given(
  'the file of the input takes at most {int} bytes at a time',
  function (this: SandboxWorld, most: number) {
    this.state['write of the input'] =
      (real: Write): Write =>
      (fd, bytes, from, length, at) =>
        real(fd, bytes, from, Math.min(length, most), at);
  },
);

Given('the file of the input takes no byte, for the volume is full', function (this: SandboxWorld) {
  this.state['write of the input'] = (): Write => () => {
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  };
});

Given('a link to another file waits under the name of the input', function (this: SandboxWorld) {
  const directory = ownTemporaryDirectory(this);
  const name = '00000000-0000-4000-8000-000000000000';
  const drawn = mock.method(crypto, 'randomUUID', () => name);
  syncBuiltinESMExports();
  this.cleanups.push(() => {
    drawn.mock.restore();
    syncBuiltinESMExports();
  });
  writeFileSync(join(directory, 'other'), 'as it was');
  symlinkSync(join(directory, 'other'), join(directory, `aos-input-${name}`));
});

When(/^a program is given (.+) as its input$/, function (this: SandboxWorld, name: string) {
  launch(this, name, (stdin) =>
    spawnSync('/usr/bin/python3', ['-I', '-c', READER], {
      stdio: [stdin],
      env: {},
      encoding: 'utf8',
      maxBuffer: 1 << 24,
    }),
  );
});

When(/^a launch given (.+) throws "([^"]+)"$/, function (this: SandboxWorld, name: string, message: string) {
  launch(this, name, () => {
    throw new Error(message);
  });
});

Then('the program read exactly these bytes', function (this: SandboxWorld) {
  assert.equal(seenBy(this).bytes, Buffer.from((launchOf(this).input ?? '') as string).toString('hex'));
});

Then('its input was a regular file of mode 600 without a name', function (this: SandboxWorld) {
  const { regular, names, mode } = seenBy(this);
  assert.deepEqual({ regular, names, mode }, { regular: true, names: 0, mode: '0o600' });
});

Then('no byte of the input was written while the file had a name', function (this: SandboxWorld) {
  assert.deepEqual(launchOf(this).namesAtWrite, [0]);
});

Then('no file is left in the temporary directory', function (this: SandboxWorld) {
  assert.deepEqual(readdirSync(ownTemporaryDirectory(this)), []);
});

Then('the launch was given {string}', function (this: SandboxWorld, given: string) {
  assert.deepEqual(launchOf(this).given, [given]);
});

Then('the caller of the launch sees {string}', function (this: SandboxWorld, message: string) {
  assert.equal((launchOf(this).error as Error).message, message);
});

Then('the descriptor of the input is closed', function (this: SandboxWorld) {
  const [descriptor] = launchOf(this).given;
  assert.equal(typeof descriptor, 'number');
  assert.throws(() => fstatSync(descriptor as number), { code: 'EBADF' });
});

Then('the descriptors of this process are as many as before', function (this: SandboxWorld) {
  const { before, after } = launchOf(this).descriptors;
  assert.equal(after, before);
});

Then('the other file is as it was', function (this: SandboxWorld) {
  assert.equal(readFileSync(join(ownTemporaryDirectory(this), 'other'), 'utf8'), 'as it was');
});

Then(
  'no program was started: no status, no output, and the error {string}',
  function (this: SandboxWorld, code: string) {
    const { given, ran, error } = launchOf(this);
    assert.ifError(error);
    assert.deepEqual(given, []);
    const { status, stdout, stderr, error: reason } = ran!;
    assert.deepEqual({ status, stdout, stderr }, { status: null, stdout: null, stderr: null });
    assert.equal((reason as NodeJS.ErrnoException).code, code);
  },
);
