// Steps of the checks of a change (features/change-check.feature): Git, the compiler and Cucumber are the installed
// ones, on a project of one package that the scenario writes. Its entry `aos` stands for the one of this repository,
// which features/sandbox/change-check.feature plays.
import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncOptions, type SpawnSyncReturns } from 'node:child_process';
import {
  chmodSync,
  closeSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { mock } from 'node:test';
import type { DataTable } from '@cucumber/cucumber';
import { changeChecks, consistentRun, playCheck, readRecord, type Played } from '../../src/change-check.js';
import { withInput } from '../../src/child-input.js';
import { readChange, type TreeChange } from '../../src/tree-fingerprint.js';
import { CHANGE_PROJECT } from '../change-project.js';
import { commitAllInFixture, gitInFixture } from '../git-fixture.js';
import { Given, ROOT, Then, When, type SandboxWorld } from './helpers.js';

interface Project {
  /** The checkout the step works in. */
  directory: string;
  change?: TreeChange;
  played?: Played;
  /** What the host keeps of an output. */
  outputBytes: number;
  /** The launcher, when the scenario writes one: its packages, and the table of its decisions. */
  launcher?: string;
  /** Where the temporary folders of the check go. */
  scratch: string;
  /** Where the git that the `PATH` of the check finds first is, when the scenario writes one. */
  bin?: string;
  /** How many files the process of the check holds open once it is played, more than before. */
  opened?: number;
  /** How many trees the check compiled, and how many times it started the runner of the scenarios. */
  compiled?: number;
  runs?: number;
  /** What the entry of the checks gave, when the scenario starts it. */
  entry?: SpawnSyncReturns<string>;
}
const project = (world: SandboxWorld): Project => {
  const known = world.state['changedProject'] as Project | undefined;
  assert.ok(known, 'no project: a previous step is missing');
  return known;
};

const write = (directory: string, path: string, text: string): void => {
  mkdirSync(dirname(join(directory, path)), { recursive: true });
  writeFileSync(join(directory, path), text);
};

const temporary = (world: SandboxWorld): string => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'aos-changed-')));
  world.cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
};

Given('a project of one package, whose answer is 41', function () {
  const directory = temporary(this);
  for (const [path, text] of Object.entries(CHANGE_PROJECT)) write(directory, path, text);
  chmodSync(join(directory, 'aos'), 0o755);
  gitInFixture(directory, ['init', '-q']);
  commitAllInFixture(directory, 'start');
  this.state['changedProject'] = { directory, outputBytes: 4000, scratch: temporary(this) } satisfies Project;
});

Given('its starting commit holds {string}:', function (path: string, text: string) {
  write(project(this).directory, path, text);
  commitAllInFixture(project(this).directory, path);
});

Given('its starting commit has the answer {int}', function (answer: number) {
  write(project(this).directory, 'packages/core/src/index.ts', `export const answer: number = ${answer};\n`);
  commitAllInFixture(project(this).directory, 'the answer');
});

Given('the step works in a linked worktree of a shallow clone of the project', function () {
  const clone = join(temporary(this), 'clone');
  const directory = join(temporary(this), 'linked');
  const from = 'file://' + project(this).directory;
  gitInFixture(project(this).directory, ['clone', '-q', '--depth', '1', from, clone]);
  gitInFixture(clone, ['worktree', 'add', '-q', '--detach', directory]);
  project(this).directory = directory;
});

/** A name as a JSON string writes it, so that a scenario can hold any character. */
const name = (text: string) => JSON.parse(`"${text}"`) as string;

/** A launcher whose packages are the installed ones, and whose table is the committed one after `edit`. */
function editTable(world: SandboxWorld, edit: (table: string) => string): void {
  const launcher = temporary(world);
  const table = 'rattle/tables/change_check.tsv';
  const [before, after] = [readFileSync(join(ROOT, table), 'utf8')].flatMap((text) => [text, edit(text)]);
  assert.notEqual(after, before, 'the committed table is not what the scenario edits');
  write(launcher, table, after!);
  symlinkSync(join(ROOT, 'node_modules'), join(launcher, 'node_modules'));
  project(world).launcher = launcher;
}

Given(
  'the table of the launcher answers "told" for a scenario of the change that does not pass',
  function () {
    editTable(this, (table) => table.replace(/^(scenario\t0\t0\t1\t.*)\trefuses$/gm, '$1\ttold'));
  },
);

Given('the table of the launcher answers "accepted" for a check where something refuses', function () {
  editTable(this, (table) => table.replace(/^(check\t1\t.*)\trefused$/gm, '$1\taccepted'));
});

Given('the packages of the launcher are links, as in a copy a check made', function () {
  const launcher = temporary(this);
  const packages = join(ROOT, 'node_modules');
  const link = (folder: string) => {
    mkdirSync(join(launcher, 'node_modules', folder));
    for (const { name } of readdirSync(join(packages, folder), { withFileTypes: true }))
      if (folder === '' && name.startsWith('@')) link(name);
      else symlinkSync(join(packages, folder, name), join(launcher, 'node_modules', folder, name));
  };
  link('');
  // The workspace of the copy, which is not one of its packages.
  rmSync(join(launcher, 'node_modules/@architect-os/contracts'));
  mkdirSync(join(launcher, 'packages/contracts'), { recursive: true });
  symlinkSync(join(launcher, 'packages/contracts'), join(launcher, 'node_modules/@architect-os/contracts'));
  const table = 'rattle/tables/change_check.tsv';
  write(launcher, table, readFileSync(join(ROOT, table), 'utf8'));
  project(this).launcher = launcher;
});

Given('the table of the launcher has another title', function () {
  editTable(this, (table) => table.replace('\tadded\t', '\tnew\t'));
});

Given('the table of the launcher has no row that answers', function () {
  editTable(this, (table) => table.split('\n')[0]! + '\n');
});

When('the step of the project writes {string}:', function (path: string, text: string) {
  write(project(this).directory, name(path), text);
});

When('the step of the project sets the answer to {int}', function (answer: number) {
  write(project(this).directory, 'packages/core/src/index.ts', `export const answer: number = ${answer};\n`);
});

When('the step of the project removes {string}', function (path: string) {
  rmSync(join(project(this).directory, path), { recursive: true });
});

When('the step of the project links {string} to {string}', function (path: string, target: string) {
  symlinkSync(target, join(project(this).directory, path));
});

When('the step of the project makes {string} executable', function (path: string) {
  chmodSync(join(project(this).directory, path), 0o755);
});

When('the host keeps {int} bytes of the output of the check', function (bytes: number) {
  project(this).outputBytes = bytes;
});

When('the host keeps as many bytes of the output of the check as it printed', function () {
  project(this).outputBytes = Buffer.byteLength(project(this).played!.output);
});

When('the host keeps one byte less than the output of the check', function () {
  project(this).outputBytes = Buffer.byteLength(project(this).played!.output) - 1;
});

Then('the output of the check fits the host limit', function () {
  const { outputBytes, played } = project(this);
  assert.ok(Buffer.byteLength(played!.output) <= outputBytes);
});

When('the first git the host finds only says {string}', function (text: string) {
  const bin = temporary(this);
  writeFileSync(join(bin, 'git'), `#!/bin/sh\necho '${text}' >&2\nexit 9\n`);
  chmodSync(join(bin, 'git'), 0o755);
  project(this).bin = bin;
});

interface Given_ {
  /** The time the host leaves, in milliseconds; an hour when the scenario does not say. */
  readonly leaves?: number;
  readonly facts?: Partial<TreeChange> & { selectedFeatures?: string[] };
  /** The check takes the clock and the programs itself, as its entry leaves it to. */
  readonly itself?: boolean;
  readonly now?: () => number;
  /** How the runner of the scenarios is started, its call counted from 1. */
  readonly runner?: (call: number, start: typeof spawnSync) => typeof spawnSync;
  /** What is done each time the compiler has ended. */
  readonly compiled?: () => void;
  /** A shell command that takes the place of the compiler: the call it takes, counted from 1. */
  readonly compiler?: { readonly call: number; readonly command: string };
  /** What the check is given instead of the facts of the host. */
  readonly input?: string;
}

/** The variables of the process while `run` runs. */
function withVariables(variables: Record<string, string>, run: () => void): void {
  const before = { ...process.env };
  Object.assign(process.env, variables);
  try {
    run();
  } finally {
    for (const name of Object.keys(variables))
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
  }
}

/** The check, its programs real; only a runner a scenario ends as its limit does is reported as `spawnSync` reports one. */
function playOn(world: SandboxWorld, check: string, given: Given_ = {}): void {
  const p = project(world);
  p.change = readChange(p.directory, gitInFixture(p.directory, ['rev-parse', 'HEAD']).trim());
  const facts = {
    ...p.change,
    deadline: (given.now ?? Date.now)() + (given.leaves ?? 3_600_000),
    modules: join(p.launcher ?? ROOT, 'node_modules'),
    outputBytes: p.outputBytes,
    ...given.facts,
  };
  p.runs = 0;
  p.compiled = 0;
  const start = ((command: string, args: string[], options: { cwd: string }) => {
    assert.ok(options.cwd.startsWith(p.scratch + '/'), options.cwd);
    const real = spawnSync as unknown as (...call: unknown[]) => ReturnType<typeof spawnSync>;
    if (command === './aos') {
      p.runs! += 1;
      const runner = (given.runner?.(p.runs!, spawnSync) ?? spawnSync) as unknown as typeof real;
      const ended = runner(command, args, options);
      if (ended.signal !== 'SIGUSR2') return ended;
      return { ...ended, signal: 'SIGKILL', error: Object.assign(Error('stopped'), { code: 'ETIMEDOUT' }) };
    }
    p.compiled! += 1;
    const ended =
      given.compiler && given.compiler.call === p.compiled
        ? real('/bin/sh', ['-c', given.compiler.command], options)
        : real(command, args, options);
    given.compiled?.();
    return ended;
  }) as unknown as typeof spawnSync;
  const PATH = [...(p.bin ? [p.bin] : []), process.env['PATH']].join(':');
  const files = () => readdirSync('/dev/fd').length;
  const before = files();
  // The entry of a check may start with any mask: what it closes to the others, it closes itself.
  const mask = process.umask(0o022);
  withVariables({ TMPDIR: p.scratch, PATH }, () => {
    const host = { now: given.now ?? Date.now, start };
    const input = given.input ?? JSON.stringify(facts);
    p.played = playCheck(check, input, p.directory, ...(given.itself ? [] : [host]));
  });
  process.umask(mask);
  p.opened = files() - before;
}

When('the host verifies the selected features {string} on the copied project', function (paths: string) {
  playOn(this, 'scenarios', { facts: { selectedFeatures: paths ? paths.split(' ') : [] } });
});

When('the host receives the feature selection {string} on the copied project', function (wire: string) {
  playOn(this, 'scenarios', { facts: { selectedFeatures: JSON.parse(wire) } });
});

When('the host passes {string} to the compile check', function (path: string) {
  playOn(this, 'compile', { facts: { selectedFeatures: [path] } });
});

When('the host finds a new physical name for {string} on the copied project', function (path: string) {
  const native = realpathSync.native;
  const alias = mock.method(realpathSync, 'native', (file: string) =>
    file.endsWith('/' + path) ? join(dirname(file), 'moved.feature') : native(file),
  );
  try {
    playOn(this, 'scenarios', { facts: { selectedFeatures: [path] } });
  } finally {
    alias.mock.restore();
  }
});

When(
  'the host verifies the selected features {string} on the copied project with a timeout at typecheck',
  function (path: string) {
    const timeout = (() => ({
      status: null,
      error: Object.assign(Error('stopped'), { code: 'ETIMEDOUT' }),
    })) as unknown as typeof spawnSync;
    playOn(this, 'scenarios', { facts: { selectedFeatures: [path] }, runner: () => timeout });
  },
);

When('the host plays the check {string} of the project', function (check: string) {
  playOn(this, check);
});

When(
  'the host plays the check {string} of the project, which starts its programs itself',
  function (check: string) {
    playOn(this, check, { itself: true });
  },
);

When(
  'the host plays the check {string} of the project, the runner returning a contradictory exit',
  function (check: string) {
    // The host sees a failing process result even when Cucumber reported a completed successful run.
    const runner = (_call: number, start: typeof spawnSync) =>
      ((command: string, args: string[], options: SpawnSyncOptions) => {
        const ended = start(command, args, options);
        assert.equal(ended.status, 0);
        return { ...ended, status: 1 };
      }) as typeof spawnSync;
    playOn(this, check, { runner });
  },
);

Then(
  'an observed run with terminal {word}, exit {int}, signal {word}, stopped {word}, failed case {word} is {word}',
  function (
    terminal: string,
    code: number,
    signal: string,
    stopped: string,
    failed: string,
    verdict: string,
  ) {
    assert.equal(
      consistentRun(
        { code, stopped: stopped === 'yes', signal: signal === 'none' ? null : signal },
        terminal === 'missing' ? undefined : terminal === 'true',
        failed === 'yes',
      ),
      verdict === 'consistent',
    );
  },
);

Then(
  'the reader sees terminal {word} and {int} failed hooks in a message record with {word}',
  function (terminal: string, hooks: number, kind: string) {
    // Message shapes from the pinned @cucumber/messages 32.3.1 declarations.
    const start = { testRunStarted: { id: 'run' } };
    const finish = { testRunFinished: { testRunStartedId: 'run', success: true } };
    const stream = (...messages: object[]) =>
      messages.map((message) => JSON.stringify(message) + '\n').join('');
    const fixtures: Record<string, string> = {
      'complete-pass': stream(start, finish),
      'complete-fail': stream(start, { testRunFinished: { ...finish.testRunFinished, success: false } }),
      'no-start': stream(finish),
      'no-start-id': stream({ testRunStarted: {} }, { testRunFinished: { success: true } }),
      'empty-id': stream(
        { testRunStarted: { id: '' } },
        { testRunFinished: { testRunStartedId: '', success: true } },
      ),
      'two-starts': stream(start, start, finish),
      'no-finish': stream(start),
      'no-finish-id': stream(start, { testRunFinished: { success: true } }),
      'different-run': stream(start, { testRunFinished: { testRunStartedId: 'other', success: true } }),
      'two-finishes': stream(start, finish, finish),
      'nonboolean-success': stream(start, { testRunFinished: { testRunStartedId: 'run', success: 'true' } }),
      'torn-last-message': stream(start, finish) + '{"meta":',
      'event-after-finish': stream(start, finish, { meta: {} }),
      'successful-hook': stream(start, { testRunHookFinished: { result: { status: 'PASSED' } } }, finish),
      'failed-hook-no-detail': stream(start, { testRunHookFinished: { result: { status: 'FAILED' } } }),
    };
    const folder = project(this).scratch;
    const record = join(folder, 'messages.ndjson');
    writeFileSync(record, fixtures[kind]!);
    const read = readRecord(record, folder);
    assert.equal(read.success, terminal === 'missing' ? undefined : terminal === 'true');
    assert.deepEqual(read.hookFailures, hooks === 0 ? [] : ['FAILED']);
  },
);

const minutes = (count: number) => count * 60_000;

When(
  'the host verifies {string} with compilation taking {int} of {int} minutes',
  function (path: string, elapsed: number, budget: number) {
    let clock = 0;
    const timeouts: (number | undefined)[] = [];
    this.state['selectionTimeouts'] = timeouts;
    playOn(this, 'scenarios', {
      facts: { selectedFeatures: [path] },
      now: () => clock,
      compiled: () => (clock += minutes(elapsed)),
      leaves: minutes(budget),
      runner: (_call, start) =>
        ((command: string, args: string[], options: SpawnSyncOptions) => {
          timeouts.push(options.timeout);
          return start(command, args, options);
        }) as typeof spawnSync,
    });
  },
);

Then('each selected command of the project has {int} minute left', function (remaining: number) {
  assert.deepEqual(this.state['selectionTimeouts'], Array(3).fill(minutes(remaining)));
});

When(
  'the host plays the check {string} of the project, a copy taking {int} of the {int} minutes it has',
  function (check: string, taken: number, leaves: number) {
    // Read for the limit, then when the copy begins, then once it is made.
    let reads = 0;
    const now = () => ((reads += 1) > 2 ? minutes(taken) : 0);
    playOn(this, check, { leaves: minutes(leaves), now });
  },
);

When(
  'the host plays the check {string} of the project, the compiler taking {int} of the {int} minutes it has',
  function (check: string, taken: number, leaves: number) {
    let clock = 0;
    const compiled = () => (clock += minutes(taken));
    playOn(this, check, { leaves: minutes(leaves), now: () => clock, compiled });
  },
);

When(
  'the host plays the check {string} of the project, the shell command {string} taking the place of the {int}. compiler',
  function (check: string, command: string, call: number) {
    playOn(this, check, { compiler: { call, command } });
  },
);

When(
  'the host plays the check {string} of the project, the disk taking nothing more once the compiler has ended',
  function (check: string) {
    // The folder a program ran in is gone: a write in it fails, as on a full disk.
    const compiled = () => {
      for (const path of globSync(join(project(this).scratch, '*/run-*'))) rmSync(path, { recursive: true });
    };
    playOn(this, check, { compiled });
  },
);

/** When the last scenario the runner recorded began. */
const lastBegan = (scratch: string): number => {
  const [record] = globSync(join(scratch, '*/played-*/messages.ndjson'));
  const lines = readFileSync(record!, 'utf8').trimEnd().split('\n');
  const began = lines.flatMap((line) => JSON.parse(line).testCaseStarted ?? []).at(-1);
  return began.timestamp.seconds * 1000 + began.timestamp.nanos / 1_000_000;
};

When(
  'the host plays the check {string} of the project, its last scenario running as long as all that was before it, and {int} ms',
  function (check: string, more: number) {
    const began = Date.now();
    let clock = began;
    const runner = () =>
      ((command: string, args: string[], { cwd, env, stdio, killSignal, timeout }: SpawnSyncOptions) => {
        const ended = spawnSync(command, args, { cwd, env, stdio, killSignal, timeout });
        clock = 2 * lastBegan(project(this).scratch) - began + more;
        return ended;
      }) as unknown as typeof spawnSync;
    playOn(this, check, { now: () => clock, runner });
  },
);

When(
  'the host gives the check {string} of the project {string} for its facts',
  function (check: string, input: string) {
    playOn(this, check, { input });
  },
);

When('the host plays the check {string} of the project once no time is left', function (check: string) {
  playOn(this, check, { leaves: -1 });
});

When(
  'the host plays the check {string} of the project, the time gone when the runner starts for the {int}. time',
  function (check: string, call: number) {
    const late = ((command: string, args: string[], { cwd, env, stdio, killSignal }: SpawnSyncOptions) =>
      spawnSync(command, args, { cwd, env, stdio, killSignal, timeout: 1 })) as unknown as typeof spawnSync;
    playOn(this, check, { runner: (run, start) => (run >= call ? late : start) });
  },
);

When(
  'the host plays the check {string} of the project, having read another tree than the one of the worktree',
  function (check: string) {
    playOn(this, check, { facts: { tree: 'e'.repeat(40) } });
  },
);

When(
  'the host plays the check {string} of the project from the commit {string}',
  function (check: string, start: string) {
    playOn(this, check, { facts: { start } });
  },
);

const filled = (world: SandboxWorld, text: string) => {
  const { change } = project(world);
  return text.replaceAll('<start>', change!.start).replaceAll('<tree>', change!.tree);
};

Then('the check of the project exits with {int} and prints exactly:', function (code: number, text: string) {
  const { played } = project(this);
  assert.deepEqual(
    { code: played!.code, output: played!.output },
    { code, output: filled(this, text) + '\n' },
  );
});

Then(
  'the check of the project exits with {int} and prints, among its lines and in this order:',
  function (code: number, text: string) {
    const { played } = project(this);
    let from = 0;
    const lines = played!.output.split('\n');
    for (const wanted of filled(this, text).split('\n')) {
      const at = lines.indexOf(wanted, from);
      assert.notEqual(at, -1, `no line ${JSON.stringify(wanted)} after line ${from} of:\n${played!.output}`);
      from = at + 1;
    }
    assert.equal(played!.code, code);
  },
);

Then('one line the check of the project prints holds {string}', function (text: string) {
  const lines = project(this).played!.output.split('\n');
  assert.equal(lines.filter((line) => line.includes(text)).length, 1, project(this).played!.output);
});

Then(
  'one line the check of the project prints holds {string} and then {string}',
  function (first: string, last: string) {
    const { output } = project(this).played!;
    const ends = output.split('\n').flatMap((line) => line.split(first).slice(1));
    assert.equal(ends.length, 1, output);
    assert.ok(ends[0]!.includes(last), output);
  },
);

Then('no line the check of the project prints holds {string}', function (text: string) {
  assert.ok(!project(this).played!.output.includes(text), project(this).played!.output);
});

Then('what the check of the project prints holds {int} bytes', function (bytes: number) {
  assert.equal(Buffer.byteLength(project(this).played!.output), bytes);
});

Then('the check of the project left the worktree and the temporary folder as they were', function () {
  const { directory, change, scratch } = project(this);
  assert.deepEqual(readChange(directory, change!.start), change);
  assert.deepEqual(readdirSync(scratch), []);
  assert.equal(project(this).opened, 0);
});

Then('the check of the project compiled {int} tree(s)', function (trees: number) {
  assert.equal(project(this).compiled, trees);
});

Then('the check of the project started the runner {int} time(s)', function (times: number) {
  assert.equal(project(this).runs, times);
});

/** What the admission freezes of the program of the checks, and what a scenario makes of it before it starts. */
const FROZEN = ['change-check.mjs', 'src/change-check.ts', 'git-closed.json'];
const DAMAGED: Readonly<Record<string, (launcher: string) => void>> = {
  'that is whole': () => {},
  'that is whole, on an input it cannot read': () => {},
  'whose program is not there': (launcher) => rmSync(join(launcher, 'src/change-check.ts')),
  'whose program is cut': (launcher) => {
    // Cut inside the declaration even when Stryker has inserted code before it.
    const file = join(launcher, 'src/change-check.ts');
    const declaration = Buffer.from('export function playCheck(');
    const start = readFileSync(file).indexOf(declaration);
    assert.notEqual(start, -1, 'missing playCheck declaration');
    truncateSync(file, start + declaration.length);
  },
};

When(/^the host starts the entry of the checks from a launcher (.*)$/, function (damaged: string) {
  const p = project(this);
  const launcher = temporary(this);
  for (const file of FROZEN)
    write(launcher, file, readFileSync(join(ROOT, 'packages/sandbox', file), 'utf8'));
  DAMAGED[damaged]!(launcher);
  p.change = readChange(p.directory, gitInFixture(p.directory, ['rev-parse', 'HEAD']).trim());
  const facts = {
    ...p.change,
    deadline: Date.now() + 3_600_000,
    modules: join(ROOT, 'node_modules'),
    outputBytes: p.outputBytes,
  };
  const folder = openSync(launcher, 'r');
  p.entry = withInput(JSON.stringify(facts), (stdin) =>
    spawnSync(process.execPath, [join(launcher, 'change-check.mjs'), 'compile'], {
      cwd: p.directory,
      encoding: 'utf8',
      stdio: [damaged.endsWith('it cannot read') ? folder : stdin, 'pipe', 'pipe'],
    }),
  );
  closeSync(folder);
});

Then('the entry exits with {int} and prints first:', function (code: number, text: string) {
  const { status, stdout, stderr } = project(this).entry!;
  assert.deepEqual(
    [status, stderr, stdout.slice(0, text.length + 1)],
    [code, '', text + '\n'],
    stdout + stderr,
  );
});

Then('the entry says {string}', function (text: string) {
  assert.ok(project(this).entry!.stdout.includes(text), project(this).entry!.stdout);
});

Then('the checks of a change are', function (table: DataTable) {
  assert.deepEqual(changeChecks(), table.raw().flat());
});
