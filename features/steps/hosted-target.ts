import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LAUNCHER_REPOSITORY, LAUNCHER_TARGET } from '@architect-os/sandbox/delivery-target';
import {
  FOREIGN,
  FOREIGN_APP,
  FOREIGN_WORKFLOW,
  foreignCaller,
  foreignDescription,
  foreignTarget,
  foreignTree,
  launcherCommit,
  type ForeignTarget,
} from '../support/foreign-target.js';
import { admittedEnvironment } from '../support/admitted-environment.js';
import type { ArchitectWorld } from '../support/world.js';
import { After } from '@cucumber/cucumber';
import { Given, ROOT, Then, When } from './helpers.js';

const WORKFLOWS = '.github/workflows/';
const TARGET = '.aos/target.json';
const LEDGER = 'reflection/errors.json';
const OTHER = 'a'.repeat(40);

interface Scene {
  files: Record<string, string>;
  /** What a scenario changes in the environment of the job; `undefined` removes a name. */
  env: Record<string, string | undefined>;
  /** What a scenario does in the folder of the job before it starts. */
  before?: (target: ForeignTarget) => void;
  target?: ForeignTarget;
  /** What the job gives the one that opens the pull request, which has no checkout. */
  output?: string;
  ended?: { status: number | null; stdout: string; stderr: string };
}
const scenes = new WeakMap<ArchitectWorld, Scene>();
const scene = (world: ArchitectWorld) => scenes.get(world)!;

After(function (this: ArchitectWorld) {
  const target = scenes.get(this)?.target;
  if (target) rmSync(target.temp, { recursive: true, force: true });
});

const place = (env: Record<string, string | undefined>) =>
  spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/place-target.mjs')], {
    cwd: ROOT,
    env,
    encoding: 'utf8',
  });

const described = (change: (target: ReturnType<typeof foreignDescription>) => void) => {
  const target = foreignDescription();
  change(target);
  return JSON.stringify(target);
};

/** The files of the target agree with each other, and with the input: only the checkout of the launcher says otherwise. */
function everywhere({ files, env }: Scene, at: string): void {
  for (const path of Object.keys(files).filter((name) => name.startsWith(WORKFLOWS)))
    files[path] = foreignCaller(at);
  env['AOS_LAUNCHER'] = at;
}

const BROKEN: Record<string, (scene: Scene) => void> = {
  'the caller names a branch of the launcher': ({ files }) =>
    (files[FOREIGN_WORKFLOW] = foreignCaller('main')),
  'the caller and the input name a branch': ({ files, env }) => {
    files[FOREIGN_WORKFLOW] = foreignCaller('main');
    env['AOS_LAUNCHER'] = 'main';
  },
  'every file and the input name a branch': (found) => everywhere(found, 'main'),
  'every file and the input name a commit this launcher is not at': (found) => everywhere(found, OTHER),
  'the caller names another commit': ({ files }) => (files[FOREIGN_WORKFLOW] = foreignCaller(OTHER)),
  'the caller names two commits': ({ files }) =>
    (files[FOREIGN_WORKFLOW] +=
      `  other:\n    uses: ${LAUNCHER_REPOSITORY}/.github/workflows/stage-delivery.yml@${OTHER}\n`),
  'the caller calls another repository': ({ files }) =>
    (files[FOREIGN_WORKFLOW] = files[FOREIGN_WORKFLOW]!.replace(LAUNCHER_REPOSITORY, 'someone/architect-os')),
  'the input names another commit': ({ env }) => (env['AOS_LAUNCHER'] = OTHER),
  'the input is empty': ({ env }) => (env['AOS_LAUNCHER'] = ''),
  'the job has no token': ({ env }) => (env['GITHUB_TOKEN'] = undefined),
  'the job names no workflow': ({ env }) => (env['GITHUB_WORKFLOW_REF'] = undefined),
  'the commit of the event is not in the repository': ({ env }) => (env['GITHUB_SHA'] = OTHER),
  'the caller is not in the commit': ({ files }) => delete files[FOREIGN_WORKFLOW],
  'no workflow is in the commit': ({ files }) => {
    for (const path of Object.keys(files).filter((name) => name.startsWith(WORKFLOWS))) delete files[path];
  },
  'the description is absent': ({ files }) => delete files[TARGET],
  'the description is not JSON': ({ files }) => (files[TARGET] = 'private text'),
  'the description names another repository': ({ files }) =>
    (files[TARGET] = described((target) => (target.repository = 'someone/other'))),
  'the description declares a gate': ({ files }) =>
    (files[TARGET] = described((target) => (target.requires.gate = { command: ['true'] }))),
  'the description names another branch': ({ files }) =>
    (files[TARGET] = described((target) => (target.destination = 'main'))),
  'the description names another remote than origin': ({ files }) =>
    (files[TARGET] = described((target) => (target.remote = 'upstream'))),
  'the description declares no CI': ({ files }) =>
    (files[TARGET] = described((target) => (target.requires.ci = 'none'))),
  'the description declares an operator': ({ files }) =>
    (files[TARGET] = described((target) => (target.requires.identity = 'operator'))),
  'the ledger of errors is absent': ({ files }) => delete files[LEDGER],
  'the ledger of errors is broken': ({ files }) => (files[LEDGER] = '{ "version": 1 }'),
  'the checkout is already there': (scene) => (scene.before = ({ temp }) => mkdirSync(join(temp, 'target'))),
};

Given('a repository in Python that calls the loop from its default branch', function () {
  scenes.set(this, {
    files: {
      ...foreignTree(launcherCommit()),
      'snakes/__init__.py': 'raise SystemExit("the code of the target ran")\n',
      '.gitattributes': '* filter=theirs\n',
    },
    env: {},
  });
});

Given(/^in this target, (.+)$/, function (kind: string) {
  const change = BROKEN[kind];
  assert.ok(change, kind);
  change(scene(this));
});

/** The way a file of the target calls the launcher, by the words of the feature. */
const CALLS: Record<string, (head: string) => string> = {
  'at a branch': (head) => call('main', head),
  'at a tag': (head) => call('v1', head),
  'at another commit': (head) => call(OTHER, head),
  'at the commit, and names another one': (head) => call(head, OTHER),
  'at the commit, and names none': (head) => call(head, head).replace(/ {4}with:\n.*\n/, ''),
  'at no commit': (head) => call('main', head).replace('@main', ''),
  'at a branch, between quotes': (head) => call('main', head).replace(/uses: (.*)/, 'uses: "$1"'),
  'at a branch, its name in capitals': (head) =>
    call('main', head).replace(LAUNCHER_REPOSITORY, 'Cdeust/Architect-OS'),
  'at a branch, in the flow style of YAML': (head) =>
    `jobs: { it: { uses: ${LAUNCHER_REPOSITORY}/a.yml@main, with: { launcher: ${head} } } }\n`,
  'in a text that is not YAML': (head) => call(head, head) + '  : [\n',
};
const call = (at: string, named: string) =>
  foreignCaller(at).replace(`launcher: ${at}`, `launcher: ${named}`);

Given(/^its "([^"]*)" calls the launcher (.+)$/, function (file: string, way: string) {
  const text = CALLS[way];
  assert.ok(text, way);
  scene(this).files[WORKFLOWS + file] = text(launcherCommit());
});

Given(
  'the project has workflows of its own, one that calls another repository at a branch and one that is not YAML',
  function () {
    const { files } = scene(this);
    files[WORKFLOWS + 'tests.yml'] =
      'jobs: { tests: { uses: someone/shared/.github/workflows/a.yml@main } }\n';
    // Another repository of the same owner, whose name begins as the one of the launcher.
    files[WORKFLOWS + 'tools.yml'] = call('main', 'main').replace(
      LAUNCHER_REPOSITORY,
      LAUNCHER_REPOSITORY + '-tools',
    );
    files[WORKFLOWS + 'odd.yml'] = 'jobs: [\n';
  },
);

When('a hosted job places its target', function () {
  const current = scene(this);
  current.target = foreignTarget(current.files, launcherCommit());
  current.before?.(current.target);
  const output = join(current.target.temp, 'output');
  current.ended = place({ ...current.target.env, GITHUB_OUTPUT: output, ...current.env });
  current.output = existsSync(output) ? readFileSync(output, 'utf8') : '';
});

Then('the checkout of the target is at the commit of the event and nothing of it ran', function () {
  const { target, ended } = scene(this);
  assert.deepEqual([ended!.status, ended!.stdout, ended!.stderr], [0, '', '']);
  const root = join(target!.temp, 'target');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  assert.equal(git('rev-parse', 'HEAD'), target!.sha);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('remote', 'get-url', 'origin'), 'https://github.com/' + FOREIGN);
  // The token of the job served one fetch: nothing the checkout holds names it.
  assert.ok(!readFileSync(join(root, '.git/config'), 'utf8').includes('offline-only'));
  assert.ok(readFileSync(join(root, 'snakes/__init__.py'), 'utf8').startsWith('raise SystemExit'));
});

const placed = async () =>
  (await import(new URL('../../scripts/hosted-target.mjs', import.meta.url).href)) as {
    jobTarget(env: object): Record<string, unknown>;
  };

Then(
  'its description names its repository, its branch and its application, out of the reach of the checkout',
  async function () {
    const { temp, env } = scene(this).target!;
    const path = join(temp, 'target.json');
    assert.equal(statSync(path).mode & 0o777, 0o400);
    assert.equal(scene(this).output, `application=${FOREIGN_APP}\n`);
    assert.deepEqual((await placed()).jobTarget(env), {
      foreign: true,
      root: join(temp, 'target'),
      path,
      repository: FOREIGN,
      destination: 'aos',
      ref: 'refs/heads/aos',
      address: 'https://github.com/' + FOREIGN,
      application: FOREIGN_APP,
      prepare: undefined,
    });
  },
);

/** A job of the launcher's own repository: `RUNNER_TEMP` names a folder it must not write in. */
const own = (temp: string) => ({
  ...admittedEnvironment(),
  PATH: process.env.PATH,
  GITHUB_REPOSITORY: LAUNCHER_REPOSITORY,
  RUNNER_TEMP: temp,
});
const NOWHERE = join(ROOT, 'no-such-folder');

When("a hosted job of the launcher's repository places its target", function () {
  const temp = mkdtempSync(join(tmpdir(), 'own-target-'));
  const output = join(temp, 'output');
  try {
    const ended = place({ ...own(NOWHERE), GITHUB_OUTPUT: output });
    scenes.set(this, { files: {}, env: {}, ended, output: readFileSync(output, 'utf8') });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

When("a hosted job of the launcher's repository names a launcher", function () {
  scenes.set(this, { files: {}, env: {}, ended: place({ ...own(NOWHERE), AOS_LAUNCHER: launcherCommit() }) });
});

Then('nothing is placed and the job works on the launcher', async function () {
  const { status, stdout, stderr } = scene(this).ended!;
  assert.deepEqual([status, stdout, stderr], [0, '', '']);
  assert.equal(scene(this).output, 'application=aos-livraison-cdeust\n');
  assert.ok(!existsSync(NOWHERE));
  const target = (await placed()).jobTarget(own(NOWHERE));
  assert.deepEqual(target, {
    foreign: false,
    root: process.cwd(),
    path: join(ROOT, LAUNCHER_TARGET),
    repository: LAUNCHER_REPOSITORY,
    destination: 'main',
    ref: 'refs/heads/main',
    address: 'https://github.com/' + LAUNCHER_REPOSITORY,
    application: 'aos-livraison-cdeust',
    prepare: undefined,
  });
});

Then('the job stops with {string} and prints nothing else', function (refusal: string) {
  const { ended, output = '' } = scene(this);
  const { status, stdout, stderr } = ended!;
  assert.deepEqual([status, stdout, stderr, output], [1, '', refusal + '\n', '']);
});
