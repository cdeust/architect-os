import assert from 'node:assert/strict';
import fs, {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mock } from 'node:test';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { runEntry } from '../fresh-entry.js';
import { publishStepIntake } from '../../src/step-intake.js';
import { runStepNext, stepNextDependencies } from '../../src/step-next-tool.js';
import { sha256 } from '../../src/step-record.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';
import {
  adoptStepFolder,
  playedStep,
  startingCommit,
  stepChange,
  stepsPrepared,
  stepStderr,
} from './step-tool.js';

interface Next {
  /** The folders the placeholders name. */
  places: Record<'published' | 'retained' | 'intake' | 'checkout' | 'taken', string>;
  env: NodeJS.ProcessEnv;
  code?: number;
  stdout: string;
  stderr: string;
}

const next = (world: SandboxWorld) => stored<Next>(world, 'step next');
const runtime = (world: SandboxWorld) =>
  stored<{ root: string; run: string; env: NodeJS.ProcessEnv }>(world, 'runtime fixture');

const fresh = (world: SandboxWorld, prefix: string): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const here = (n: Next, text: string): string =>
  text.replace(
    /<(published|retained|intake|checkout|taken)>/g,
    (_, place: keyof Next['places']) => n.places[place],
  );

/** A private directory of the host: created if it is missing, mode 0700 whatever the umask. */
const privateDir = (path: string) => {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  chmodSync(path, 0o700);
};

When('the host keeps what the step {string} left, under the admitted root', function (name: string) {
  const { published, retained } = playedStep(this);
  const { root, run, env } = runtime(this);
  const worktree = fresh(this, 'aos-next-wt-');
  const folder = join(worktree, 'steps', name);
  mkdirSync(folder, { recursive: true });
  for (const [file, text] of Object.entries(published.get(name)!)) writeFileSync(join(folder, file), text);
  // What reserveStepOutputs creates: state/steps/<run>/<name>, private, each file 0600.
  const kept = join(root, 'state', 'steps', run.split('/').at(-1)!, name);
  privateDir(kept);
  for (const file of readdirSync(retained))
    writeFileSync(join(kept, file), readFileSync(join(retained, file)), { mode: 0o600 });
  const checkout = fresh(this, 'aos-next-checkout-');
  writeFileSync(join(checkout, '.git'), 'gitdir: /elsewhere\n');
  const taken = fresh(this, 'aos-next-taken-');
  mkdirSync(join(taken, 'demo-2'));
  this.state['step next'] = {
    places: { published: folder, retained: kept, intake: fresh(this, 'aos-next-intake-'), checkout, taken },
    env,
    stdout: '',
    stderr: '',
  } satisfies Next;
});

When('I run step:next with {string}', function (args: string) {
  const n = next(this);
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  stdout.on('data', (chunk: Buffer) => (n.stdout += chunk.toString()));
  stderr.on('data', (chunk: Buffer) => (n.stderr += chunk.toString()));
  const argv = ['node', 'step-next.ts', ...(args === '' ? [] : here(n, args).split(' '))];
  n.code = runStepNext(stepNextDependencies({ argv, env: n.env, stdout, stderr }));
});

Then('step:next exits with 0 and its stderr is empty', function () {
  const n = next(this);
  assert.equal(n.stderr, '');
  assert.equal(n.code, 0);
});

Then('step:next prints the line:', function (line: string) {
  const n = next(this);
  assert.equal(n.stdout, `${here(n, line)}\n`);
});

Then('step:next refuses with {string}', function (reason: string) {
  const n = next(this);
  assert.equal(n.stderr, `architect-os step:next: ${reason}\n`);
  assert.equal(n.code, 2);
  assert.equal(n.stdout, '');
  assert.deepEqual(readdirSync(n.places.intake), []);
});

Then('the folder {string} is private to the host and holds {string}', function (path: string, files: string) {
  const folder = here(next(this), path);
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.equal(readdirSync(folder).sort().join(' '), files);
});

Then('the next brief in {string} holds the line:', function (path: string, line: string) {
  const brief = readFileSync(join(here(next(this), path), 'brief.md'), 'utf8');
  assert.ok(brief.split('\n').includes(line), brief);
});

Then('the next brief in {string} starts with a byte order mark', function (path: string) {
  const bytes = readFileSync(join(here(next(this), path), 'brief.md'));
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
});

/** The next pass starts from the commit of the pass before it, which holds what each pass published. */
Given('the step folder is now {string}', function (path: string) {
  const committed = new Map(startingCommit(this).files);
  for (const [name, files] of playedStep(this).published)
    for (const [file, text] of Object.entries(files)) committed.set(`steps/${name}/${file}`, text);
  const folder = here(next(this), path);
  const { pass } = JSON.parse(readFileSync(join(folder, 'step.json'), 'utf8')) as {
    pass: { number: number };
  };
  const commit = String(pass.number).repeat(40);
  adoptStepFolder(this, folder, fresh(this, 'aos-next-pass-'), commit, committed);
});

Given('the commit the pass starts from holds {string} for {string}', function (text: string, path: string) {
  const { files } = startingCommit(this);
  const before = files.get(path);
  assert.ok(before !== undefined, path);
  if (text === 'nothing') files.delete(path);
  else files.set(path, before + (text === 'one more line' ? '\n' : assert.fail(text)));
});

Then(
  'the change was read once, from the commit {string}, and the pass started from {string}',
  function (first: string, its: string) {
    assert.deepEqual(
      stepChange(this).change.reads.map(({ change }) => change.start),
      [first.repeat(40)],
    );
    assert.equal(startingCommit(this).fingerprint, its.repeat(40));
  },
);

Then('the step is refused with {string} before its folder is prepared', function (code: string) {
  assert.equal(stepStderr(this), `architect-os step: ${code}\n`);
  assert.equal(stepsPrepared(this), false);
});

Then(
  'the published step.json of {string} names the pass {int} after {string} and the hash of its record',
  function (name: string, pass: number, after: string) {
    const { published } = playedStep(this);
    const step = JSON.parse(published.get(name)!['step.json']!) as { pass: unknown };
    const record = readFileSync(join(next(this).places.published, 'record.json'), 'utf8');
    assert.deepEqual(step.pass, { number: pass, after, record_sha256: sha256(record) });
  },
);

const RETAINED: Record<string, (n: Next, world: SandboxWorld) => void> = {
  'the same files in a folder of the intake': (n, world) => {
    const copy = join(fresh(world, 'aos-next-copy-'), 'rAb9cX4', 'demo');
    cpSync(n.places.retained, copy, { recursive: true });
    n.places.retained = copy;
  },
  'the folder of another step name': (n) => {
    const other = join(n.places.retained, '..', 'other');
    renameSync(n.places.retained, other);
    n.places.retained = realpathSync(other);
  },
  'a folder readable by the group': (n) => chmodSync(n.places.retained, 0o750),
  'a link to the retained folder': (n) => {
    const link = join(n.places.retained, '..', '..', 'rLinked', 'demo');
    privateDir(join(link, '..'));
    symlinkSync(n.places.retained, link);
    n.places.retained = join(realpathSync(join(link, '..')), 'demo');
  },
  // The root is still named: only the binding of the run is wrong.
  'a run that is not admitted': (n) => (n.env = { ...n.env, ARCHITECT_OS_ADMISSION_BINDING: '0:0:e30' }),
  'a verdict readable by the group': (n) =>
    chmodSync(join(n.places.retained, 'review.quality.verdict.json'), 0o640),
  'a verdict that is not JSON': (n) =>
    writeFileSync(join(n.places.retained, 'review.quality.verdict.json'), '{'),
  'a verdict that is a directory': (n) => {
    const verdict = join(n.places.retained, 'review.quality.verdict.json');
    rmSync(verdict);
    mkdirSync(verdict, { mode: 0o700 });
  },
  'a verdict removed': (n) => rmSync(join(n.places.retained, 'review.quality.verdict.json')),
  'a check output readable by the group': (n) => chmodSync(join(n.places.retained, 'check.lint.json'), 0o640),
};

When('the retained folder is changed to {}', function (change: string) {
  RETAINED[change]!(next(this), this);
});

/** The record of the published folder, its brief hashed as `text`. */
function rehash(folder: string, text: string): void {
  const record = JSON.parse(readFileSync(join(folder, 'record.json'), 'utf8')) as {
    inputs: Record<string, string>;
  };
  record.inputs['brief.md'] = sha256(text);
  writeFileSync(join(folder, 'record.json'), JSON.stringify(record));
}

const PUBLISHED: Record<string, (folder: string, world: SandboxWorld) => void> = {
  // The record hashes what a lenient decoder would read: only the refusal of ill-formed UTF-8 refuses this brief.
  'a brief that is not UTF-8, recorded with its replacement characters': (folder) => {
    const bytes = Buffer.from([0xff, 0x0a]);
    writeFileSync(join(folder, 'brief.md'), bytes);
    rehash(folder, new TextDecoder('utf-8').decode(bytes));
  },
  'a brief that is a link': (folder, world) => {
    const elsewhere = join(fresh(world, 'aos-next-link-'), 'brief.md');
    cpSync(join(folder, 'brief.md'), elsewhere);
    rmSync(join(folder, 'brief.md'));
    symlinkSync(elsewhere, join(folder, 'brief.md'));
  },
  'a brief removed': (folder) => rmSync(join(folder, 'brief.md')),
  'a record removed': (folder) => rmSync(join(folder, 'record.json')),
  'a record that is not UTF-8': (folder) =>
    writeFileSync(join(folder, 'record.json'), Buffer.from([0xff, 0x0a])),
  'a brief with a byte order mark, recorded as such': (folder) => {
    const brief = `\ufeff${readFileSync(join(folder, 'brief.md'), 'utf8')}`;
    writeFileSync(join(folder, 'brief.md'), brief);
    rehash(folder, brief);
  },
};

When('the published folder is changed to {}', function (change: string) {
  PUBLISHED[change]!(next(this).places.published, this);
});

// The intake publisher, shared by Plan and step:next (src/step-intake.ts).

Then(
  'the intake publisher claims its folder with mode 0700 and writes each file with the flag wx',
  function () {
    const folder = join(fresh(this, 'aos-intake-'), 'demo-2');
    const write = mock.method(fs, 'writeFileSync');
    const mkdir = mock.method(fs, 'mkdirSync');
    syncBuiltinESMExports();
    try {
      publishStepIntake(folder, 'demo-2', { 'brief.md': 'b', 'step.json': '{}' }, 'STEP_NEXT');
      assert.deepEqual(mkdir.mock.calls[0]?.arguments, [folder, { mode: 0o700 }]);
      assert.deepEqual(
        write.mock.calls.map((call) => call.arguments),
        [
          [join(folder, 'brief.md'), 'b', { flag: 'wx' }],
          [join(folder, 'step.json'), '{}', { flag: 'wx' }],
        ],
      );
    } finally {
      write.mock.restore();
      mkdir.mock.restore();
      syncBuiltinESMExports();
    }
    assert.equal(readFileSync(join(folder, 'step.json'), 'utf8'), '{}');
  },
);

When('the intake publisher writes {string} with a file it cannot create', function (name: string) {
  const parent = fresh(this, 'aos-intake-');
  this.state['intake'] = { parent, name };
  try {
    publishStepIntake(join(parent, name), name, { 'brief.md': 'b', 'absent/step.json': '{}' }, 'STEP_NEXT');
    this.state['intake failure'] = 'none';
  } catch (error) {
    this.state['intake failure'] = (error as NodeJS.ErrnoException).code;
  }
});

Then('the intake publisher failed and left no folder {string}', function (name: string) {
  const { parent } = stored<{ parent: string }>(this, 'intake');
  assert.equal(stored<string>(this, 'intake failure'), 'ENOENT');
  assert.equal(existsSync(join(parent, name)), false);
});

const DESTINATIONS: Record<string, (world: SandboxWorld) => string> = {
  'a relative path': () => 'intake/demo-2',
  'a folder named "other"': (world) => join(fresh(world, 'aos-intake-'), 'other'),
  'a folder of a primary checkout': (world) => {
    const checkout = fresh(world, 'aos-intake-primary-');
    mkdirSync(join(checkout, '.git'));
    return join(checkout, 'demo-2');
  },
  'a folder two levels below a linked worktree': (world) => {
    const worktree = fresh(world, 'aos-intake-linked-');
    writeFileSync(join(worktree, '.git'), 'gitdir: /elsewhere\n');
    mkdirSync(join(worktree, 'a', 'b'), { recursive: true });
    return join(worktree, 'a', 'b', 'demo-2');
  },
};

When('the intake publisher writes the step {string} to {}', function (name: string, destination: string) {
  const folder = DESTINATIONS[destination]!(this);
  try {
    publishStepIntake(folder, name, { 'step.json': '{}' }, 'PLAN');
    this.state['intake refusal'] = 'none';
  } catch (error) {
    this.state['intake refusal'] = (error as Error).message;
  }
  this.state['intake folder'] = folder;
});

Then('the intake publisher refused with {string}', function (code: string) {
  assert.equal(stored<string>(this, 'intake refusal'), code);
  assert.equal(existsSync(stored<string>(this, 'intake folder')), false);
});

Then('the entry of step:next, run without arguments, refuses with its usage', async function () {
  assert.deepEqual(await runEntry(new URL('../../src/step-next.ts', import.meta.url), []), {
    code: 2,
    err: 'architect-os step:next: usage: step:next <steps/<name> folder> <state/steps/<run>/<name> folder> <next folder>\n',
  });
});

When(
  'the kept output of the check {string} names a file under the admitted root and one under the home folder',
  function (name: string) {
    const file = join(next(this).places.retained, `check.${name}.json`);
    const report = JSON.parse(readFileSync(file, 'utf8')) as { output: string };
    report.output = `${runtime(this).root}/run/a.log ${userInfo().homedir}/.npmrc`;
    writeFileSync(file, JSON.stringify(report));
  },
);

When('the kept output of the check {string} holds a GitHub token', function (name: string) {
  const file = join(next(this).places.retained, `check.${name}.json`);
  const report = JSON.parse(readFileSync(file, 'utf8')) as { output: string };
  report.output = `GH_TOKEN=ghp_${'a'.repeat(36)}`;
  writeFileSync(file, JSON.stringify(report));
});
