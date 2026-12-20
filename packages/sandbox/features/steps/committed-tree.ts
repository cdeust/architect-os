import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  committedSteps,
  committedTree,
  type CommittedEntry,
  type CommittedStep,
  type CommittedTree,
} from '../../src/committed-tree.js';
import { gitBytesInFixture } from '../git-fixture.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';
import { fixtureGit } from './pass-repository.js';

/** The bytes of a batch answer's header line: a blob that a reader by lines would take for the next object. */
const HEADER = `${'0'.repeat(40)} blob 5\n`;

const repository = (world: SandboxWorld): string => stored<string>(world, 'committedRepository');

/**
 * A repository whose one commit holds the items, each `path` or `path:kind`: an ordinary file whose text is its path
 * and a newline; `x` the same, executable; `link` a symbolic link to `target`; `submodule` a recorded repository;
 * `empty` an empty file; `header` the bytes of a batch header line; `ff` the one byte 0xff.
 */
Given('a throwaway repository whose commit holds {string}', function (items: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-committed-')));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  fixtureGit(root, 'init', '-q');
  const submodules: string[] = [];
  for (const item of items.split(' ')) {
    const [path, kind] = item.split(':') as [string, string | undefined];
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    if (kind === 'link') symlinkSync('target', file);
    else if (kind === 'submodule') submodules.push(path);
    else if (kind === 'empty') writeFileSync(file, '');
    else if (kind === 'header') writeFileSync(file, HEADER);
    else if (kind === 'ff') writeFileSync(file, Buffer.from([0xff]));
    else writeFileSync(file, `${path}\n`);
    if (kind === 'x') chmodSync(file, 0o755);
  }
  fixtureGit(root, 'add', '-A');
  // A recorded repository whose commit this one does not hold: the index entry alone, as git records it.
  for (const path of submodules)
    fixtureGit(root, 'update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},${path}`);
  fixtureGit(root, 'commit', '-q', '-m', 'committed');
  this.state['committedRepository'] = root;
});

Given('the throwaway repository then has {string}', function (after: string) {
  const root = repository(this);
  const [change, path] = after.split(' ') as [string, string];
  if (after === 'nothing else') return;
  if (after === 'no repository') rmSync(join(root, '.git'), { recursive: true });
  else if (after === 'no commit') {
    rmSync(join(root, '.git'), { recursive: true });
    fixtureGit(root, 'init', '-q');
  } else if (change === 'changed') writeFileSync(join(root, path), 'changed on the disk\n');
  else if (change === 'removed') rmSync(join(root, path));
  else if (change === 'untracked') writeFileSync(join(root, path), 'untracked\n');
  else if (change === 'staged') {
    writeFileSync(join(root, path), 'staged\n');
    fixtureGit(root, 'add', path);
  } else assert.fail(after);
});

When('the commit is read in {string} for {string}', function (root: string, paths: string) {
  const directory = join(repository(this), root);
  this.state['committedDirectory'] = directory;
  this.state['committedTree'] = committedTree(directory, paths.split(' '));
});

/** An entry as the scenario writes it: `path file size` for an ordinary file, `path other` for anything else. */
const shown = ({ path, regular, size }: CommittedEntry): string =>
  regular ? `${path} file ${size}` : `${path} other`;

Then('the commit gives {string}, each file with the bytes git shows of it', function (expected: string) {
  const tree = stored<CommittedTree>(this, 'committedTree');
  const directory = stored<string>(this, 'committedDirectory');
  assert.equal(tree.entries.map(shown).join(', '), expected);
  const files = tree.entries.filter(({ regular }) => regular);
  assert.deepEqual(
    tree.bytes(files),
    files.map(({ path }) => gitBytesInFixture(directory, ['show', `HEAD:./${path}`])),
  );
});

When(
  'the commit is read in {string} for {string}, and the bytes of {}',
  function (root: string, paths: string, asked: string) {
    const directory = join(repository(this), root);
    try {
      const tree = committedTree(directory, paths.split(' '));
      const object = (id: string): CommittedEntry[] => [
        { path: 'd', mode: '100644', regular: true, size: 0, object: id },
      ];
      const chosen: Record<string, () => readonly CommittedEntry[]> = {
        'its entries': () => tree.entries,
        'an absent object': () => object('f'.repeat(40)),
        'the tree of d': () => object(fixtureGit(directory, 'rev-parse', 'HEAD:d')),
      };
      tree.bytes(chosen[asked]!());
      this.state['committedFailure'] = 'nothing';
    } catch (error) {
      this.state['committedFailure'] = (error as Error).message;
      this.state['committedCause'] = String((error as Error).cause);
    }
  },
);

Then('the reading of the commit fails with {string}', function (expected: string) {
  assert.equal(stored<string>(this, 'committedFailure'), expected);
});

Then('git said {string} on its error output', function (said: string) {
  assert.match(stored<string>(this, 'committedCause'), new RegExp('^fatal: ' + said));
});

/** The tree of the whole commit, whose `bytes` records the paths of each batch it is asked for. */
function spiedTree(world: SandboxWorld): { tree: CommittedTree; batches: string[][] } {
  const real = committedTree(repository(world), ['.']);
  const batches: string[][] = [];
  const tree: CommittedTree = {
    entries: real.entries,
    bytes: (entries) => {
      batches.push(entries.map(({ path }) => path));
      return real.bytes(entries);
    },
  };
  return { tree, batches };
}

When('the step folders of its commit are read', function () {
  const { tree, batches } = spiedTree(this);
  this.state['committedSteps'] = committedSteps(tree);
  this.state['committedBatches'] = batches;
});

Then(
  'the step folders are {string}, read in one batch of {string}, each text the one git shows',
  function (folders: string, read: string) {
    const root = repository(this);
    const steps = stored<CommittedStep[]>(this, 'committedSteps');
    const leaves = (step: CommittedStep) =>
      [step.step === undefined ? '' : ' step', step.record === undefined ? '' : ' record'].join('');
    assert.equal(steps.map((step) => `${step.name}${leaves(step)}`).join('; '), folders);
    assert.deepEqual(stored<string[][]>(this, 'committedBatches'), [read.split(' ')]);
    for (const { name, step, record } of steps) {
      for (const [leaf, text] of [
        ['step.json', step],
        ['record.json', record],
      ] as const) {
        if (text !== undefined)
          assert.equal(text, gitBytesInFixture(root, ['show', `HEAD:steps/${name}/${leaf}`]).toString());
      }
    }
  },
);

Then('reading the step folders of its commit fails on a text that is not UTF-8', function () {
  const { tree } = spiedTree(this);
  assert.throws(() => committedSteps(tree), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' });
});
