import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Assembly, CommitRequest, HeadRemote } from '../../src/domain/fork-ports.js';
import type { Repository } from '../../src/domain/ports.js';
import { GitAssembly } from '../../src/infrastructure/git-assembly.js';
import { GitHead } from '../../src/infrastructure/git-head.js';
import { GitRepository } from '../../src/infrastructure/git-repository.js';
import { runToEndBytes } from '../../src/infrastructure/host-process.js';
import { InMemoryAssembly } from '../../src/infrastructure/in-memory-assembly.js';
import { Journal } from '../../src/infrastructure/in-memory-journal.js';
import { InMemoryRepository } from '../../src/infrastructure/in-memory-repository.js';
import { committedOrigin } from '../../src/infrastructure/step-origin.js';
import { hostOf, temporaryDirectory } from './fixtures.js';
import { stepRecord, STEP_FILE } from './record-fixture.js';
import { Given, Then, When, type DeliverWorld } from './support.js';

// The adapters of a delivery from a fork over git, on throwaway repositories, and their in-memory doubles.

const AUTHOR = { name: 'Ada Lovelace', email: 'ada@example.invalid' };
export const list = (text: string): string[] => (text === '' ? [] : text.split(', '));
export const unknownCommit = '1'.repeat(40);

/** A history whose commits hold what the scenario names, a head remote, and the adapters over them. */
export interface History {
  assembly: Assembly;
  repository: Repository;
  head: HeadRemote;
  /** Commits `files` over `parent`, whose files it keeps. */
  commit(label: string, parent: string | undefined, files: readonly string[]): void;
  hashOf(label: string): string;
  setHead(branch: string, hash: string): void;
  headAt(branch: string): string | undefined;
  loseHead(): void;
}

/** What only the real adapter has. */
export interface GitHistory extends History {
  work: string;
  fork: string;
  git(cwd: string, ...args: string[]): string;
  /** Commits what the worktree holds. */
  record(label: string): void;
}

function gitHistory(world: DeliverWorld): GitHistory {
  const root = temporaryDirectory(world);
  const [work, fork] = [join(root, 'work'), join(root, 'fork.git')];
  let clock = 1_700_000_000;
  const git = (cwd: string, ...args: string[]): string => {
    const finished = runToEndBytes('git', args, cwd, {
      PATH: process.env['PATH'] ?? '',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
      GIT_AUTHOR_NAME: 'fixture',
      GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
      GIT_COMMITTER_NAME: 'fixture',
      GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
      // Never the time of the scenario: a commit that took the time of the clock would be seen.
      GIT_AUTHOR_DATE: `${clock} +0130`,
      GIT_COMMITTER_DATE: `${clock + 7} +0130`,
    });
    assert.ok(finished?.status === 0, `git ${args[0]} did not succeed in the fixture`);
    return finished.out.toString();
  };
  for (const directory of [work, fork]) mkdirSync(directory);
  git(work, 'init', '--quiet', '--initial-branch=step');
  git(fork, 'init', '--quiet', '--bare');
  git(work, 'remote', 'add', 'fork', fork);
  const hashes = new Map<string, string>();
  const host = hostOf(world);
  const record: GitHistory['record'] = (label) => {
    clock += 60;
    git(work, 'add', '--all');
    git(work, 'commit', '--quiet', '--allow-empty', '--message', label);
    hashes.set(label, git(work, 'rev-parse', 'HEAD').trim());
  };
  return {
    assembly: new GitAssembly(work, 'git'),
    repository: new GitRepository(work, 'fork', 'git', host),
    head: new GitHead(work, 'fork', 'git', host),
    work,
    fork,
    git,
    record,
    commit(label, _parent, files) {
      for (const path of files) {
        mkdirSync(dirname(join(work, path)), { recursive: true });
        writeFileSync(join(work, path), `${label} ${path}\n`);
      }
      record(label);
    },
    hashOf: (label) => hashes.get(label)!,
    setHead: (branch, hash) => void git(work, 'push', '--quiet', 'fork', `${hash}:refs/heads/${branch}`),
    headAt: (branch) =>
      git(fork, 'for-each-ref', '--format=%(objectname)', `refs/heads/${branch}`).trim() || undefined,
    loseHead: () => rmSync(fork, { recursive: true }),
  };
}

function inMemoryHistory(): History {
  const journal = new Journal();
  const repository = new InMemoryRepository(journal, unknownCommit);
  const hashOf = (label: string): string => createHash('sha1').update(label).digest('hex');
  return {
    assembly: new InMemoryAssembly(journal, repository),
    repository,
    head: repository,
    commit(label, parent, files) {
      if (parent !== undefined) {
        repository.link(hashOf(parent), hashOf(label));
        for (const [key, bytes] of [...repository.files])
          if (key.startsWith(hashOf(parent)))
            repository.files.set(key.replace(hashOf(parent), hashOf(label)), bytes);
      }
      for (const path of files)
        repository.files.set(`${hashOf(label)} ${path}`, Buffer.from(`${label} ${path}\n`));
    },
    hashOf,
    setHead: (branch, hash) => void repository.remotes.set(branch, hash),
    headAt: (branch) => repository.remotes.get(branch),
    loseHead: () => void (repository.unreachable = true),
  };
}

const history = (world: DeliverWorld): History => world.state['history'] as History;
export const real = (world: DeliverWorld): GitHistory => world.state['history'] as GitHistory;
export const startHistory = (world: DeliverWorld, adapter: string): void => {
  world.state['history'] = adapter === 'git' ? gitHistory(world) : inMemoryHistory();
};

Given(
  /^the (git|in-memory) (?:assembly over|head remote of) a commit "([^"]*)", then a commit "([^"]*)" that adds "([^"]*)"$/,
  function (this: DeliverWorld, adapter: string, base: string, next: string, files: string) {
    startHistory(this, adapter);
    history(this).commit(base, undefined, ['README.md']);
    history(this).commit(next, base, list(files));
  },
);

Given(
  'the git assembly over a commit {string}, then a commit {string} with an executable {string} and a link {string}',
  function (base: string, next: string, executable: string, link: string) {
    startHistory(this, 'git');
    const { work, record, commit } = real(this);
    commit(base, undefined, ['README.md']);
    writeFileSync(join(work, executable), '#!/bin/sh\n');
    chmodSync(join(work, executable), 0o755);
    symlinkSync(executable, join(work, link));
    // A name that git would quote in a listing by lines.
    writeFileSync(join(work, 'é "x"\t\n'), 'odd\n');
    record(next);
  },
);

Given(
  'the git assembly over a commit {string}, then a commit {string} whose tree holds a name that is not UTF-8',
  function (base: string, next: string) {
    startHistory(this, 'git');
    const { work, commit, git } = real(this);
    commit(base, undefined, ['README.md']);
    // This file system refuses such a name: git's index does not.
    const blob = git(work, 'rev-parse', 'HEAD:README.md').trim();
    const entry = `printf '100644 ${blob}\\tbad-\\377\\000' | git update-index -z --index-info`;
    const added = runToEndBytes('sh', ['-c', entry], work, { PATH: process.env['PATH'] ?? '' });
    assert.equal(added?.status, 0);
    git(work, 'commit', '--quiet', '--message', next);
    this.state['odd'] = git(work, 'rev-parse', 'HEAD').trim();
  },
);

Then('the assembly of that commit throws {string}', function (message: string) {
  const odd = this.state['odd'] as string;
  assert.throws(() => history(this).assembly.topLevel(odd), { message });
});

Then(
  "the root of the assembled commit's source {string} holds {string}",
  function (label: string, names: string) {
    const { assembly, hashOf } = history(this);
    const found = assembly.topLevel(hashOf(label));
    assert.deepEqual(
      found.filter((name) => name !== 'README.md'),
      list(names),
    );
  },
);

/** The commit that a scenario asks for: the tree of `label` without `folders`, on `base`. */
export const request = (world: DeliverWorld, label: string, folders: string, base: string): CommitRequest => {
  const { assembly, hashOf } = history(world);
  return {
    tree: assembly.treeWithout(hashOf(label), list(folders)),
    parent: hashOf(base),
    message: 'Fix the parser',
    author: AUTHOR,
    datedAs: hashOf(label),
  };
};

When(
  'the tree of {string} without {string} is committed on {string}',
  function (label: string, folders: string, base: string) {
    this.state['before'] = this.state['signs'] === true ? refs(this) : undefined;
    const asked = request(this, label, folders, base);
    this.state['asked'] = asked;
    this.state['assembled'] = history(this).assembly.commit(asked);
  },
);

const assembled = (world: DeliverWorld): string => world.state['assembled'] as string;

Then('the assembled commit follows {string} alone', function (label: string) {
  const { repository, hashOf } = history(this);
  assert.deepEqual(repository.parents(assembled(this)), [hashOf(label)]);
});

Then('the assembled commit differs from {string} by {string}', function (label: string, files: string) {
  const { repository, hashOf } = history(this);
  assert.deepEqual([...repository.changedPaths(assembled(this), hashOf(label))].sort(), list(files));
});

Then('the assembled commit adds to {string} {string}', function (label: string, files: string) {
  const { repository, hashOf } = history(this);
  assert.deepEqual([...repository.changedPaths(hashOf(label), assembled(this))].sort(), list(files));
});

Then('the same request writes the same commit', function () {
  const { assembly } = history(this);
  assert.equal(assembly.commit(this.state['asked'] as CommitRequest), assembled(this));
});

Given('the configuration of the repository names another identity and signs every commit', function () {
  const { work, git } = real(this);
  git(work, 'config', 'user.name', 'Somebody');
  git(work, 'config', 'user.email', 'somebody@example.invalid');
  git(work, 'config', 'commit.gpgSign', 'true');
  git(work, 'config', 'gpg.program', '/usr/bin/false');
  this.state['signs'] = true;
});

/** Everything an assembly must leave as it is: the position, the index and the worktree, and every reference. */
const refs = (world: DeliverWorld): string => {
  const { work, git } = real(world);
  return [
    git(work, 'symbolic-ref', 'HEAD'),
    git(work, 'status', '--porcelain'),
    git(work, 'ls-files', '--stage'),
    git(work, 'for-each-ref'),
  ].join('\n');
};

Then('the worktree, its index and its branches are as they were', function () {
  assert.equal(refs(this), this.state['before']);
});

Then(
  'git reads the assembled commit as written and committed by {string} at the date of {string}, saying {string}',
  function (author: string, dated: string, message: string) {
    const { work, git, hashOf } = real(this);
    const date = git(work, 'show', '--no-patch', '--format=%cd', '--date=raw', hashOf(dated)).trim();
    assert.equal(
      git(
        work,
        'show',
        '--no-patch',
        '--date=raw',
        '--format=%an <%ae>|%ad|%cn <%ce>|%cd|%G?|%B',
        assembled(this),
      ),
      `${author}|${date}|${author}|${date}|N|${message}\n\n`,
    );
  },
);

Then('git reads the modes of the assembled commit as {string}', function (modes: string) {
  const { work, git } = real(this);
  const shown = git(work, 'ls-tree', '-z', assembled(this))
    .split('\0')
    .map((entry) => entry.replace(/ \w+ \w+\t/, ' '))
    .filter((entry) => list(modes).some((mode) => mode.split(' ')[1] === entry.split(' ')[1]));
  assert.deepEqual(shown, list(modes));
});

Then('the assembly of an unknown commit throws {string}', function (message: string) {
  assert.throws(() => history(this).assembly.topLevel(unknownCommit), { message });
});

Then('the assembly by a program that does not exist throws {string}', function (message: string) {
  const assembly = new GitAssembly(temporaryDirectory(this), '/no/such/git');
  assert.throws(() => assembly.topLevel(unknownCommit), { message });
});

// The head remote.

const labelOf = (state: string): string => state.split('"')[1]!;

Given(
  /^the branch "([^"]*)" of the head remote is (absent|at "\w+")$/,
  function (this: DeliverWorld, branch: string, state: string) {
    const { hashOf, setHead } = history(this);
    if (state !== 'absent') setHead(branch, hashOf(labelOf(state)));
  },
);

Then(
  /^the branch "([^"]*)" of the head remote is still (absent|at "\w+")$/,
  function (this: DeliverWorld, branch: string, state: string) {
    const { hashOf, headAt } = history(this);
    assert.equal(headAt(branch), state === 'absent' ? undefined : hashOf(labelOf(state)));
  },
);

Given('the head remote does not answer', function () {
  history(this).loseHead();
});

Then(
  'the rehearsed push of {string} to {string} is {string}',
  function (label: string, branch: string, answer: string) {
    const { head, hashOf } = history(this);
    assert.equal(head.rehearsePush(hashOf(label), branch), answer);
  },
);

Given(
  'the operator asks git to push the tags that a commit carries, and {string} carries one',
  function (label: string) {
    const { work, git, hashOf } = real(this);
    git(work, 'config', 'push.followTags', 'true');
    git(work, 'tag', '--annotate', '--message', 'private', 'private-tag', hashOf(label));
  },
);

When('the published commit of {string} is pushed to {string}', function (label: string, branch: string) {
  const { assembly, head } = history(this);
  const commit = assembly.commit(request(this, label, 'steps, reflection', 'base'));
  this.state['assembled'] = commit;
  assert.equal(head.push(commit, branch, true), 'pushed');
});

Then(
  'the head remote holds {string} at the published commit, and no other reference',
  function (branch: string) {
    const { fork, git } = real(this);
    assert.equal(
      git(fork, 'for-each-ref', '--format=%(refname) %(objectname)'),
      `refs/heads/${branch} ${assembled(this)}\n`,
    );
  },
);

Then(
  'the head remote does not have the commit {string}, nor any file under {string}',
  function (label: string, folder: string) {
    const { work, fork, git, hashOf } = real(this);
    const held = git(fork, 'cat-file', '--batch-all-objects', '--batch-check=%(objectname)').split('\n');
    assert.ok(held.includes(assembled(this)));
    assert.ok(!held.includes(hashOf(label)));
    const files = git(work, 'ls-tree', '-r', '--object-only', hashOf(label), '--', `${folder}/`)
      .trim()
      .split('\n');
    assert.equal(files.length, 1);
    assert.deepEqual(
      files.filter((blob) => held.includes(blob)),
      [],
    );
  },
);

Given(
  'the {word} destination remote is read from {string} and pushed to {string}',
  function (adapter: string, read: string, push: string) {
    startHistory(this, adapter);
    if (adapter === 'git') {
      const { work, git } = real(this);
      git(work, 'remote', 'set-url', 'fork', read);
      git(work, 'remote', 'set-url', '--push', 'fork', push);
    } else {
      const repository = history(this).repository as InMemoryRepository;
      repository.reading = [read];
      repository.addresses = [push];
    }
  },
);

Then(
  'the destination remote reports it is read from {string} and pushed to {string}',
  function (read: string, push: string) {
    const { repository } = history(this);
    assert.deepEqual([repository.readAddresses(), repository.pushAddresses()], [[read], [push]]);
  },
);

// Where a step started.

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const passes = (world: DeliverWorld): Map<string, string> => world.state['passes'] as Map<string, string>;
/** The folder of the pass `number` of `count`: the delivered one is `step`. */
const folder = (world: DeliverWorld, number: number): string =>
  number === world.state['count'] ? 'step' : `pass-${number}`;

Given(/^a delivered commit whose step took (\d) passes$/, function (this: DeliverWorld, count: string) {
  const texts = new Map<string, string>();
  this.state['count'] = Number(count);
  this.state['passes'] = texts;
  let previous: { after: string; record_sha256: string } | undefined;
  for (let number = 1; number <= Number(count); number++) {
    const name = folder(this, number);
    const step = JSON.stringify({
      ...(JSON.parse(STEP_FILE) as object),
      ...(previous === undefined ? {} : { pass: { number, ...previous } }),
    });
    const base = stepRecord(name);
    const record = JSON.stringify({
      ...base,
      tree: { commit: String(number).repeat(40), tree: 'd'.repeat(40), clean: true },
      inputs: { ...(base['inputs'] as object), 'step.json': sha256(step) },
    });
    texts.set(`steps/${name}/step.json`, step).set(`steps/${name}/record.json`, record);
    previous = { after: name, record_sha256: sha256(record) };
  }
});

Given('the commit lacks the {string} of pass {int}', function (file: string, number: number) {
  assert.ok(passes(this).delete(`steps/${folder(this, number)}/${file}`));
});

Given('the {string} of pass {int} is another one', function (file: string, number: number) {
  const path = `steps/${folder(this, number)}/${file}`;
  passes(this).set(path, `${passes(this).get(path)!} `);
});

const origin = (world: DeliverWorld): string | undefined =>
  committedOrigin({
    committedFile: (hash, path) => {
      const text = hash === unknownCommit ? passes(world).get(path) : undefined;
      return text === undefined ? undefined : Buffer.from(text);
    },
  })(unknownCommit, 'step');

Then('the step started where its first pass did', function () {
  assert.equal(origin(this), '1'.repeat(40));
});

Then('the start of the step is unknown', function () {
  assert.equal(origin(this), undefined);
});
