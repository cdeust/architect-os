// Steps of sweep.feature: the sweep of a root (src/application/sweep.ts) over the memory janitor.
import assert from 'node:assert/strict';
import { absentCaches, recordCaches, sweep, type SweepReport } from '../../src/application/sweep.js';
import type { CacheName } from '../../src/domain/retention.js';
import { MemoryRootJanitor } from '../../src/infrastructure/memory-root-janitor.js';
import { Given, kept, Then, When, type RuntimeWorld } from './support.js';

interface Sweeping {
  root: string;
  device: bigint;
  janitor: MemoryRootJanitor;
  stateSeconds: bigint;
  cacheSeconds: bigint;
  clock: Date;
  ensured: string[];
  ensureFails: boolean;
  report?: SweepReport;
  absent?: CacheName[];
}

const own = (world: RuntimeWorld) => kept<Sweeping>(world, 'sweeping');
const at = (world: RuntimeWorld, path: string): string => `${own(world).root}/${path}`;
const json = (text: string): string => text.replaceAll('\\n', '\n');

Given('a memory root janitor over {string} on device {int}', function (root: string, device: number) {
  this.state['sweeping'] = {
    root,
    device: BigInt(device),
    janitor: new MemoryRootJanitor(root, { device: BigInt(device), inode: 2n }),
    stateSeconds: 0n,
    cacheSeconds: 0n,
    clock: new Date(0),
    ensured: [],
    ensureFails: false,
  } satisfies Sweeping;
});

Given(
  'a retention of {int} seconds for step states and {int} seconds for each cache',
  function (state: number, cache: number) {
    own(this).stateSeconds = BigInt(state);
    own(this).cacheSeconds = BigInt(cache);
  },
);

Given('the sweep clock reads {string}', function (instant: string) {
  own(this).clock = new Date(instant);
});

/** A run with its owner of the given state, and its receipt unless told otherwise. */
function run(world: RuntimeWorld, name: string, owner: string, receipt: string | undefined): void {
  const { janitor } = own(world);
  janitor.directory(at(world, `run/${name}`));
  const path = at(world, `run/${name}/owner`);
  if (owner === 'a released owner') janitor.fifo(path, false);
  else if (owner === 'a held owner') janitor.fifo(path, true);
  else if (owner === 'an owner of another account') janitor.fifo(path, false, true);
  else if (owner === 'an owner that is a file') janitor.file(path, '');
  else if (owner === 'an owner that is a link') janitor.link(path, '/elsewhere');
  else assert.equal(owner, 'no owner');
  if (receipt !== undefined) janitor.file(at(world, `run/${name}/admission.json`), receipt);
}

Given('the memory root holds the run {string}, its owner: {}', function (name: string, owner: string) {
  run(this, name, owner, '{}');
});

Given(
  'the memory root holds the run {string} with a released owner, the receipt admitted at {string} and the file {string} of {string}',
  function (name: string, admittedAt: string, file: string, text: string) {
    run(this, name, 'a released owner', JSON.stringify({ admittedAt }));
    own(this).janitor.directory(at(this, `run/${name}/${file.slice(0, file.lastIndexOf('/'))}`));
    own(this).janitor.file(at(this, `run/${name}/${file}`), text);
  },
);

Given(
  'the memory root holds the run {string} with a released owner, no receipt and the file {string} of {string}',
  function (name: string, file: string, text: string) {
    run(this, name, 'a released owner', undefined);
    own(this).janitor.directory(at(this, `run/${name}/${file.slice(0, file.lastIndexOf('/'))}`));
    own(this).janitor.file(at(this, `run/${name}/${file}`), text);
  },
);

Given(
  'the memory root holds the run {string} with a released owner and the file {string} of {string}',
  function (name: string, file: string, text: string) {
    run(this, name, 'a released owner', '{}');
    own(this).janitor.directory(at(this, `run/${name}/${file.slice(0, file.lastIndexOf('/'))}`));
    own(this).janitor.file(at(this, `run/${name}/${file}`), text);
  },
);

Given(
  'the memory root holds {string} as a directory on device {int}',
  function (path: string, device: number) {
    own(this).janitor.directory(at(this, path), BigInt(device));
  },
);

Given('the memory root holds the directory {string}', function (path: string) {
  own(this).janitor.directory(at(this, path));
});

Given('the memory root holds the file {string} reading {string}', function (path: string, text: string) {
  const { janitor } = own(this);
  janitor.directory(at(this, path.slice(0, path.lastIndexOf('/'))));
  janitor.file(at(this, path), text);
});

Given('the memory root holds the file {string} reading the line: {}', function (path: string, text: string) {
  const { janitor } = own(this);
  janitor.directory(at(this, path.slice(0, path.lastIndexOf('/'))));
  janitor.file(at(this, path), text);
});

Given('the memory root refuses to make {string}', function (path: string) {
  own(this).janitor.stick(at(this, path));
});

Given('the memory root entry {string} refuses to go', function (path: string) {
  own(this).janitor.stick(at(this, path));
});

Given('the records directories cannot be made', function () {
  own(this).ensureFails = true;
});

Given('the memory root is replaced by another directory', function () {
  own(this).janitor.replaceRoot();
});

Given(
  'the memory root holds the record of the end of {string} at {string}',
  function (name: string, endedAt: string) {
    const { janitor } = own(this);
    janitor.directory(at(this, 'state/runs'));
    janitor.file(
      at(this, `state/runs/${name}.json`),
      JSON.stringify({ schema: 'architect-os-run-end/v1', run: name, endedAt }),
    );
  },
);

Given(
  'the memory root holds the cache {string} recorded as created at {string}',
  function (cache: string, createdAt: string) {
    const { janitor } = own(this);
    janitor.directory(at(this, `cache/${cache}`));
    janitor.directory(at(this, 'state/caches'));
    janitor.file(
      at(this, `state/caches/${cache}.json`),
      JSON.stringify({ schema: 'architect-os-cache/v1', cache, createdAt }),
    );
  },
);

function dependencies(world: RuntimeWorld) {
  const state = own(world);
  return {
    janitor: state.janitor,
    retention: {
      stateSeconds: state.stateSeconds,
      cacheSeconds: { npm: state.cacheSeconds, xdg: state.cacheSeconds, node: state.cacheSeconds },
    },
    clock: () => state.clock,
    ensure: (below: readonly string[]) => {
      if (state.ensureFails) return false;
      state.janitor.directory(at(world, below.join('/')));
      state.ensured.push(below.join('/'));
      return true;
    },
  };
}

When('the root is swept', function () {
  const state = own(this);
  state.report = sweep(dependencies(this), state.root, { device: state.device, inode: 2n });
});

When('the caches absent from the root are recorded as made', function () {
  const state = own(this);
  state.absent = absentCaches(state.janitor, state.root, state.device);
  recordCaches(dependencies(this), state.root, { device: state.device, inode: 2n }, state.absent);
});

const report = (world: RuntimeWorld): SweepReport => {
  const value = own(world).report;
  assert.ok(value !== undefined, 'the root was swept');
  return value;
};
const names = (text: string): string[] => (text === '' ? [] : text.split(' '));

Then('the sweep retired the runs {string}', function (runs: string) {
  assert.deepEqual(report(this).runs, names(runs));
});

Then('the sweep retired no run', function () {
  assert.deepEqual(report(this).runs, []);
});

Then('the sweep retired the step states {string}', function (states: string) {
  assert.deepEqual(report(this).states, names(states));
});

Then('the sweep retired the caches {string}', function (caches: string) {
  assert.deepEqual(report(this).caches, names(caches));
});

Then('the memory root holds the record {string}:', function (path: string, text: string) {
  assert.equal(own(this).janitor.text(at(this, path)), text);
});

Then(
  'the record {string} names the admission instant null, {int} byte and {int} entries',
  function (path: string, bytes: number, entries: number) {
    const record = JSON.parse(own(this).janitor.text(at(this, path)) ?? 'null') as Record<string, unknown>;
    assert.equal(record['admittedAt'], null);
    assert.equal(record['bytesAtEnd'], String(bytes));
    assert.equal(record['entriesAtEnd'], entries);
  },
);

Then(
  'the memory root janitor removed, last, {string}, {string} and {string}',
  function (first: string, second: string, third: string) {
    assert.deepEqual(
      own(this).janitor.removed.slice(-3),
      [first, second, third].map((path) => at(this, path)),
    );
  },
);

Then(
  'the memory root janitor removed, last, {string} and then {string}',
  function (first: string, second: string) {
    const removed = own(this).janitor.removed;
    const index = (path: string): number => removed.indexOf(at(this, path));
    assert.ok(index(first) >= 0 && index(first) < index(second), removed.join(' '));
  },
);

Then(
  'the sweep made the records directories {string} then {string}',
  function (first: string, second: string) {
    assert.deepEqual(own(this).ensured, [first, second]);
  },
);

Then('the sweep made no records directory', function () {
  assert.deepEqual(own(this).ensured, []);
});

Then('the memory root still holds {string}', function (path: string) {
  assert.ok(own(this).janitor.has(at(this, path)), path);
});

Then('the memory root holds no {string}', function (path: string) {
  assert.equal(own(this).janitor.has(at(this, path)), false, path);
});

Then('the memory root file {string} reads {string}', function (path: string, text: string) {
  assert.equal(own(this).janitor.text(at(this, path)), json(text));
});

Then('the absent caches were {string}', function (caches: string) {
  assert.deepEqual(own(this).absent, names(caches));
});
