// The scenarios of packages/sandbox/features/socket-room.feature: the prediction of the room of the socket, and the
// check of the entry run in process, `process.exit` and `process.stderr.write` intercepted as for the admission guard
// (steps/runtime-context.ts). mock.method: node_modules/@types/node/test.d.ts.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { mock } from 'node:test';
import { runLocations } from '../../src/runtime-context.js';
import { requireSandboxRoom, sandboxTmpOf, socketFits } from '../../src/socket-room.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';

Then(
  'the socket room of the run {string} of the root {string} is {string}',
  function (run: string, root: string, room: string) {
    // The temporary folder `aos` gives the run, by the derivation the admitted entry checks.
    const { TMPDIR } = runLocations(root, join(root, 'run', run));
    assert.equal(socketFits(sandboxTmpOf(TMPDIR)) ? 'fits' : 'too long', room);
  },
);

/** A folder under `/tmp`, removed after the scenario, at its real path (`/private/tmp` on macOS). */
function underTmp(world: SandboxWorld, prefix: string): string {
  // `/tmp` is short on both systems; the system temporary folder of this suite is already too long to pad down to 59.
  const base = realpathSync(mkdtempSync(join('/tmp', prefix)));
  world.cleanups.push(() => rmSync(base, { recursive: true, force: true }));
  return base;
}

/** A real folder whose path is `bytes` bytes long. */
function folderOf(world: SandboxWorld, bytes: number): string {
  const base = underTmp(world, 'aos-room-');
  const pad = bytes - base.length - 1;
  assert.ok(pad > 0, `no room to pad ${base} to ${bytes}`);
  const folder = join(base, 'p'.repeat(pad));
  mkdirSync(folder);
  assert.equal(Buffer.byteLength(realpathSync(folder)), bytes);
  return folder;
}

Given('a real temporary folder of {int} bytes for the socket room check', function (bytes: number) {
  this.state['roomTmp'] = folderOf(this, bytes);
});

Given(
  'a real temporary folder of {int} bytes for the socket room check, reached through a short link',
  function (bytes: number) {
    const link = join(underTmp(this, 'aos-l-'), 'l');
    symlinkSync(folderOf(this, bytes), link);
    assert.ok(socketFits(sandboxTmpOf(link)), 'the link itself leaves room');
    this.state['roomTmp'] = link;
  },
);

interface RoomOutcome {
  stderr: string;
  exits: number[];
}

When('the socket room check runs with that temporary folder', function () {
  const previous = process.env['TMPDIR'];
  const outcome: RoomOutcome = { stderr: '', exits: [] };
  const written = mock.method(process.stderr, 'write', (text: string) => {
    outcome.stderr += text;
    return true;
  });
  const exited = mock.method(process, 'exit', (code: number) => {
    outcome.exits.push(code);
    throw new Error('exit ' + code);
  });
  try {
    // os.tmpdir() reads TMPDIR at each call (lib/os.js of Node); were it not so, the refusals below would not happen.
    process.env['TMPDIR'] = stored<string>(this, 'roomTmp');
    try {
      requireSandboxRoom();
    } catch (error) {
      assert.equal((error as Error).message, `exit ${outcome.exits[0]}`);
    }
  } finally {
    if (previous === undefined) delete process.env['TMPDIR'];
    else process.env['TMPDIR'] = previous;
    written.mock.restore();
    exited.mock.restore();
  }
  this.state['roomOutcome'] = outcome;
});

Then('the socket room check printed nothing and did not exit', function () {
  assert.deepEqual(stored<RoomOutcome>(this, 'roomOutcome'), { stderr: '', exits: [] });
});

Then(
  'the socket room check wrote {string} alone on stderr and exited {int}',
  function (line: string, code: number) {
    assert.deepEqual(stored<RoomOutcome>(this, 'roomOutcome'), { stderr: `${line}\n`, exits: [code] });
  },
);
