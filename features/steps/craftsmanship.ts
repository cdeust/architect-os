import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Given, ROOT, Then, When, stored } from './helpers.js';
import {
  COPY,
  EXTENDED,
  PINNED,
  SETTINGS,
  configurationRefusals,
  extendedRefusals,
  pinRefusals,
} from '../support/craftsmanship.js';
import type { ArchitectWorld } from '../support/world.js';

// The scenarios of features/repository/craftsmanship.feature: the pin of the copied checker, the configuration, the
// runner in a repository of its own, and the committed tree.

const GIT_ENV = { PATH: process.env['PATH'], GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };

/** A run of the runner: its exit code and its two outputs. */
interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
}

// ── The pin ──────────────────────────────────────────────────────────────

interface PinCopy {
  text: string;
  files: Map<string, Buffer | null>;
}

Given('the committed pin of the craftsmanship checker', function () {
  const files = new Map(
    PINNED.map((path): [string, Buffer | null] => [path, readFileSync(join(ROOT, COPY, path))]),
  );
  this.state['pin'] = { text: readFileSync(join(ROOT, COPY, 'pin.json'), 'utf8'), files } satisfies PinCopy;
});

When('one byte of the copied file {string} is changed', function (path: string) {
  const copy = stored<PinCopy>(this, 'pin');
  const bytes = Buffer.from(copy.files.get(path) as Buffer);
  bytes[0] = (bytes[0] as number) ^ 1;
  copy.files.set(path, bytes);
});

When('the copied file {string} is absent', function (path: string) {
  stored<PinCopy>(this, 'pin').files.set(path, null);
});

When('the field {string} of the pin is set to {string}', function (field: string, value: string) {
  const copy = stored<PinCopy>(this, 'pin');
  const pin = JSON.parse(copy.text) as Record<string, unknown>;
  const keys = field.split('.');
  const last = keys.pop() as string;
  const parent = keys.reduce((object, key) => object[key] as Record<string, unknown>, pin);
  parent[last] = value;
  copy.text = JSON.stringify(pin);
});

When('the pin is cut after its first {int} characters', function (length: number) {
  const copy = stored<PinCopy>(this, 'pin');
  copy.text = copy.text.slice(0, length);
});

function refusalsOfPin(world: ArchitectWorld): string[] {
  const copy = stored<PinCopy>(world, 'pin');
  return pinRefusals(copy.text, (path) => copy.files.get(path) ?? null);
}

Then('the craftsmanship pin is accepted', function () {
  assert.deepEqual(refusalsOfPin(this), []);
});

Then('the craftsmanship pin is refused: {string}', function (refusal: string) {
  assert.deepEqual(refusalsOfPin(this), [refusal]);
});

/** The files that run the gate, the copy and its pin aside: the runner, the command, the job and the configuration. */
const RUNNERS = [
  'tools/test-gate/craftsmanship.sh',
  'tools/test-gate/src/craftsmanship.ts',
  'tools/test-gate/src/domain/craftsmanship.ts',
  'tools/test-gate/src/infrastructure/craftsmanship.ts',
  '.craftsmanship.conf',
  'package.json',
  '.github/workflows/gate-run.yml',
];

Then('no file that runs the craftsmanship gate names {string}', function (name: string) {
  const naming = RUNNERS.filter((path) => readFileSync(join(ROOT, path), 'utf8').includes(name));
  assert.deepEqual(naming, []);
});

// ── The configuration ────────────────────────────────────────────────────

const CONFIGURATION = '.craftsmanship.conf';

Then('the committed .craftsmanship.conf is accepted', function () {
  assert.deepEqual(configurationRefusals(readFileSync(join(ROOT, CONFIGURATION), 'utf8')), []);
});

Then(
  'the committed .craftsmanship.conf, sourced by bash, sets each setting of the gate to its value',
  function () {
    const names = Object.keys(SETTINGS);
    const script = `set -eu; source ./${CONFIGURATION}; printf '%s\\0' ${names.map((name) => `"$${name}"`).join(' ')}`;
    const values = execFileSync('bash', ['-c', script], {
      cwd: ROOT,
      env: { PATH: process.env['PATH'] },
      encoding: 'utf8',
    })
      .split('\0')
      .slice(0, -1);
    const expected = names.map((name) => (SETTINGS[name] as string).replace(/^'(.*)'$/, '$1'));
    assert.deepEqual(values, expected);
  },
);

Then(
  'each list of extensions of the configuration starts with the default of the pinned checker',
  function () {
    assert.equal(EXTENDED.length, 2);
    assert.deepEqual(
      extendedRefusals(readFileSync(join(ROOT, COPY, 'craftsmanship-checker.sh'), 'utf8')),
      [],
    );
  },
);

Then(
  'no file git tracks with the extension {string} holds {string}',
  function (extension: string, text: string) {
    const tracked = execFileSync('git', ['ls-files', '-z', `*${extension}`], {
      cwd: ROOT,
      env: GIT_ENV,
      encoding: 'utf8',
    })
      .split('\0')
      .filter((path) => path !== '');
    assert.ok(tracked.length > 0, `no tracked file ends with ${extension}`);
    const holding = tracked.filter((path) =>
      readFileSync(join(ROOT, path), 'utf8').toLowerCase().includes(text),
    );
    assert.deepEqual(holding, []);
  },
);

Given('the committed .craftsmanship.conf', function () {
  this.state['configuration'] = readFileSync(join(ROOT, CONFIGURATION), 'utf8');
});

When(
  'its line starting with {string} is replaced by {string}',
  function (start: string, replacement: string) {
    const lines = stored<string>(this, 'configuration').split('\n');
    const at = lines.flatMap((line, index) => (line.startsWith(start) ? [index] : []));
    assert.equal(at.length, 1, `lines starting with ${start}`);
    if (replacement === '') lines.splice(at[0] as number, 1);
    else lines[at[0] as number] = replacement;
    this.state['configuration'] = lines.join('\n');
  },
);

/** The refusals of the copy, in their order, joined by "; ". */
Then('the .craftsmanship.conf is refused: {string}', function (refusal: string) {
  assert.equal(configurationRefusals(stored<string>(this, 'configuration')).join('; '), refusal);
});

// ── The runner, in a repository of its own ───────────────────────────────

/** The gate as committed, copied untracked into the repository of the scenario: only the fixtures are tracked. */
const GATE = [CONFIGURATION, 'tools/test-gate/craftsmanship.sh', COPY];

Given('a repository holding the committed craftsmanship gate', function () {
  const root = mkdtempSync(join(tmpdir(), 'craftsmanship-'));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: root, env: GIT_ENV });
  for (const path of GATE) cpSync(join(ROOT, path), join(root, path), { recursive: true });
  this.state['craftRoot'] = root;
});

function write(world: ArchitectWorld, path: string, text: string): void {
  const full = join(stored<string>(world, 'craftRoot'), path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

function track(world: ArchitectWorld, path: string): void {
  execFileSync('git', ['add', '--', path], { cwd: stored<string>(world, 'craftRoot'), env: GIT_ENV });
}

/** A text of `count` lines, each a declaration of TypeScript, valid in every kind of file the scenarios name. */
function lines(count: number): string {
  return Array.from({ length: count }, (_, index) => `export const v${index} = ${index};\n`).join('');
}

/** A function of TypeScript whose body spans `length` lines, from its opening line to its closing brace. */
function fn(name: string, length: number, opening = `export function ${name}(): void {`): string {
  const body = Array.from({ length: length - 1 }, (_, index) => `  const v${index} = ${index};\n`).join('');
  return `${opening}\n${body}}\n`;
}

Given('the craftsmanship repository commits {string} of {int} lines', function (path: string, count: number) {
  write(this, path, lines(count));
  track(this, path);
});

Given(
  'the craftsmanship repository holds the untracked {string} of {int} lines',
  function (path: string, count: number) {
    write(this, path, lines(count));
  },
);

Given(
  'the craftsmanship repository commits a TypeScript file with functions of 50 and 61 lines',
  function () {
    write(this, 'functions.ts', fn('within', 50) + fn('beyond', 61));
    track(this, 'functions.ts');
  },
);

Given(
  'the craftsmanship repository commits {string} whose function of 61 lines opens on a line cut inside a character',
  function (path: string) {
    // The snippet of a finding is the first 80 bytes of its line: here they end on the first byte of é.
    const head = 'export function cut(): void { // ';
    const opening = `${head}${'x'.repeat(79 - head.length)}é`;
    assert.equal(Buffer.from(opening).subarray(0, 80).at(-1), 0xc3);
    write(this, path, fn('cut', 61, opening));
    track(this, path);
  },
);

function runGate(world: ArchitectWorld, list: string, env: Record<string, string>): void {
  const root = stored<string>(world, 'craftRoot');
  const listPath = join(root, '..', `${root.split('/').at(-1)}.list`);
  world.cleanups.push(() => rmSync(listPath, { force: true }));
  writeFileSync(listPath, list);
  const result = spawnSync('bash', [join(root, 'tools/test-gate/craftsmanship.sh'), listPath], {
    cwd: root,
    env: { PATH: process.env['PATH'], ...env },
    encoding: 'utf8',
  });
  world.state['craftRun'] = {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  } satisfies Run;
}

/** The list of the files of a change: each path ended by a NUL, as `npm run craftsmanship` writes it. */
function listOf(files: string): string {
  return files === ''
    ? ''
    : files
        .split(',')
        .map((path) => `${path.trim()}\0`)
        .join('');
}

When('the craftsmanship gate runs on the files {string}', function (files: string) {
  runGate(this, listOf(files), {});
});

When(
  'the craftsmanship gate runs on the files {string} with the environment {string}',
  function (files: string, assignment: string) {
    const [name, ...value] = assignment.split('=');
    runGate(this, listOf(files), { [name as string]: value.join('=') });
  },
);

When('the craftsmanship gate runs on a list that ends inside the path {string}', function (path: string) {
  runGate(this, path, {});
});

Then('the craftsmanship gate exits with {int}', function (status: number) {
  const run = stored<Run>(this, 'craftRun');
  assert.equal(run.status, status, run.stdout + run.stderr);
});

/** The counts of the last summary of the checker: each run of the runner prints one per pass. */
function counts(stdout: string): { errors: number; warnings: number } {
  const errors = [...stdout.matchAll(/^Errors: +(\d+)/gm)].map((match) => Number(match[1]));
  const warnings = [...stdout.matchAll(/^Warnings: +(\d+)/gm)].map((match) => Number(match[1]));
  return { errors: Math.max(0, ...errors), warnings: Math.max(0, ...warnings) };
}

Then('its report holds {int} error\\(s) and {int} warning\\(s)', function (errors: number, warnings: number) {
  const run = stored<Run>(this, 'craftRun');
  assert.deepEqual(counts(run.stdout), { errors, warnings }, run.stdout);
});

Then('its error output is {string}', function (text: string) {
  assert.equal(stored<Run>(this, 'craftRun').stderr, `${text}\n`);
});

// ── The committed tree ───────────────────────────────────────────────────

When('the craftsmanship gate runs on the committed tree', { timeout: 900_000 }, function () {
  const result = spawnSync('bash', [join(ROOT, 'tools/test-gate/craftsmanship.sh'), '/dev/null'], {
    cwd: ROOT,
    env: { PATH: process.env['PATH'] },
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  this.state['craftRun'] = {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  } satisfies Run;
});

Then('the committed tree has no blocking violation of the craftsmanship rules', function () {
  const run = stored<Run>(this, 'craftRun');
  assert.ok(existsSync(join(ROOT, CONFIGURATION)));
  const blocking = run.stdout.split('\n').filter((line) => line.includes('(error)'));
  assert.deepEqual({ status: run.status, blocking }, { status: 0, blocking: [] });
});
