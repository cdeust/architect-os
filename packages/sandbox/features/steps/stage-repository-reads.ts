// What the stage repository reads, on both adapters (stage-commit.feature): the changes of a commit, the commits that
// name texts, a path of a tree, a detached head; and the temporary directory the commit of a gate leaves as it found it.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Stage } from '../../src/stage-commit.js';
import { commitGate, scene, text } from './stage-commit.js';
import { Then, When, type SandboxWorld } from './helpers.js';

Then('the changes of its head are {string}', function (this: SandboxWorld, changes: string) {
  const { driver } = scene(this);
  const read = driver.repository.changes(driver.head());
  assert.equal(read.map(({ path, mode, status }) => `${path} ${mode} ${status}`).join(', '), changes);
});

Then(
  // The texts are separated by `; `; none, for an empty string.
  'the commits of its head naming {string} are {string}',
  function (this: SandboxWorld, naming: string, subjects: string) {
    const { driver } = scene(this);
    const texts = naming === '' ? [] : naming.split('; ');
    const found = driver.repository.commitsNaming(driver.head(), texts);
    assert.equal(found.map(({ subject }) => subject).join(', '), subjects);
  },
);

Then('reading {string} at its head gives nothing', function (this: SandboxWorld, path: string) {
  const { driver } = scene(this);
  assert.equal(driver.repository.read(driver.head(), path), undefined);
});

Then(
  'reading {string} at its head gives the mode {string} and {string}',
  function (this: SandboxWorld, path: string, mode: string, content: string) {
    const { driver } = scene(this);
    const read = driver.repository.read(driver.head(), path);
    assert.deepEqual(read && { mode: read.mode, text: Buffer.from(read.bytes).toString('utf8') }, {
      mode,
      text: text(content),
    });
  },
);

Then(
  'the parents of the commits of its head naming {string} number {string}',
  function (this: SandboxWorld, naming: string, counts: string) {
    const { driver } = scene(this);
    const found = driver.repository.commitsNaming(driver.head(), [naming]);
    assert.equal(found.map(({ parents }) => parents.length).join(', '), counts);
  },
);

Then('once detached, its head names no branch and the commit it was on', function (this: SandboxWorld) {
  const { driver } = scene(this);
  const commit = driver.head();
  driver.detach();
  assert.deepEqual(driver.repository.head(), { branch: undefined, commit });
});

When(
  'the host commits the gate {string} of the series {string} with {string} under a temporary directory of its own',
  function (this: SandboxWorld, stage: string, series: string, content: string) {
    // The temporary directory of the process is a folder of its own inside a folder of the scenario: what the commit
    // made and left there, or beside it, is seen.
    const parent = realpathSync(mkdtempSync(join(tmpdir(), 'aos-stage-tmp-')));
    this.cleanups.push(() => rmSync(parent, { recursive: true, force: true }));
    const own = join(parent, 'tmp');
    mkdirSync(own);
    const held = process.env['TMPDIR'];
    process.env['TMPDIR'] = own;
    try {
      commitGate(this, stage as Stage, series, text(content));
    } finally {
      if (held === undefined) delete process.env['TMPDIR'];
      else process.env['TMPDIR'] = held;
    }
    this.state['stageTemporary'] = { parent, own };
  },
);

Then('the temporary directory of the commit holds what it held before', function (this: SandboxWorld) {
  const { parent, own } = this.state['stageTemporary'] as { parent: string; own: string };
  assert.equal(scene(this).refusal, undefined, String(scene(this).refusal));
  assert.deepEqual([readdirSync(parent), readdirSync(own)], [['tmp'], []]);
});
