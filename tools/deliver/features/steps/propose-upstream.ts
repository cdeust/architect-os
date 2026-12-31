import assert from 'node:assert/strict';
import {
  checkUpstream,
  createUpstream,
  type MergedStep,
  type TestedCommit,
} from '../../src/application/propose-upstream.js';
import type { UpstreamTarget } from '../../src/domain/upstream.js';
import { InMemoryReplay } from '../../src/infrastructure/in-memory-replay.js';
import { InMemoryPull } from '../../src/infrastructure/in-memory-upstream.js';
import { Given, Then, When, type DeliverWorld } from './support.js';
import {
  double,
  history,
  list,
  real,
  startHistory,
  UNKNOWN_COMMIT,
  UPSTREAM_BRANCH,
  type Contents,
} from './upstream-history.js';

// The two acts of a proposed branch, over a target and a maintainer of real repositories, or their doubles.

const TARGET: UpstreamTarget = {
  repository: 'operator/project',
  upstream: {
    repository: 'maintainer/project',
    branch: UPSTREAM_BRANCH,
    author: { name: 'Ada Lovelace', email: 'ada@example.invalid' },
  },
  checks: ['lint', 'test'].map((name) => ({ name, command: ['make', name], limitSeconds: 60 })),
};
const TITLE = 'Fix (all) the "parser" & co';
/** What the target has whatever the scenario: the loop is installed there, and a step may change each of `src`. */
const PROJECT = ['README.md', 'src/a.ts', 'src/b.ts', 'src/first.ts'];
const LOOP = ['.aos/target.json', '.github/workflows/loop-stage.yml', '.github/workflows/loop-entry.yml'];

export interface Scene {
  changes: readonly string[];
  /** What the step merged before changed. */
  first: readonly string[];
  theirs: readonly string[];
  twoParents: boolean;
  /** The branch the target has from the start, and the label of its commit. */
  branch?: { name: string; at: string };
  /** The history of a scenario that says what the files hold, in place of the one of the names above. */
  /** The attributes every commit holds, for the scenarios that choose some. */
  attributes?: string;
  /** What the maintainer changed besides, for the scenarios that say so. */
  alsoTheirs?: Contents;
  commits?: () => void;
  built: boolean;
  tested?: TestedCommit;
  refused?: string;
  /** The files a refusal names. */
  files?: readonly string[];
  /** The files the tested commit says the maintainer has in another version. */
  moved?: readonly string[];
  replay: InMemoryReplay;
  pull: InMemoryPull;
}

export const scene = (world: DeliverWorld): Scene => world.state['scene'] as Scene;

Given(
  /^an? (in-memory|git) target whose merged Build changes "([^"]*)"(, by a commit of two parents)?$/,
  function (this: DeliverWorld, adapter: string, changes: string, twoParents: string | null) {
    startHistory(this, adapter);
    const { journal } = history(this);
    this.state['scene'] = {
      changes: list(changes),
      first: [],
      theirs: ['docs/theirs.md'],
      twoParents: twoParents !== null,
      built: false,
      replay: new InMemoryReplay(journal),
      pull: new InMemoryPull(),
    } satisfies Scene;
  },
);

Given('the step merged before it changed {string}', function (changes: string) {
  scene(this).first = list(changes);
});

Given('the maintainer has {string}', function (path: string) {
  scene(this).theirs = [path];
});

Given('the check {string} fails on the commit', function (name: string) {
  scene(this).replay.failing.add(name);
});

Given('the target has a branch {string} at {string}', function (name: string, at: string) {
  scene(this).branch = { name, at };
});

/** The history of the scenario, once everything it says of it is known. */
function build(world: DeliverWorld): Scene {
  const s = scene(world);
  if (s.built) return s;
  s.built = true;
  if (s.commits !== undefined) {
    s.commits();
    return s;
  }
  const { commit, hashOf, setUpstream, setBranch } = history(world);
  commit('start', [], PROJECT);
  commit('theirs', ['start'], s.theirs);
  setUpstream('theirs');
  commit('before', ['start'], [...LOOP, ...s.first]);
  if (s.twoParents) commit('work', ['before'], ['src/work.ts']);
  commit('after', s.twoParents ? ['before', 'work'] : ['before'], s.changes);
  if (s.branch !== undefined) setBranch(s.branch.name, hashOf(s.branch.at));
  return s;
}

const step = (world: DeliverWorld): MergedStep => {
  const { hashOf } = history(world);
  return { name: 'step', title: TITLE, before: hashOf('before'), after: hashOf('after') };
};

When('the commit is tested', async function () {
  const s = build(this);
  delete s.refused;
  const { assembly, target, upstream, see } = history(this);
  see();
  const found = await checkUpstream(step(this), TARGET, { assembly, target, upstream, replay: s.replay });
  if ('reason' in found) {
    s.refused = found.reason;
    s.files = found.files;
  } else {
    s.moved = found.moved;
    s.tested = { base: found.base, commit: found.commit };
    assert.deepEqual(
      found.files,
      history(this)
        .assembly.changes(found.base, found.commit)
        .map(({ path }) => path),
    );
    assert.deepEqual(
      found.checks.map(({ name, passed }) => `${name} ${passed}`),
      ['lint true', 'test true'],
    );
  }
});

When('the branch is created', function () {
  const s = scene(this);
  const { assembly, target, upstream } = history(this);
  const found = createUpstream(step(this), s.tested!, TARGET, {
    ...{ assembly, target, upstream, pull: s.pull },
    quote: (path) => `<${path}>`,
  });
  if ('reason' in found) s.refused = found.reason;
  else {
    assert.deepEqual([found.branch, found.commit], ['fix-step', s.tested!.commit]);
    assert.ok(s.pull.said[0]!.includes(found.link));
  }
});

When('the job of the checks names another commit', function () {
  scene(this).tested = { ...scene(this).tested!, commit: UNKNOWN_COMMIT };
});

When('the job of the checks names another base', function () {
  scene(this).tested = { ...scene(this).tested!, base: history(this).hashOf('before') };
});

When('the assembly adds {string} to what it writes', function (path: string) {
  double(this).assembly.adding = path;
});

When('the maintainer adds {string}', function (path: string) {
  const { commit, setUpstream } = history(this);
  commit('next', ['theirs'], [path]);
  setUpstream('next');
});

When(
  /^the target gets a branch "([^"]*)" at "([^"]*)", (seen|unseen) by the checkout$/,
  function (this: DeliverWorld, name: string, at: string, seen: string) {
    const { hashOf, setBranch } = history(this);
    const hash = hashOf(at);
    if (seen === 'seen') setBranch(name, hash);
    else if ('work' in history(this)) {
      const { writer, remote, git } = real(this);
      git(writer, 'push', '--quiet', remote, `${hash}:refs/heads/${name}`);
    } else double(this).target.remotes.set(name, hash);
  },
);

Then('the tested commit changes {string} on {string}', function (files: string, base: string) {
  const { assembly, hashOf } = history(this);
  const { tested, refused } = scene(this);
  assert.equal(refused, undefined);
  assert.equal(tested!.base, hashOf(base));
  const written = assembly.changes(hashOf(base), tested!.commit);
  assert.deepEqual(
    written.map(({ path }) => path),
    list(files),
  );
  const reviewed = assembly.changes(hashOf('before'), hashOf('after'));
  assert.deepEqual(
    written,
    reviewed.filter(({ path }) => list(files).includes(path)),
  );
});

Then('the tested commit has one parent', function () {
  const { target, hashOf } = history(this);
  assert.deepEqual(target.parents(scene(this).tested!.commit), [hashOf('theirs')]);
});

const calls = (world: DeliverWorld, name: string): string[] =>
  history(world).journal.calls.filter((call) => call.split(' ')[0] === name);

Then('the checks {string} were played on it', function (names: string) {
  assert.deepEqual(calls(this, 'replay'), [['replay', scene(this).tested!.commit, ...list(names)].join(' ')]);
});

Then('no check was played', function () {
  assert.deepEqual(calls(this, 'replay'), []);
});

Then('one commit was written', function () {
  assert.equal(calls(this, 'commit').length, 1);
});

Then('nothing was written', function () {
  assert.deepEqual([...calls(this, 'commit'), ...calls(this, 'replay')], []);
});

Then('the proposal is refused: {string}', function (reason: string) {
  assert.equal(scene(this).refused, reason);
});

Then('the target has no branch {string}', function (branch: string) {
  assert.equal(history(this).branchAt(branch), undefined);
});

Then('the branch {string} is at the tested commit', function (branch: string) {
  assert.equal(scene(this).refused, undefined);
  assert.equal(history(this).branchAt(branch), scene(this).tested!.commit);
});

Then('the branch {string} is at {string}', function (branch: string, label: string) {
  const { branchAt, hashOf } = history(this);
  assert.equal(branchAt(branch), hashOf(label));
});

Then('the conversation of the Build says once:', function (text: string) {
  assert.deepEqual(scene(this).pull.said, [text]);
});

Then('the conversation of the Build says one thing', function () {
  assert.equal(scene(this).pull.said.length, 1);
});

Then('the conversation of the Build says nothing', function () {
  assert.deepEqual(scene(this).pull.said, []);
});
