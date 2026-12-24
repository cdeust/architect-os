import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { InMemoryPassRepository } from '../../src/in-memory-pass-repository.js';
import type { PassRepository } from '../../src/pass-commit.js';
import { gitPassRepository } from '../../src/pass-repository.js';
import { writeTreeFingerprint, type TreeFingerprint } from '../../src/tree-fingerprint.js';
import { gitInFixture } from '../git-fixture.js';
import { ownTemporaryDirectory } from './child-input.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';

/**
 * What a scenario of the contract does to the repository besides the port: write and remove files of the working tree,
 * detach the head, take the snapshot (the fingerprint), and read back a commit and the index.
 */
interface Driver {
  readonly repository: PassRepository;
  write(path: string, text: string): void;
  /** A symbolic link at `path`, whose text is `target`. */
  link(path: string, target: string): void;
  /** A file at `path` that holds `text` and that its owner may run. */
  executable(path: string, text: string): void;
  remove(path: string): void;
  detach(): void;
  snapshot(): TreeFingerprint;
  /** The parents, tree, message and committer date of a commit. */
  describe(commit: string): { parents: string[]; tree: string; message: string; seconds: number };
  /** The tree of the index of the worktree. */
  indexTree(): string;
  /** Add an ignore rule in `ruleFile` with `pattern` and write an untracked file at `ignoredPath`. */
  ignore(ruleFile: string, pattern: string, ignoredPath: string): void;
}

interface Contract {
  driver: Driver;
  first: string;
  snapshot?: TreeFingerprint;
  written?: string;
  advanced?: boolean;
}

const contract = (world: SandboxWorld) => stored<Contract>(world, 'passContract');

/** Git of the scenario itself, to set the repository up and read it back: never the adapter under test. */
export const fixtureGit = (directory: string, ...args: string[]): string =>
  gitInFixture(directory, [
    '-c',
    'user.name=fixture',
    '-c',
    'user.email=fixture@example.invalid',
    '-c',
    'commit.gpgsign=false',
    ...args,
  ]).trim();

/** A throwaway repository on `branch` whose first commit holds `files`, each with the text `first`. */
export function throwawayRepository(world: SandboxWorld, branch: string, files: readonly string[]): string {
  const directory = mkdtempSync(join(tmpdir(), 'aos-pass-'));
  world.cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  fixtureGit(directory, 'init', '-q');
  fixtureGit(directory, 'checkout', '-q', '-b', branch);
  for (const file of files) writeFileSync(join(directory, file), 'first\n');
  fixtureGit(directory, 'add', '-A');
  fixtureGit(directory, 'commit', '-q', '-m', 'first');
  return directory;
}

function gitDriver(directory: string): Driver {
  return {
    repository: gitPassRepository(() => directory),
    write(path, text) {
      mkdirSync(dirname(join(directory, path)), { recursive: true });
      writeFileSync(join(directory, path), text);
    },
    link: (path, target) => symlinkSync(target, join(directory, path)),
    executable(path, text) {
      writeFileSync(join(directory, path), text);
      // The mode of `writeFileSync` applies to a new file only: an existing one is made executable here.
      chmodSync(join(directory, path), 0o755);
    },
    remove: (path) => rmSync(join(directory, path)),
    detach: () => void fixtureGit(directory, 'checkout', '-q', '--detach'),
    snapshot: () => writeTreeFingerprint(directory),
    describe(commit) {
      // Not trimmed: a root commit prints an empty first line, its parents.
      const [parents, tree, seconds] = gitInFixture(directory, [
        'log',
        '-1',
        '--format=%P%n%T%n%ct',
        commit,
      ]).split('\n');
      const message = gitInFixture(directory, ['log', '-1', '--format=%B', commit]);
      // `%B` ends the message with the line feed of the commit and one of `log`.
      return {
        parents: (parents as string).split(' ').filter((p) => p !== ''),
        tree: tree as string,
        message: message.slice(0, -1),
        seconds: Number(seconds),
      };
    },
    indexTree: () => fixtureGit(directory, 'write-tree'),
    ignore(ruleFile, pattern, ignoredPath) {
      mkdirSync(dirname(join(directory, ruleFile)), { recursive: true });
      writeFileSync(join(directory, ruleFile), `${pattern}\n`);
      mkdirSync(dirname(join(directory, ignoredPath)), { recursive: true });
      writeFileSync(join(directory, ignoredPath), 'ignored\n');
    },
  };
}

function inMemoryDriver(files: readonly string[]): Driver {
  const repository = new InMemoryPassRepository({
    branch: 'step/demo',
    files: Object.fromEntries(files.map((file) => [file, 'first\n'])),
  });
  return {
    repository,
    write: (path, text) => void repository.files.set(path, text),
    link(path, target) {
      repository.files.set(path, target);
      repository.modes.set(path, '120000');
    },
    executable(path, text) {
      repository.files.set(path, text);
      repository.modes.set(path, '100755');
    },
    remove: (path) => void repository.files.delete(path),
    detach: () => repository.detach(),
    snapshot: () => repository.snapshot(),
    describe(commit) {
      const known = repository.commits.get(commit);
      assert.ok(known, `no commit ${commit}`);
      return {
        parents: known.parent === undefined ? [] : [known.parent],
        tree: known.tree,
        message: known.message,
        seconds: known.seconds,
      };
    },
    indexTree: () => repository.index,
    ignore(ruleFile, pattern, ignoredPath) {
      if (!ruleFile.startsWith('.git/')) repository.files.set(ruleFile, `${pattern}\n`);
      repository.files.set(ignoredPath, 'ignored\n');
      repository.ignored.set(ignoredPath, ruleFile);
    },
  };
}

/** A pass repository of an adapter, on `step/demo`, whose first commit holds two files. */
function driverOf(world: SandboxWorld, adapter: string, files: readonly [string, string]): Driver {
  assert.ok(adapter === 'in memory' || adapter === 'git', `no adapter ${adapter}`);
  return adapter === 'git'
    ? gitDriver(throwawayRepository(world, 'step/demo', files))
    : inMemoryDriver(files);
}

Given(
  'a pass repository {string} on the branch {string} whose first commit holds {string} and {string}',
  function (adapter: string, branch: string, one: string, two: string) {
    assert.equal(branch, 'step/demo', 'the in-memory driver starts on step/demo');
    const driver = driverOf(this, adapter, [one, two]);
    this.state['passContract'] = { driver, first: driver.repository.head().commit } satisfies Contract;
  },
);

Then(
  'a second pass repository {string} given {string} before {string} takes the snapshot of the same tree',
  function (adapter: string, executable: string, link: string) {
    // The same first commit, the same link and executable as the scenario's, given in the other order.
    const second = driverOf(this, adapter, ['a.txt', 'b.txt']);
    second.executable(executable, 'run\n');
    second.link(link, 'a.txt');
    assert.equal(second.snapshot().tree, contract(this).snapshot?.tree);
  },
);

Given('the head of the pass repository is detached', function () {
  contract(this).driver.detach();
});

Given(
  'the file {string} of the pass repository is an executable that holds {string}',
  function (path: string, text: string) {
    contract(this).driver.executable(path, text.replaceAll('\\n', '\n'));
  },
);

Given('the file {string} of the pass repository holds {string}', function (path: string, text: string) {
  contract(this).driver.write(path, text.replaceAll('\\n', '\n'));
});

Given(
  'the file {string} of the pass repository is a link to {string}',
  function (path: string, target: string) {
    contract(this).driver.link(path, target);
  },
);

Given('the file {string} of the pass repository is removed', function (path: string) {
  contract(this).driver.remove(path);
});

When('I take the snapshot of the pass repository', function () {
  const c = contract(this);
  c.snapshot = c.driver.snapshot();
  assert.match(c.snapshot.tree, /^[0-9a-f]{40}$/);
});

Then('the first commit has no parent and the message {string}', function (message: string) {
  const c = contract(this);
  const described = c.driver.describe(c.first);
  assert.deepEqual([described.parents, described.message], [[], message.replaceAll('\\n', '\n')]);
});

When(
  'I write the commit of the snapshot on the first commit with the subject {string}, the body {string} and the date {int}',
  function (subject: string, body: string, seconds: number) {
    const c = contract(this);
    c.written = c.driver.repository.writeCommit({
      tree: (c.snapshot as TreeFingerprint).tree,
      parent: c.first,
      subject,
      body,
      seconds,
    });
  },
);

const named = (c: Contract, which: string): string => {
  assert.ok(which === 'first' || which === 'written', `no commit ${which}`);
  return which === 'first' ? c.first : (c.written as string);
};

When(
  'I advance the branch {string} from the {word} commit to the written commit',
  function (branch: string, from: string) {
    const c = contract(this);
    c.advanced = c.driver.repository.advance(branch, named(c, from), c.written as string);
  },
);

When('I settle the index of the pass repository on the written commit', function () {
  const c = contract(this);
  c.driver.repository.settleIndex(c.written as string);
});

Then('the branch was advanced', function () {
  assert.equal(contract(this).advanced, true);
});

Then('the branch was not advanced', function () {
  assert.equal(contract(this).advanced, false);
});

Then(
  'the head of the pass repository is the branch {string} at the {word} commit',
  function (branch: string, which: string) {
    const c = contract(this);
    assert.deepEqual(c.driver.repository.head(), { branch, commit: named(c, which) });
  },
);

Then('the head of the pass repository names no branch, at the first commit', function () {
  const c = contract(this);
  assert.deepEqual(c.driver.repository.head(), { branch: undefined, commit: c.first });
});

Then('the snapshot of the pass repository is clean', function () {
  assert.equal(contract(this).snapshot?.clean, true);
});

Then('the snapshot of the pass repository is not clean', function () {
  assert.equal(contract(this).snapshot?.clean, false);
});

Then(
  'the paths changed from the {word} commit to the snapshot are {string}, in the order of their bytes',
  function (which: string, paths: string) {
    const c = contract(this);
    const changed = c.driver.repository.changedPaths(named(c, which), (c.snapshot as TreeFingerprint).tree);
    assert.deepEqual(changed, paths.split(' '));
  },
);

Then(
  'the paths changed from the {word} commit to the snapshot are {string}',
  function (which: string, paths: string) {
    const c = contract(this);
    const changed = c.driver.repository.changedPaths(named(c, which), (c.snapshot as TreeFingerprint).tree);
    assert.deepEqual(changed, paths === '' ? [] : paths.split(' '));
  },
);

Then('the written commit has the first commit for its only parent and the tree of the snapshot', function () {
  const c = contract(this);
  const described = c.driver.describe(c.written as string);
  assert.deepEqual(described.parents, [c.first]);
  assert.equal(described.tree, c.snapshot?.tree);
});

Then(
  'the written commit has the message {string} and the date {int}',
  function (message: string, seconds: number) {
    const c = contract(this);
    const described = c.driver.describe(c.written as string);
    assert.equal(described.message, message.replaceAll('\\n', '\n'));
    assert.equal(described.seconds, seconds);
  },
);

Then('the index of the pass repository is the tree of the written commit', function () {
  const c = contract(this);
  assert.equal(c.driver.indexTree(), c.driver.describe(c.written as string).tree);
});

Given(
  'the rule file {string} of the pass repository ignores {string} with {string}',
  function (ruleFile: string, ignoredPath: string, pattern: string) {
    contract(this).driver.ignore(ruleFile, pattern, ignoredPath);
  },
);

Then('the first commit of the pass repository holds {string}', function (path: string) {
  const c = contract(this);
  assert.equal(c.driver.repository.holds(c.first, path), true);
});

Then('the first commit of the pass repository does not hold {string}', function (path: string) {
  const c = contract(this);
  assert.equal(c.driver.repository.holds(c.first, path), false);
});

Then('the files ignoring untracked paths in the pass repository are {string}', function (files: string) {
  const c = contract(this);
  assert.deepEqual(c.driver.repository.ignoringFiles(), files === '' ? [] : files.split(' '));
});

const broughtBlobs = (c: Contract) =>
  c.driver.repository
    .blobs(c.first, (c.snapshot as TreeFingerprint).tree)
    .map(({ path, mode, size, read }) => ({
      path,
      mode,
      bytes: String(size),
      text: Buffer.from(read()).toString('utf8'),
    }));

Then(
  'the blobs the snapshot brings to the first commit are, in the order of their paths:',
  function (table: { hashes: () => { path: string; mode: string; bytes: string; text: string }[] }) {
    assert.deepEqual(
      broughtBlobs(contract(this)),
      table.hashes().map((row) => ({ ...row, text: row.text.replaceAll('\\n', '\n') })),
    );
  },
);

Then('the blobs the snapshot brings to the first commit are none', function () {
  assert.deepEqual(broughtBlobs(contract(this)), []);
});

Then('the paths changed since the saved tree are {string}', function (paths: string) {
  const c = contract(this);
  assert.deepEqual(
    c.driver.repository.changedPaths(c.snapshot!.tree, c.driver.snapshot().tree),
    paths.split(' '),
  );
});

// --- the work of a paused pass -----------------------------------------------------------------------------------

When('the pass repository keeps the first commit for the paused pass {string}', function (pass: string) {
  const c = contract(this);
  c.driver.repository.keepPausedWork(pass, c.first);
});

When('the pass repository drops the work of the paused pass {string}', function (pass: string) {
  contract(this).driver.repository.keepPausedWork(pass, undefined);
});

Then('the pass repository keeps no work for the paused pass {string}', function (pass: string) {
  assert.equal(contract(this).driver.repository.pausedWork(pass), undefined);
});

Then(
  'the pass repository keeps the first commit for the paused pass {string}, and none for {string}',
  function (pass: string, other: string) {
    const c = contract(this);
    const { repository } = c.driver;
    assert.deepEqual([repository.pausedWork(pass), repository.pausedWork(other)], [c.first, undefined]);
  },
);

Given('the temporary files of the pass repository have a folder of their own', function () {
  ownTemporaryDirectory(this);
});

Then('the pass repository left nothing among the temporary files', function () {
  assert.deepEqual(readdirSync(ownTemporaryDirectory(this)), []);
});

Then('the branch {string} of the pass repository is at the first commit', function (branch: string) {
  const c = contract(this);
  assert.deepEqual(c.driver.repository.head(), { branch, commit: c.first });
});

When(
  'the pass repository moves its work from the {word} commit to the {word} commit',
  function (from: string, to: string) {
    const c = contract(this);
    c.driver.repository.moveWork(named(c, from), named(c, to));
  },
);

/** The tree of the worktree now, and whether the ignored file is still there: git and the adapter name its rule file. */
function assertWorktree(world: SandboxWorld, tree: string): void {
  const { driver } = contract(world);
  assert.equal(driver.snapshot().tree, tree);
  assert.deepEqual(driver.repository.ignoringFiles(), ['.git/info/exclude']);
}

Then('the worktree of the pass repository is the first commit, with "left.log" still there', function () {
  const c = contract(this);
  assertWorktree(this, c.driver.describe(c.first).tree);
});

Then('the worktree of the pass repository is the snapshot, with "left.log" still there', function () {
  assertWorktree(this, (contract(this).snapshot as TreeFingerprint).tree);
});

Then('the index of the pass repository is still the first commit', function () {
  const c = contract(this);
  assert.equal(c.driver.indexTree(), c.driver.describe(c.first).tree);
});

Then(
  'the pass repository refuses to move its work from the written commit to the first commit, and changes nothing',
  function () {
    const c = contract(this);
    const before = c.driver.snapshot().tree;
    assert.notEqual(before, c.snapshot?.tree);
    assert.throws(() => c.driver.repository.moveWork(c.written as string, c.first), /a\.txt|read-tree/);
    assert.equal(c.driver.snapshot().tree, before);
  },
);
