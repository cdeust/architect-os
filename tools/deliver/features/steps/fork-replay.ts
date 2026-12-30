import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { PlayTargetCheck } from '@architect-os/sandbox/target-checks';
import type { Replay } from '../../src/domain/fork-ports.js';
import type { ReplayedCheck } from '../../src/domain/ports.js';
import { Journal } from '../../src/infrastructure/in-memory-journal.js';
import { InMemoryReplay } from '../../src/infrastructure/in-memory-replay.js';
import { WorktreeReplay } from '../../src/infrastructure/worktree-replay.js';
import { temporaryDirectory } from './fixtures.js';
import { list, real, request, startHistory, unknownCommit, type GitHistory } from './fork-git.js';
import { Given, Then, When, type DeliverWorld } from './support.js';

// The checks replayed on the published commit: the worktree of a real repository, and the in-memory double.

interface ReplayScene {
  replay: Replay;
  commit: string;
  failing(name: string): void;
  played?: readonly ReplayedCheck[];
  /** What a check of the real adapter does besides passing. */
  acts: Map<string, 'fails' | 'throws' | 'lasts' | 'SIGINT' | 'SIGTERM'>;
  signals: EventEmitter;
  told: string;
  seen: string[];
  position: string;
}

const replayScene = (world: DeliverWorld): ReplayScene => world.state['replay'] as ReplayScene;

const position = ({ git, work }: GitHistory): string => git(work, 'log', '-1', '--format=%H %D');

/** A check of the real adapter: it records where the worktree is, then does what the scenario says. */
function scriptedCheck(h: GitHistory, scene: ReplayScene, left: string): PlayTargetCheck {
  return async ({ name, command, limitSeconds }, schedule) => {
    const act = scene.acts.get(name);
    const files = ['node_modules/dep/index.js', left].filter((path) => existsSync(join(h.work, path)));
    scene.seen.push([h.git(h.work, 'rev-parse', 'HEAD').trim(), ...files].join(' '));
    if (act === 'throws') throw new Error('no sandbox');
    const stopped = await new Promise<boolean>((resolve) => {
      const cancel = schedule(() => resolve(true), act === 'lasts' ? 1 : limitSeconds * 1000);
      if (act === 'lasts') return;
      if (act === 'SIGINT' || act === 'SIGTERM') scene.signals.emit(act);
      cancel();
      resolve(false);
    });
    const passed = act === undefined;
    const output = 'red \u001b[31mline';
    const exitCode = passed ? 0 : 1;
    return { name, command, durationSeconds: limitSeconds, exitCode, stopped, cut: false, output, passed };
  };
}

function worktreeReplay(world: DeliverWorld, left: string, detached: boolean): ReplayScene {
  startHistory(world, 'git');
  const h = real(world);
  h.commit('base', undefined, ['README.md']);
  writeFileSync(join(h.work, '.gitignore'), 'node_modules/\n*.log\n');
  h.commit('reviewed', 'base', [left]);
  if (detached) h.git(h.work, 'checkout', '--quiet', '--detach');
  const scene: ReplayScene = {
    replay: {} as Replay,
    commit: h.assembly.commit(request(world, 'reviewed', 'steps, reflection', 'base')),
    failing: (name) => void scene.acts.set(name, 'fails'),
    acts: new Map(),
    signals: new EventEmitter(),
    told: '',
    seen: [],
    position: position(h),
  };
  scene.replay = new WorktreeReplay(
    h.work,
    'git',
    scriptedCheck(h, scene, left),
    { write: (text) => (scene.told += text) },
    scene.signals,
  );
  return scene;
}

function inMemoryReplay(): ReplayScene {
  const replay = new InMemoryReplay(new Journal());
  return {
    replay,
    commit: unknownCommit,
    failing: (name) => void replay.failing.add(name),
    acts: new Map(),
    signals: new EventEmitter(),
    told: '',
    seen: [],
    position: '',
  };
}

Given(
  /^the (in-memory|worktree) replay of a published commit without "([^"]*)", on (a|no) branch$/,
  function (this: DeliverWorld, adapter: string, left: string, branch: string) {
    this.state['left'] = left;
    this.state['replay'] =
      adapter === 'worktree' ? worktreeReplay(this, left, branch === 'no') : inMemoryReplay();
  },
);

Given('the worktree holds the ignored file {string}', function (path: string) {
  const { work } = real(this);
  mkdirSync(dirname(join(work, path)), { recursive: true });
  writeFileSync(join(work, path), 'ignored\n');
});

Given('the replayed check {string} fails', function (name: string) {
  replayScene(this).failing(name);
});

Given('the replayed check {string} cannot be played', function (name: string) {
  replayScene(this).acts.set(name, 'throws');
});

Given('the replayed check {string} lasts until its limit', function (name: string) {
  replayScene(this).acts.set(name, 'lasts');
});

Given(
  /^the operator interrupts by (SIGINT|SIGTERM) during the check "([^"]*)"$/,
  function (this: DeliverWorld, signal: 'SIGINT' | 'SIGTERM', name: string) {
    replayScene(this).acts.set(name, signal);
  },
);

const declared = (names: string) =>
  list(names).map((name) => ({ name, command: ['npm', 'test'], limitSeconds: 60 }));

When('the checks {string} are replayed', async function (names: string) {
  const s = replayScene(this);
  s.played = await s.replay.play(s.commit, declared(names));
});

Then('the replayed checks are {string}', function (expected: string) {
  const shown = replayScene(this).played!.map(({ name, passed, stopped }) => {
    if (stopped) return `${name} stopped`;
    return `${name} ${passed ? 'passed' : 'failed'}`;
  });
  assert.equal(shown.join(', '), expected);
});

Then(
  'the check saw the worktree at the published commit, with {string} and without {string}',
  function (kept: string, left: string) {
    const s = replayScene(this);
    assert.equal(left, this.state['left']);
    assert.deepEqual(s.seen, [`${s.commit} ${kept}`]);
    assert.deepEqual(s.played, [{ name: 'one', passed: true, stopped: false, durationSeconds: 60 }]);
    assert.equal(s.told, '');
  },
);

Then(
  /^the worktree is back on (?:a|no) branch, clean, with "([^"]*)"$/,
  function (this: DeliverWorld, file: string) {
    const h = real(this);
    assert.equal(position(h), replayScene(this).position);
    assert.equal(h.git(h.work, 'status', '--porcelain'), '');
    assert.ok(existsSync(join(h.work, file)));
  },
);

Then('the operator was told {string}', function (line: string) {
  assert.equal(replayScene(this).told, `${line}\n`);
});

Then('the replay of {string} throws {string}', async function (names: string, message: string) {
  const s = replayScene(this);
  await assert.rejects(s.replay.play(s.commit, declared(names)), { message });
});

Then(
  'the replay of {string} on an unknown commit throws {string}',
  async function (names: string, message: string) {
    await assert.rejects(replayScene(this).replay.play(unknownCommit, declared(names)), { message });
  },
);

Then('a replay by a program that does not exist throws {string}', async function (message: string) {
  const replay = new WorktreeReplay(
    temporaryDirectory(this),
    '/no/such/git',
    () => Promise.reject(new Error('no check')),
    { write: () => undefined },
    new EventEmitter(),
  );
  await assert.rejects(replay.play(unknownCommit, []), { message });
});

Then('no handler of an interruption is left', function () {
  const { signals } = replayScene(this);
  assert.deepEqual([signals.listenerCount('SIGINT'), signals.listenerCount('SIGTERM')], [0, 0]);
});

Then('the check {string} alone was played', function (name: string) {
  const s = replayScene(this);
  assert.equal(s.seen.length, 1);
  assert.deepEqual(s.played![1], { name: 'two', passed: false, stopped: true, durationSeconds: 0 });
  assert.equal(s.played![0]!.name, name);
});
