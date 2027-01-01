// Steps of janitor.feature: the contract of the RootJanitor port over the host adapter, in a scratch root, and over the
// memory adapter. The owner FIFO of the host row is made and held by features/steps/root-janitor-owner.ts: making a
// FIFO takes a process, which this component's scenarios do not start.
import assert from 'node:assert/strict';
import fs, {
  chmodSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { mock } from 'node:test';
import type { RootJanitor } from '../../src/domain/janitor.js';
import type { DirectoryIdentity } from '../../src/domain/ports.js';
import { MemoryRootJanitor } from '../../src/infrastructure/memory-root-janitor.js';
import { NodeRootJanitor } from '../../src/infrastructure/node-root-janitor.js';
import { Given, kept, scratchDirectory, Then, When, type RuntimeWorld } from './support.js';

/** The fixture of one scenario, shared by name with features/steps/root-janitor-owner.ts. */
export interface JanitorFixture {
  adapter: 'host' | 'memory';
  root: string;
  identity: DirectoryIdentity;
  janitor: RootJanitor;
  memory?: MemoryRootJanitor;
  removed?: boolean;
  /** Puts back what an exchange moved. */
  undo?: () => void;
}

const fixture = (world: RuntimeWorld) => kept<JanitorFixture>(world, 'janitorFixture');
const split = (path: string): string[] => (path === '' ? [] : path.split('/'));

function directory(world: RuntimeWorld, path: string, device?: bigint): void {
  const f = fixture(world);
  if (f.memory) f.memory.directory(`${f.root}/${path}`, device);
  else mkdirSync(join(f.root, path), { recursive: true });
}

function file(world: RuntimeWorld, path: string, text: string): void {
  const f = fixture(world);
  if (f.memory) f.memory.file(`${f.root}/${path}`, text);
  else {
    mkdirSync(join(f.root, dirname(path)), { recursive: true });
    writeFileSync(join(f.root, path), text);
  }
}

function link(world: RuntimeWorld, path: string, target: string): void {
  const f = fixture(world);
  if (f.memory) f.memory.link(`${f.root}/${path}`);
  else {
    mkdirSync(join(f.root, dirname(path)), { recursive: true });
    symlinkSync(join(f.root, target), join(f.root, path));
  }
}

/** A directory whose entries cannot change until the account opens it again; open before the scratch root goes. */
function closeDirectory(world: RuntimeWorld, path: string): void {
  chmodSync(path, 0o500);
  world.cleanups.push(() => {
    if (existsSync(path)) chmodSync(path, 0o700);
  });
}

Given(
  'the directory {string} of that root becomes a link to {string} just before the janitor opens {string}',
  function (path: string, target: string, opened: string) {
    const f = fixture(this);
    const open: typeof openSync = (asked, ...rest) => {
      if (asked === join(f.root, opened)) {
        renameSync(join(f.root, path), join(f.root, 'moved'));
        symlinkSync(join(f.root, target), join(f.root, path));
      }
      return openSync(asked, ...rest);
    };
    f.janitor = new NodeRootJanitor(process.getuid!(), open);
    f.undo = () => {
      rmSync(join(f.root, path));
      renameSync(join(f.root, 'moved'), join(f.root, path));
    };
  },
);

Given(
  'another account adds {string} to the directory {string} of that root just before its mode changes',
  function (name: string, path: string) {
    const { root } = fixture(this);
    const { ino } = statSync(join(root, path));
    const change = fs.fchmodSync;
    const watched = mock.method(fs, 'fchmodSync', (...args: Parameters<typeof change>) => {
      if (fstatSync(args[0]).ino === ino) writeFileSync(join(root, path, name), 'y');
      change(...args);
    });
    syncBuiltinESMExports();
    this.cleanups.push(() => {
      watched.mock.restore();
      syncBuiltinESMExports();
    });
  },
);

Then('the janitor removes {string} whole', function (path: string) {
  const { janitor, root, identity } = fixture(this);
  assert.equal(janitor.remove(root, identity, split(path)), true);
  assert.equal(existsSync(join(root, path)), false);
});

When('that exchange is undone, and the janitor removes {string}', function (path: string) {
  const f = fixture(this);
  f.undo!();
  f.removed = closing(() => f.janitor.remove(f.root, f.identity, split(path)));
});

Given('the directory {string} of that root is open to every account', function (path: string) {
  const f = fixture(this);
  if (f.memory) f.memory.allow(`${f.root}/${path}`, 'shared');
  else chmodSync(join(f.root, path), 0o777);
});

Given(
  'the directory {string} of that root, of another account, is open to every account',
  function (path: string) {
    const f = fixture(this);
    if (f.memory) f.memory.allow(`${f.root}/${path}`, 'shared', true);
    else {
      chmodSync(join(f.root, path), 0o777);
      f.janitor = kept(this, 'janitorOtherAccount');
    }
  },
);

/** Who can change the entries of a directory of the fixture, when it is not its account alone. */
function access(world: RuntimeWorld, path: string): string | undefined {
  const f = fixture(world);
  if (f.memory) return f.memory.access(`${f.root}/${path}`);
  const mode = statSync(join(f.root, path)).mode & 0o777;
  return mode === 0o700 ? undefined : mode === 0o777 ? 'shared' : mode.toString(8);
}

Then('the directory {string} of that root is open to its account alone', function (path: string) {
  assert.equal(access(this, path), undefined);
});

Then('the directory {string} of that root is still open to every account', function (path: string) {
  assert.equal(access(this, path), 'shared');
});

Then('the directory {string} of that root still has its seal', function (path: string) {
  assert.equal(statSync(join(fixture(this).root, path)).mode & 0o777, 0o500);
});

/** The descriptors this process holds open, by their numbers. */
const openDescriptors = (): string[] => readdirSync('/dev/fd').sort();

/** Runs an operation of the janitor, and checks it leaves no descriptor open behind it. */
function closing<T>(operation: () => T): T {
  const before = openDescriptors();
  const result = operation();
  assert.deepEqual(openDescriptors(), before, 'a descriptor left open');
  return result;
}

function start(world: RuntimeWorld, adapter: string): void {
  if (adapter === 'host') {
    const root = scratchDirectory(world);
    const stats = lstatSync(root, { bigint: true });
    world.state['janitorFixture'] = {
      adapter,
      root,
      identity: { device: stats.dev, inode: stats.ino },
      janitor: new NodeRootJanitor(),
    } satisfies JanitorFixture;
    world.state['janitorOtherAccount'] = new NodeRootJanitor(process.getuid!() + 1);
  } else {
    assert.equal(adapter, 'memory');
    const identity = { device: 7n, inode: 2n };
    const memory = new MemoryRootJanitor('/mnt/j', identity);
    world.state['janitorFixture'] = {
      adapter,
      root: '/mnt/j',
      identity,
      janitor: memory,
      memory,
    } satisfies JanitorFixture;
  }
}

Given(
  'a root janitor of the {word} over a root holding the directory {string}, the directory {string} and the file {string}',
  function (adapter: string, first: string, second: string, path: string) {
    start(this, adapter);
    directory(this, first);
    directory(this, second);
    file(this, path, '');
  },
);

Given(
  'a root janitor of the {word} over a root holding the directory {string}',
  function (adapter: string, path: string) {
    start(this, adapter);
    directory(this, path);
  },
);

Given(
  'a root janitor of the {word} over a root holding the file {string} reading {string}',
  function (adapter: string, path: string, text: string) {
    start(this, adapter);
    file(this, path, text);
  },
);

Given('that root holds the directory {string}', function (path: string) {
  directory(this, path);
});

Given('that root holds the file {string} reading {string}', function (path: string, text: string) {
  file(this, path, text);
});

Given('that root holds a link {string} to the directory {string}', function (path: string, target: string) {
  directory(this, target);
  link(this, path, target);
});

Given('that root holds a link {string} to the file {string}', function (path: string, target: string) {
  link(this, path, target);
});

Given('that memory root holds the directory {string} on another device', function (path: string) {
  directory(this, path, 9n);
});

Given('the directory {string} of that root refuses any change of its entries', function (path: string) {
  const f = fixture(this);
  if (f.memory) f.memory.allow(`${f.root}/${path}`, 'sealed');
  else closeDirectory(this, join(f.root, path));
});

Given(
  'the directory {string} of that root, of another account, refuses any change of its entries',
  function (path: string) {
    const f = fixture(this);
    if (f.memory) f.memory.allow(`${f.root}/${path}`, 'sealed', true);
    else {
      closeDirectory(this, join(f.root, path));
      // The host adapter judging the directory against another account than the one that made it.
      f.janitor = kept(this, 'janitorOtherAccount');
    }
  },
);

Given('the identity the janitor is given for that root is another one', function () {
  const f = fixture(this);
  f.identity = { device: f.identity.device, inode: f.identity.inode + 1n };
});

Then('the janitor names {string} as {string}, in any order', function (path: string, names: string) {
  const f = fixture(this);
  assert.deepEqual(
    [...(f.janitor.names(f.root, f.identity.device, split(path)) ?? [])].sort(),
    names.split(' '),
  );
});

Then(
  'the janitor names nothing for {string}, {string} and {string}',
  function (first: string, second: string, third: string) {
    const f = fixture(this);
    for (const path of [first, second, third])
      assert.equal(f.janitor.names(f.root, f.identity.device, split(path)), undefined, path);
    // Another device: nothing either.
    assert.equal(f.janitor.names(f.root, f.identity.device + 1n, ['run']), undefined);
  },
);

Then('the janitor finds the owner {string} {word}', function (path: string, state: string) {
  const f = fixture(this);
  assert.equal(
    closing(() => f.janitor.owner(f.root, f.identity.device, split(path))),
    state,
  );
});

Then(
  'the janitor finds the owners {string}, {string} and {string} unknown',
  function (first: string, second: string, third: string) {
    const f = fixture(this);
    for (const path of [first, second, third])
      assert.equal(f.janitor.owner(f.root, f.identity.device, split(path)), 'unknown', path);
  },
);

Then(
  'the janitor sizes {string} at {int} bytes in {int} entries',
  function (path: string, bytes: number, entries: number) {
    const f = fixture(this);
    assert.deepEqual(f.janitor.size(f.root, f.identity.device, split(path)), {
      bytes: BigInt(bytes),
      entries,
    });
    // On another device than the one given: nothing.
    assert.equal(f.janitor.size(f.root, f.identity.device + 1n, split(path)), undefined);
  },
);

Then('the janitor sizes nothing for {string} and {string}', function (first: string, second: string) {
  const f = fixture(this);
  for (const path of [first, second])
    assert.equal(f.janitor.size(f.root, f.identity.device, split(path)), undefined, path);
});

Then('the janitor reads {string} as {string}', function (path: string, text: string) {
  const f = fixture(this);
  assert.equal(
    closing(() => f.janitor.read(f.root, f.identity.device, split(path))),
    text,
  );
  assert.equal(
    closing(() => f.janitor.read(f.root, f.identity.device + 1n, split(path))),
    undefined,
  );
});

Then(
  'the janitor reads nothing of {string}, nor of {string} and {string}',
  function (path: string, second: string, third: string) {
    const f = fixture(this);
    assert.equal(
      closing(() => f.janitor.read(f.root, f.identity.device, split(path))),
      undefined,
    );
    for (const other of [second, third])
      assert.equal(
        closing(() => f.janitor.read(f.root, f.identity.device, split(other))),
        undefined,
        other,
      );
  },
);

Then(
  'the janitor reads whole a file of {int} bytes it created at {string}',
  function (size: number, path: string) {
    const { janitor, root, identity } = fixture(this);
    const text = 'a'.repeat(size);
    assert.equal(
      closing(() => janitor.create(root, identity.device, split(path), text)),
      'made',
    );
    assert.equal(
      closing(() => janitor.read(root, identity.device, split(path))),
      text,
    );
  },
);

Then(
  'the janitor creates {string} with {string}: {word}',
  function (path: string, text: string, outcome: string) {
    const f = fixture(this);
    assert.equal(
      closing(() => f.janitor.create(f.root, f.identity.device, split(path), text)),
      outcome,
    );
  },
);

When('the janitor removes {string}', function (path: string) {
  const f = fixture(this);
  f.removed = closing(() => f.janitor.remove(f.root, f.identity, split(path)));
});

Then('the janitor removal succeeded', function () {
  assert.equal(fixture(this).removed, true);
});

Then('the janitor removal failed', function () {
  assert.equal(fixture(this).removed, false);
});

Then('the root holds nothing at {string}', function (path: string) {
  const f = fixture(this);
  if (f.memory) assert.equal(f.memory.has(`${f.root}/${path}`), false);
  else assert.equal(lstatSync(join(f.root, path), { throwIfNoEntry: false }), undefined);
});

Then('the root holds the file {string} reading {string}', function (path: string, text: string) {
  const f = fixture(this);
  if (f.memory) assert.equal(f.memory.text(`${f.root}/${path}`), text);
  else assert.equal(readFileSync(join(f.root, path), 'utf8'), text);
});

Then('the janitor cannot rename {string} to {string}', function (from: string, to: string) {
  const f = fixture(this);
  assert.equal(f.janitor.rename(f.root, f.identity, split(from), split(to)), false);
});

Then('the janitor renames {string} to {string}', function (from: string, to: string) {
  const f = fixture(this);
  assert.equal(f.janitor.rename(f.root, f.identity, split(from), split(to)), true);
});

Then('every operation of the janitor refuses the path {string}', function (path: string) {
  const f = fixture(this);
  const below = path === '' ? [] : path.split('/');
  const device = f.identity.device;
  assert.equal(f.janitor.names(f.root, device, below), undefined);
  assert.equal(f.janitor.owner(f.root, device, below), 'unknown');
  assert.equal(f.janitor.size(f.root, device, below), undefined);
  assert.equal(f.janitor.read(f.root, device, below), undefined);
  assert.equal(f.janitor.create(f.root, device, below, 'x'), 'failed');
  assert.equal(f.janitor.remove(f.root, f.identity, below), false);
  assert.equal(f.janitor.rename(f.root, f.identity, below, ['run', 'r9']), false);
  assert.equal(f.janitor.rename(f.root, f.identity, ['run', 'r1'], below), false);
});

Then(
  "with another device than the root's, every operation of the janitor refuses {string}",
  function (path: string) {
    const f = fixture(this);
    const below = split(path);
    const other = f.identity.device + 1n;
    const elsewhere = { device: other, inode: f.identity.inode };
    assert.equal(f.janitor.names(f.root, other, below), undefined);
    assert.equal(f.janitor.owner(f.root, other, [...below, 'owner']), 'unknown');
    assert.equal(f.janitor.size(f.root, other, below), undefined);
    assert.equal(f.janitor.read(f.root, other, [...below, 'a']), undefined);
    assert.equal(f.janitor.create(f.root, other, ['state', 'runs', 'x.json'], 'x'), 'failed');
    assert.equal(f.janitor.remove(f.root, elsewhere, below), false);
    assert.equal(f.janitor.rename(f.root, elsewhere, below, ['run', 'r2']), false);
    // The owner, on the right device, is released: only the device refused it.
    assert.equal(f.janitor.owner(f.root, f.identity.device, [...below, 'owner']), 'released');
  },
);

Then(
  'nothing of the janitor goes through the link {string} to {string}',
  function (link: string, name: string) {
    const f = fixture(this);
    const device = f.identity.device;
    assert.equal(f.janitor.names(f.root, device, [link]), undefined);
    assert.equal(f.janitor.names(f.root, device, [link, 'sub']), undefined);
    assert.equal(f.janitor.read(f.root, device, [link, name]), undefined);
    assert.equal(f.janitor.create(f.root, device, [link, 'new.json'], 'x'), 'failed');
    assert.equal(f.janitor.size(f.root, device, [link]), undefined);
    assert.equal(f.janitor.size(f.root, device, [link, 'sub']), undefined);
    assert.equal(f.janitor.remove(f.root, f.identity, [link, name]), false);
    assert.equal(f.janitor.rename(f.root, f.identity, [link, name], ['moved.json']), false);
    assert.equal(f.janitor.rename(f.root, f.identity, ['real', 'sub'], [link, 'moved']), false);
    assert.equal(f.janitor.owner(f.root, device, [link, name]), 'unknown');
  },
);
