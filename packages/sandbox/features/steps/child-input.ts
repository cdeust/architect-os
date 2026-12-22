import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fstatSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withInput } from '../../src/child-input.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';

// The scenarios of child-input.feature. The temporary directory of each is its own: what a launch leaves is seen there.

/** What the program finds on its standard input: the file (type, names, access), then its bytes in hexadecimal. */
const READER = [
  'import fcntl, json, os, stat, sys',
  'seen = os.fstat(0)',
  'print(json.dumps({"regular": stat.S_ISREG(seen.st_mode), "names": seen.st_nlink,',
  '  "access": fcntl.fcntl(0, fcntl.F_GETFL) & os.O_ACCMODE,',
  '  "bytes": sys.stdin.buffer.read().hex()}))',
].join('\n');

interface Seen {
  regular: boolean;
  names: number;
  access: number;
  bytes: string;
}

interface Launch {
  input: string | Buffer | undefined;
  given: (number | 'ignore')[];
  seen?: Seen;
  error?: unknown;
}

const launchOf = (world: SandboxWorld) => stored<Launch>(world, 'launch given an input');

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
function ownTemporaryDirectory(world: SandboxWorld): string {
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

function launch(world: SandboxWorld, name: string, start: (stdin: number | 'ignore') => Seen): void {
  if (world.state['temporary directory of the input'] === undefined) ownTemporaryDirectory(world);
  const run: Launch = { input: inputNamed(name), given: [] };
  world.state['launch given an input'] = run;
  try {
    run.seen = withInput(run.input, (stdin) => {
      run.given.push(stdin);
      return start(stdin);
    });
  } catch (error) {
    run.error = error;
  }
}

Given('the temporary directory of the input does not exist', function (this: SandboxWorld) {
  rmSync(ownTemporaryDirectory(this), { recursive: true });
});

When(/^a program is given (.+) as its input$/, function (this: SandboxWorld, name: string) {
  launch(this, name, (stdin) => {
    const ran = spawnSync('/usr/bin/python3', ['-I', '-c', READER], {
      stdio: [stdin],
      env: {},
      encoding: 'utf8',
      maxBuffer: 1 << 24,
    });
    assert.equal(ran.status, 0, ran.stderr);
    return JSON.parse(ran.stdout) as Seen;
  });
});

When(/^a launch given (.+) throws "([^"]+)"$/, function (this: SandboxWorld, name: string, message: string) {
  launch(this, name, () => {
    throw new Error(message);
  });
});

Then('the program read exactly these bytes', function (this: SandboxWorld) {
  const { input, seen, error } = launchOf(this);
  assert.ifError(error);
  assert.equal(seen?.bytes, Buffer.from(input ?? '').toString('hex'));
});

Then('its input was a regular file without a name, opened to be read', function (this: SandboxWorld) {
  const { regular, names, access } = launchOf(this).seen!;
  assert.deepEqual({ regular, names, access }, { regular: true, names: 0, access: 0 });
});

Then('no file is left in the temporary directory', function (this: SandboxWorld) {
  assert.deepEqual(readdirSync(stored<string>(this, 'temporary directory of the input')), []);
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

Then(
  'no program was started, for the call {string} failed with {string}',
  function (this: SandboxWorld, syscall: string, code: string) {
    const { given, error } = launchOf(this);
    assert.deepEqual(given, []);
    const { syscall: failed, code: reason } = error as NodeJS.ErrnoException;
    assert.deepEqual({ syscall: failed, code: reason }, { syscall, code });
  },
);
