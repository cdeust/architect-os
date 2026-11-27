import assert from 'node:assert/strict';
import {
  chmodSync,
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  fileErrorBaseStore,
  fileReflectionSources,
  InMemoryErrorBaseStore,
  InMemoryReflectionSources,
  type ErrorBaseStore,
  type ReflectionSources,
  type StepFileName,
} from '../../src/reflection-ports.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';

const scratch = (world: SandboxWorld): string => {
  const dir = mkdtempSync(join(tmpdir(), 'aos-reflection-'));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const storeOf = (world: SandboxWorld) => stored<ErrorBaseStore>(world, 'errorStore');
const sourcesOf = (world: SandboxWorld) => stored<ReflectionSources>(world, 'reflectionSources');

Given('an error base store in memory', function () {
  this.state['errorStore'] = new InMemoryErrorBaseStore();
});

Given('an error base store on disk', function () {
  const dir = scratch(this);
  this.state['errorStoreDir'] = dir;
  this.state['errorStore'] = fileErrorBaseStore(() => join(dir, 'errors.json'));
});

Given('an error base store on disk whose base is a link to a file holding {string}', function (text: string) {
  const dir = scratch(this);
  writeFileSync(join(dir, 'elsewhere.json'), text);
  symlinkSync(join(dir, 'elsewhere.json'), join(dir, 'errors.json'));
  this.state['errorStore'] = fileErrorBaseStore(() => join(dir, 'errors.json'));
});

Given(
  'an error base store on disk whose reflection folder is a link to another folder holding {string}',
  function (text: string) {
    const dir = scratch(this);
    const outside = join(dir, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'errors.json'), text);
    symlinkSync(outside, join(dir, 'reflection'));
    this.state['errorStoreOutside'] = outside;
    this.state['errorStore'] = fileErrorBaseStore(() => join(dir, 'reflection', 'errors.json'));
  },
);

Then(
  'replacing the error base store with {string} is refused and the linked folder stays {string}',
  function (text: string, expected: string) {
    assert.throws(
      () => storeOf(this).replace(text),
      (error: NodeJS.ErrnoException) => error.code === 'ELOOP' || error.code === 'ENOTDIR',
    );
    const outside = stored<string>(this, 'errorStoreOutside');
    assert.equal(readFileSync(join(outside, 'errors.json'), 'utf8'), expected);
    assert.deepEqual(readdirSync(outside), ['errors.json']);
  },
);

When('the error base store is replaced with {string}', function (text: string) {
  storeOf(this).replace(text);
});

When(
  'the error base store is replaced with {string} without leaking a file descriptor',
  function (text: string) {
    const dir = stored<string>(this, 'errorStoreDir');
    const before = openSync(dir, 'r');
    closeSync(before);
    storeOf(this).replace(text);
    const after = openSync(dir, 'r');
    closeSync(after);
    assert.equal(after, before, 'file descriptor leaked across replace()');
  },
);

Then('the error base store gives nothing', function () {
  assert.equal(storeOf(this).read(), undefined);
});

Then('the error base store gives {string}', function (text: string) {
  assert.equal(storeOf(this).read(), text);
});

Then('the folder of the error base store holds only {string}', function (name: string) {
  assert.deepEqual(readdirSync(stored<string>(this, 'errorStoreDir')), [name]);
});

/** A worktree and a state folder on disk, under one scratch folder. */
const disk = (world: SandboxWorld) => {
  const dir = scratch(world);
  const worktree = join(dir, 'worktree');
  const state = join(dir, 'state');
  mkdirSync(join(worktree, 'steps'), { recursive: true });
  world.state['reflectionDisk'] = { worktree, state };
  world.state['reflectionSources'] = fileReflectionSources(() => worktree, state, process.getuid!());
  return { dir, worktree, state };
};

Given(
  'reflection sources {word} {word} with the step {string} holding {string} as {string}',
  function (where: string, _memory: string, step: string, file: string, text: string) {
    if (`${where}` === 'in') {
      this.state['reflectionSources'] = new InMemoryReflectionSources(
        new Map([[step, { [file as StepFileName]: text }]]),
      );
      return;
    }
    const { worktree } = disk(this);
    mkdirSync(join(worktree, 'steps', step));
    writeFileSync(join(worktree, 'steps', step, file), text);
  },
);

Given(
  'reflection sources {word} {word} with the kept attempts {string} of {string}, each holding {string}',
  function (where: string, _memory: string, runs: string, step: string, file: string) {
    const names = runs.split(' ');
    if (where === 'in') {
      this.state['reflectionSources'] = new InMemoryReflectionSources(
        new Map(),
        new Map([[step, new Map(names.map((run) => [run, new Map([[file, run]])]))]]),
      );
      return;
    }
    const { state } = disk(this);
    for (const run of names) {
      mkdirSync(join(state, run, step), { recursive: true, mode: 0o700 });
      writeFileSync(join(state, run, step, file), run, { mode: 0o600 });
    }
  },
);

Given(
  'reflection sources on disk with the step {string} holding a link {string} to a file holding {string}',
  function (step: string, file: string, text: string) {
    const { dir, worktree } = disk(this);
    mkdirSync(join(worktree, 'steps', step));
    writeFileSync(join(dir, 'elsewhere'), text);
    symlinkSync(join(dir, 'elsewhere'), join(worktree, 'steps', step, file));
  },
);

Given(
  'reflection sources on disk whose step folder {string} is a link to a folder holding {string}',
  function (step: string, file: string) {
    const { dir, worktree } = disk(this);
    mkdirSync(join(dir, 'real'));
    writeFileSync(join(dir, 'real', file), 'text');
    symlinkSync(join(dir, 'real'), join(worktree, 'steps', step));
  },
);

Given(
  'reflection sources on disk with the step {string} holding {string} as the bytes {string}',
  function (step: string, file: string, bytes: string) {
    const { worktree } = disk(this);
    mkdirSync(join(worktree, 'steps', step));
    writeFileSync(
      join(worktree, 'steps', step, file),
      Buffer.from(bytes.split(' ').map((b) => parseInt(b, 16))),
    );
  },
);

Given('reflection sources on disk with no state folder', function () {
  disk(this);
});

When(
  'the kept file {string} of {string} is made readable by the group',
  function (file: string, run: string) {
    const { state } = stored<{ state: string }>(this, 'reflectionDisk');
    const step = readdirSync(join(state, run))[0]!;
    chmodSync(join(state, run, step, file), 0o640);
  },
);

When('a file {string} is written beside the runs', function (name: string) {
  const { state } = stored<{ state: string }>(this, 'reflectionDisk');
  writeFileSync(join(state, name), 'x');
});

Then(
  'the reflection sources give {string} for {string} of {string}',
  function (text: string, file: string, step: string) {
    assert.equal(sourcesOf(this).stepFile(step, file as StepFileName), text);
  },
);

Then('the reflection sources give nothing for {string} of {string}', function (file: string, step: string) {
  assert.equal(sourcesOf(this).stepFile(step, file as StepFileName), undefined);
});

Given('reflection sources on disk whose kept run {string} is a link', function (run: string) {
  const { dir, state } = disk(this);
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const outside = join(dir, 'outside-run');
  mkdirSync(join(outside, 'demo'), { recursive: true, mode: 0o700 });
  writeFileSync(join(outside, 'demo', 'review.quality.verdict.json'), 'outside', { mode: 0o600 });
  symlinkSync(outside, join(state, run));
});

Then(
  'the reflection sources give {string} for {string} of run {string} of {string}',
  function (text: string, file: string, run: string, step: string) {
    const attempt = sourcesOf(this).attempt(run, step);
    assert.ok(attempt !== undefined, `no attempt for ${run}/${step}`);
    assert.equal(attempt(file), text);
  },
);

Then(
  'the attempt of run {string} of {string} gives nothing for {string}',
  function (run: string, step: string, file: string) {
    const attempt = sourcesOf(this).attempt(run, step);
    assert.ok(attempt !== undefined, `no attempt for ${run}/${step}`);
    assert.equal(attempt(file), undefined);
  },
);

Then(
  'the reflection sources give no attempt for run {string} of {string}',
  function (run: string, step: string) {
    assert.equal(sourcesOf(this).attempt(run, step), undefined);
  },
);
