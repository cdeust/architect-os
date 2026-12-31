import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { PlayTargetCheck } from '@architect-os/sandbox/target-checks';
import type { Preparation } from '../../src/domain/target.js';
import type { Replay, ReplayedCheck } from '../../src/domain/upstream-ports.js';
import { Journal } from '../../src/infrastructure/in-memory-journal.js';
import { InMemoryReplay } from '../../src/infrastructure/in-memory-replay.js';
import { prepareProject } from '../../src/infrastructure/project-preparation.js';
import { WorktreeReplay } from '../../src/infrastructure/worktree-replay.js';
import { temporaryDirectory } from './fixtures.js';
import { Given, Then, When, type DeliverWorld } from './support.js';
import {
  list,
  real,
  shareEntries,
  startHistory,
  UNKNOWN_COMMIT,
  type GitHistory,
} from './upstream-history.js';

// The checks replayed on the commit to propose: the worktree of a real repository, and the in-memory double.

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
type Signal = (typeof SIGNALS)[number];

interface ReplayScene {
  replay: Replay;
  commit: string;
  failing(name: string): void;
  played?: readonly ReplayedCheck[];
  /** What a check of the real adapter does besides passing. */
  acts: Map<string, 'fails' | 'throws' | 'lasts' | 'starts' | Signal>;
  signals: EventEmitter;
  /** The commands that prepare the project, each a line of sh where `ENVIRONMENT` is the folder they declare. */
  commands: string[][];
  /** The folder of the job. */
  temp: string;
  told: string;
  seen: string[];
  position: string;
}

const replayScene = (world: DeliverWorld): ReplayScene => world.state['replay'] as ReplayScene;

const position = ({ git, work }: GitHistory): string => git(work, 'log', '-1', '--format=%H %D');

/** A check of the real adapter: it records where the worktree is, then does what the scenario says. */
function scriptedCheck(h: GitHistory, scene: ReplayScene, left: string): PlayTargetCheck {
  return async ({ name, command, limitSeconds }, schedule) => {
    assert.deepEqual(command, ['npm', 'test']);
    const act = scene.acts.get(name);
    const files = ['node_modules/dep/index.js', left].filter((path) => existsSync(join(h.work, path)));
    scene.seen.push([h.git(h.work, 'rev-parse', 'HEAD').trim(), ...files].join(' '));
    if (act === 'throws') throw new Error('no sandbox');
    if (act === 'starts') scene.signals.emit('SIGINT');
    const stopped = await new Promise<boolean>((resolve) => {
      const cancel = schedule(() => resolve(true), act === 'lasts' ? 1 : limitSeconds * 1000);
      if (act === 'lasts') return;
      if (SIGNALS.some((name) => name === act)) scene.signals.emit(act!);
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
  writeFileSync(join(h.writer, '.gitignore'), 'node_modules/\n*.log\n*.yml\n');
  h.commit('proposed', [], ['README.md']);
  h.commit('merged', ['proposed'], [left]);
  h.git(h.work, 'checkout', '--quiet', '-B', 'merged', h.hashOf('merged'));
  if (detached) h.git(h.work, 'checkout', '--quiet', '--detach');
  const scene: ReplayScene = {
    replay: {} as Replay,
    commit: h.hashOf('proposed'),
    failing: (name) => void scene.acts.set(name, 'fails'),
    acts: new Map(),
    signals: new EventEmitter(),
    commands: [],
    temp: temporaryDirectory(world),
    told: '',
    seen: [],
    position: position(h),
  };
  scene.replay = replayOf(h, scene, left);
  return scene;
}

const replayOf = (h: GitHistory, scene: ReplayScene, left: string, prepare?: Preparation): Replay =>
  new WorktreeReplay(
    h.work,
    'git',
    scriptedCheck(h, scene, left),
    { write: (text) => (scene.told += text) },
    scene.signals,
    prepare,
    scene.temp,
  );

function inMemoryReplay(): ReplayScene {
  const replay = new InMemoryReplay(new Journal());
  return {
    replay,
    commit: UNKNOWN_COMMIT,
    failing: (name) => void replay.failing.add(name),
    acts: new Map(),
    signals: new EventEmitter(),
    commands: [],
    temp: '',
    told: '',
    seen: [],
    position: '',
  };
}

Given(
  /^the (in-memory|worktree) replay of a commit to propose without "([^"]*)", on (a|no) branch$/,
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

Given('that commit has a submodule {string} at {string}', function (path: string, label: string) {
  const h = real(this);
  shareEntries(h, 'composed', 'proposed', `160000 commit ${h.hashOf(label)}\t${path}\0`);
  replayScene(this).commit = h.hashOf('composed');
});

const environmentOf = ({ temp }: ReplayScene): string => join(temp, 'environment');

Given('the project is prepared by {string}', function (line: string) {
  const s = replayScene(this);
  const filled = line
    .replaceAll('ENVIRONMENT', environmentOf(s))
    .replace('REMOTE', real(this).remote)
    .replace('COMMIT', 'git -c user.name=x -c user.email=x@example.invalid commit -q -m own');
  s.commands.push(filled.startsWith('/no/such') ? [filled] : ['sh', '-c', filled]);
  s.replay = replayOf(real(this), s, this.state['left'] as string, {
    environment: environmentOf(s),
    commands: s.commands,
  });
});

Then(
  /^the preparation of (a folder that is no checkout|a checkout by a program that does not exist) throws "([^"]*)"$/,
  async function (this: DeliverWorld, where: string, message: string) {
    const root = temporaryDirectory(this);
    const environment = join(root, 'aos-environment');
    mkdirSync(environment);
    const git = where.startsWith('a folder') ? 'git' : '/no/such/git';
    const place = { root, temp: root, git, stderr: { write: () => undefined } };
    await assert.rejects(prepareProject({ environment, commands: [] }, place), { message });
  },
);

Then('the environment holds nothing', function () {
  assert.deepEqual(readdirSync(environmentOf(replayScene(this))), []);
});

Then(
  'the commands were told a new home, a new temporary folder, the programs of the machine, LANG and CI alone',
  function () {
    const s = replayScene(this);
    const lines = readFileSync(join(environmentOf(s), 'told'), 'utf8')
      .trimEnd()
      .split('\n');
    // The shell sets its own, and macOS one of the user.
    const own = ['PWD', 'OLDPWD', 'SHLVL', '_', '__CF_USER_TEXT_ENCODING'];
    const told = Object.fromEntries(
      lines.map((line) => line.split(/=(.*)/s).slice(0, 2)).filter(([name]) => !own.includes(name!)),
    ) as Record<string, string>;
    const { HOME, TMPDIR, ...others } = told;
    assert.deepEqual(others, {
      PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      LANG: 'C.UTF-8',
      CI: 'true',
    });
    for (const [folder, name] of [
      [HOME, 'home'],
      [TMPDIR, 'tmp'],
    ]) {
      assert.equal(dirname(dirname(folder!)), s.temp);
      assert.match(folder!, new RegExp(`/prepare-[^/]+/${name}$`));
      assert.deepEqual(readdirSync(folder!), []);
    }
  },
);

Then('no check was played on it', function () {
  assert.deepEqual(replayScene(this).seen, []);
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
  /^the process is interrupted by (SIGINT|SIGTERM|SIGHUP) during the check "([^"]*)"$/,
  function (this: DeliverWorld, signal: Signal, name: string) {
    replayScene(this).acts.set(name, signal);
  },
);

Given('the process is interrupted by SIGINT before the check {string} can end', function (name: string) {
  replayScene(this).acts.set(name, 'starts');
});

Given('a tag bears the name of that branch', function () {
  const { git, work } = real(this);
  git(work, 'tag', git(work, 'symbolic-ref', '--short', 'HEAD').trim(), 'HEAD^');
  replayScene(this).position = position(real(this));
});

const declared = (names: string) =>
  list(names).map((name) => ({ name, command: ['npm', 'test'], limitSeconds: 60 }));

When('the checks {string} are replayed', async function (names: string) {
  const s = replayScene(this);
  s.played = await s.replay.play(s.commit, declared(names));
});

When(
  'the checks {string} are replayed, the scenario noting where the worktree is when the host starts and stops listening',
  async function (names: string) {
    const s = replayScene(this);
    const listening: string[] = [];
    for (const event of ['newListener', 'removeListener'])
      s.signals.on(event, () => listening.push(position(real(this))));
    await s.replay.play(s.commit, declared(names));
    this.state['listening'] = listening;
  },
);

Then('the host listened from the branch to the branch', function () {
  const listening = this.state['listening'] as string[];
  assert.ok(listening.length >= 2 * SIGNALS.length);
  assert.deepEqual([...new Set(listening)], [replayScene(this).position]);
});

Then('the replayed checks are {string}', function (expected: string) {
  const shown = replayScene(this).played!.map(({ name, passed, stopped }) => {
    if (stopped) return `${name} stopped`;
    return `${name} ${passed ? 'passed' : 'failed'}`;
  });
  assert.equal(shown.join(', '), expected);
});

Then(
  'the check saw the worktree at the commit to propose, with {string} and without {string}',
  function (kept: string, left: string) {
    const s = replayScene(this);
    assert.equal(left, this.state['left']);
    assert.deepEqual(s.seen, [`${s.commit} ${kept}`]);
    assert.deepEqual(s.played, [{ name: 'one', passed: true, stopped: false, durationSeconds: 60 }]);
    assert.equal(s.told, '');
  },
);

Then(
  /^the worktree is back on (?:a|no) branch(, clean)?, with "([^"]*)"$/,
  function (this: DeliverWorld, clean: string | null, file: string) {
    const h = real(this);
    assert.equal(position(h), replayScene(this).position);
    if (clean !== null) assert.equal(h.git(h.work, 'status', '--porcelain'), '');
    assert.ok(existsSync(join(h.work, file)));
  },
);

Then('the log was told {string}', function (line: string) {
  assert.equal(replayScene(this).told, `${line}\n`);
});

Then('the log was told:', function (line: string) {
  const s = replayScene(this);
  assert.equal(s.told, `${line.replaceAll('ENVIRONMENT', environmentOf(s))}\n`);
});

Then('the replay of {string} throws {string}', async function (names: string, message: string) {
  const s = replayScene(this);
  await assert.rejects(s.replay.play(s.commit, declared(names)), { message });
});

Then(
  'the replay of {string} on an unknown commit throws {string}',
  async function (names: string, message: string) {
    await assert.rejects(replayScene(this).replay.play(UNKNOWN_COMMIT, declared(names)), { message });
  },
);

Then('a replay by a program that does not exist throws {string}', async function (message: string) {
  const replay = new WorktreeReplay(
    temporaryDirectory(this),
    '/no/such/git',
    () => Promise.reject(new Error('no check')),
    { write: () => undefined },
    new EventEmitter(),
    undefined,
    '/no/such/folder',
  );
  await assert.rejects(replay.play(UNKNOWN_COMMIT, []), { message });
});

Then('no handler of an interruption is left', function () {
  const { signals } = replayScene(this);
  assert.deepEqual(signals.eventNames(), []);
});

Then('the log was told nothing', function () {
  assert.equal(replayScene(this).told, '');
});

Then('the check {string} alone was played', function (name: string) {
  const s = replayScene(this);
  assert.equal(s.seen.length, 1);
  assert.deepEqual(s.played![1], { name: 'two', passed: false, stopped: true, durationSeconds: 0 });
  assert.equal(s.played![0]!.name, name);
});
