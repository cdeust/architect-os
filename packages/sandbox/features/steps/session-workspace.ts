import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { bindFrozenLauncher, bindSessionWorkspace, engineSettings } from '../../src/srt-runner.js';
import { PROFILE_VARIABLES, type SrtSettings } from '../../src/profile.js';
import { Then } from './helpers.js';

Then('native session settings preserve every filesystem rule as exact paths', function () {
  const settings: SrtSettings = {
    network: { allowedDomains: ['api.invalid'], deniedDomains: [] },
    filesystem: { allowRead: [], denyRead: ['/one/a[1]'], allowWrite: ['/one/b*'], denyWrite: ['/one/b*/x'] },
    allowPty: true,
  };
  assert.deepEqual(JSON.parse(engineSettings(settings)), {
    network: { allowedDomains: ['api.invalid'], deniedDomains: [] },
    filesystem: {
      allowRead: [],
      denyRead: [{ path: '/one/a[1]', literal: true }],
      allowWrite: [{ path: '/one/b*', literal: true }],
      denyWrite: [{ path: '/one/b*/x', literal: true }],
    },
    allowPty: true,
  });
});
interface Binding {
  readonly root: string;
  readonly run: string;
  readonly parent: string;
  readonly next: string;
  readonly settings: SrtSettings;
  readonly work: { repo: string; worktree: string };
}

/** What a variation expects: the reads left after the binding, or the refusal it must raise. */
interface Expectation {
  readonly refusal?: string;
  readonly expected?: string[];
}

const GRANTS = 'workspace grants writes';
const REOPENS = 'workspace reopens';

/** A variation changes the binding it receives and names what the binding must do. */
type Variation = (b: Binding) => Expectation;

const bindingOf = (): Binding => {
  const root = '/mnt/rt',
    run = root + '/run/rSelf12';
  return {
    root,
    run,
    parent: run + '/tmp/aos-sb',
    next: root + '/run/rOther1',
    settings: {
      network: { allowedDomains: [], deniedDomains: [] },
      filesystem: { allowWrite: ['/checkout'], denyRead: [], denyWrite: [] },
    },
    work: { repo: '/repository', worktree: '/checkout' },
  };
};

/** Cases that bind: the checkout is the run's own, or lies beside it without being under it. */
const BINDS: Record<string, Variation> = {
  'checkout outside the runtime': () => ({}),
  'ordinary prefix neighbour': (b) => {
    b.work.worktree = b.root + '/runner';
    b.work.repo = b.root + '/stated';
    return {};
  },
  'own checkout read fallback': (b) => {
    b.work.repo = b.run + '/fixture';
    return { expected: [b.work.repo] };
  },
  'own checkout keeps existing reads': (b) => {
    b.work.repo = b.run + '/fixture';
    b.settings.filesystem.allowRead = ['/private'];
    return { expected: ['/private', b.work.repo] };
  },
  'linked checkout and git metadata': (b) => {
    b.work.repo = b.run + '/repo';
    b.work.worktree = b.work.repo + '/.claude/worktrees/topic';
    b.settings.filesystem.allowWrite = [b.work.worktree];
    b.settings.filesystem.allowRead = [b.work.worktree];
    return { expected: [b.work.worktree, b.work.repo + '/.git'] };
  },
};

/** Cases refused because a write is granted on a collection of the runtime. */
const GRANTED: Record<string, Variation> = {
  'mutable runtime root': (b) => {
    b.settings.filesystem.allowWrite = [b.root];
    return { refusal: GRANTS };
  },
  'mutable run collection': (b) => {
    b.settings.filesystem.allowWrite = [b.root + '/run'];
    return { refusal: GRANTS };
  },
  'mutable session collection': (b) => {
    b.settings.filesystem.allowWrite = [b.parent];
    return { refusal: GRANTS };
  },
};

/** The checkout (`worktree`) or the primary repository (`repo`) a refusal names, and where it points. */
const reopening = (which: 'worktree' | 'repo', place: (b: Binding) => string): Variation => {
  return (b) => {
    b.work[which] = place(b);
    return { refusal: REOPENS };
  };
};

/** Cases refused because the checkout or the repository reopens data of the runtime. */
const REOPEN: Record<string, Variation> = {
  'foreign checkout': reopening('worktree', (b) => b.next + '/repo'),
  'foreign primary repository': reopening('repo', (b) => b.next + '/repo'),
  'shared cache': reopening('worktree', (b) => b.root + '/cache'),
  'durable state': reopening('worktree', (b) => b.root + '/state'),
  'complete current run': reopening('repo', (b) => b.run),
  'checkout contains all runtime data': reopening('worktree', () => '/mnt'),
  'checkout equals runtime root': reopening('worktree', (b) => b.root),
  'protected cache child': reopening('repo', (b) => b.root + '/cache/data'),
  'protected state child': reopening('repo', (b) => b.root + '/state/steps'),
  'run collection itself': reopening('worktree', (b) => b.root + '/run'),
  'checkout is session collection': reopening('worktree', (b) => b.parent),
};

const VARIATIONS: Record<string, Variation> = { ...BINDS, ...GRANTED, ...REOPEN };

Then('session workspace binding handles {string}', function (kind: string) {
  const variation = VARIATIONS[kind];
  if (variation === undefined) assert.fail(kind);
  const b = bindingOf();
  const { refusal, expected } = variation(b);
  const bind = () => bindSessionWorkspace(b.settings, b.work, b.root, b.run, b.parent);
  if (refusal) assert.throws(bind, new RegExp(refusal));
  else {
    bind();
    assert.deepEqual(b.settings.filesystem.allowRead, expected);
  }
});

Then('the public host template variables identify the runtime and session locations', function () {
  assert.deepEqual(PROFILE_VARIABLES, [
    'home',
    'runtime',
    'repo',
    'worktree',
    'worktreeName',
    'tmp',
    'config',
    'sandboxes',
    'inputs',
  ]);
});

Then('frozen launcher binding keeps existing reads and rejects unsafe paths', function () {
  const run = realpathSync(mkdtempSync(join(tmpdir(), 'bind-frozen-')));
  this.cleanups.push(() => rmSync(run, { recursive: true, force: true }));
  const temp = join(run, 'tmp');
  mkdirSync(temp);
  const canonical = join(temp, 'aos-launcher-Ab12Cd');
  mkdirSync(canonical);
  const settings: SrtSettings = {
    network: { allowedDomains: [], deniedDomains: [] },
    filesystem: { denyRead: [run], allowWrite: [], denyWrite: [] },
  };
  bindFrozenLauncher(settings, run, canonical);
  assert.deepEqual(settings.filesystem.allowRead, [canonical]);
  settings.filesystem.allowRead = ['/existing'];
  bindFrozenLauncher(settings, run, canonical);
  assert.deepEqual(settings.filesystem.allowRead, ['/existing', canonical]);
  const alias = join(temp, 'aos-launcher-Xy12Cd');
  symlinkSync(canonical, alias);
  const foreign = join(run, 'aos-launcher-Ab12Cd'),
    prefixed = join(temp, 'bad-aos-launcher-Ab12Cd'),
    suffixed = join(temp, 'aos-launcher-Ab12Cd-extra');
  for (const path of [foreign, prefixed, suffixed]) mkdirSync(path);
  for (const path of [alias, foreign, prefixed, suffixed])
    assert.throws(() => bindFrozenLauncher(settings, run, path), /invalid frozen launcher location/);
  settings.filesystem.allowWrite = [canonical];
  assert.throws(() => bindFrozenLauncher(settings, run, canonical), /chemin de confiance inscriptible/);
  assert.deepEqual(settings.filesystem.allowRead, ['/existing', canonical]);
});
