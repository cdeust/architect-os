// The two jobs of scripts/target-environment.mjs on a target placed by scripts/place-target.mjs, each with a folder of
// its own as RUNNER_TEMP: what one leaves reaches the other as the artifact of the workflow does.
import { After } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withInput } from '@architect-os/sandbox/child-input';
import { admittedEnvironment } from '../support/admitted-environment.js';
import {
  foreignDescription,
  foreignTarget,
  foreignTree,
  launcherCommit,
  type ForeignTarget,
} from '../support/foreign-target.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When } from './helpers.js';

interface Ended {
  status: number | null;
  stdout: string;
  stderr: string;
}
interface Scene {
  /** The folder that holds the environment, and nothing else of the scenario. */
  home: string;
  environment: string;
  commands: string[][] | undefined;
  secrets: Record<string, string>;
  target?: ForeignTarget;
  build?: string;
  installed?: Ended;
  restored?: Ended;
  /** The output `sha256` of the job without a secret, as the workflow hands it over. */
  digest: string;
}
const scenes = new WeakMap<ArchitectWorld, Scene>();
const scene = (world: ArchitectWorld) => scenes.get(world)!;

After(function (this: ArchitectWorld) {
  const found = scenes.get(this);
  for (const folder of [found?.home, found?.target?.temp, found?.build])
    if (folder) rmSync(folder, { recursive: true, force: true });
});

const script = (name: string, args: string[], env: Record<string, string | undefined>): Ended =>
  spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts', name), ...args], {
    cwd: ROOT,
    env,
    encoding: 'utf8',
  });
const archiveOf = (temp: string) => join(temp, 'environment', 'environment.tar');

/** A Python environment with one module in it, installed without the network. */
export const pythonCommands = (environment: string): string[][] => [
  ['python3', '-m', 'venv', '--without-pip', environment],
  [
    environment + '/bin/python',
    '-c',
    "import pathlib, sysconfig; pathlib.Path(sysconfig.get_path('purelib'), 'scales.py').write_text('COUNT = 7\\n')",
  ],
];

Given('a target in Python that declares how its project is installed', function () {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'environment-')));
  const environment = join(home, 'aos-environment');
  scenes.set(this, { home, environment, commands: pythonCommands(environment), secrets: {}, digest: '' });
});

const shell = (text: string) => ['/bin/sh', '-c', text];

Given('its commands write what they find in their environment', function () {
  const found = scene(this);
  found.commands = [shell(`mkdir '${found.environment}' && env > '${found.environment}/seen'`)];
});

const SECRETS = {
  CLAUDE_CODE_OAUTH_TOKEN: 'subscription-fixture',
  GITHUB_TOKEN: 'job-fixture',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'identity-fixture',
  AOS_DELIVERY_APP_PRIVATE_KEY: 'application-fixture',
};
Given('the job was given secrets by mistake', function () {
  scene(this).secrets = SECRETS;
});

Given('it declares no installation', function () {
  scene(this).commands = undefined;
});

Given('a command of the target fails', function () {
  scene(this).commands!.push(['false']);
});
Given('a command of the target does not exist', function () {
  scene(this).commands = [['no-such-program-of-a-target']];
});
Given('its commands fill another folder', function () {
  scene(this).commands = [['true']];
});
Given('a command changes a file of the project', function () {
  scene(this).commands!.push(shell('echo changed >> .aos/target.json'));
});
Given('its environment is there before the job', function () {
  mkdirSync(scene(this).environment);
});
Given('its environment is in the folder of the job', function () {
  scene(this).environment = '${temp}/aos-environment';
});
Given('its environment is in the launcher', function () {
  scene(this).environment = join(ROOT, 'aos-environment');
});
Given('its environment is reached through a link', function () {
  const found = scene(this);
  mkdirSync(join(found.home, 'real'));
  symlinkSync('real', join(found.home, 'link'));
  found.environment = join(found.home, 'link', 'aos-environment');
});
Given('a command of the target prints an order to the runner', function () {
  scene(this).commands!.push(shell("echo '::add-mask::the ##[add-mask]the'"));
});

/** The target, placed in the folder of a job; `temp` names that folder when the description has to. */
function placed(found: Scene): ForeignTarget {
  const { commands, environment } = found;
  const declared = commands && { prepare: { environment: environment.replace('${temp}', '/tmp'), commands } };
  const head = launcherCommit();
  const target = foreignTarget(foreignTree(head, { ...foreignDescription(), ...declared }), head);
  const { status, stderr } = script('place-target.mjs', [], target.env);
  assert.deepEqual([status, stderr], [0, '']);
  if (environment.startsWith('${temp}')) inFolderOf(target);
  return target;
}

/** GitHub gives the folder of a job its path: the description can name it only once the scenario knows it. */
function inFolderOf({ temp }: ForeignTarget): void {
  const path = join(temp, 'target.json');
  const text = readFileSync(path, 'utf8').replaceAll(
    '"/tmp/aos-environment"',
    JSON.stringify(join(temp, 'aos-environment')),
  );
  rmSync(path);
  writeFileSync(path, text);
}

When('the job without a secret installs the project', function () {
  const found = scene(this);
  const target = (found.target = placed(found));
  const output = join(target.temp, 'output');
  const env = { ...target.env, ...found.secrets, GITHUB_OUTPUT: output };
  found.installed = script('target-environment.mjs', ['prepare'], env);
  const said = existsSync(output) ? readFileSync(output, 'utf8') : '';
  if (said) assert.match(said, /^sha256=[0-9a-f]{64}\n$/);
  found.digest = said.slice('sha256='.length).trim();
});

/** The job that builds: another machine, which has the archive and the placed target, and no environment. */
When('the job that builds puts the environment back', function () {
  const found = scene(this);
  const { target, installed } = found;
  assert.equal(installed!.status, 0, installed!.stderr);
  const build = (found.build = realpathSync(mkdtempSync(join(tmpdir(), 'build-job-'))));
  for (const name of ['target', 'target.json', 'environment'])
    cpSync(join(target!.temp, name), join(build, name), { recursive: true, verbatimSymlinks: true });
  if (!existsSync(join(found.home, 'kept'))) rmSync(found.environment, { recursive: true });
  const env = { ...target!.env, RUNNER_TEMP: build, ENVIRONMENT_SHA256: found.digest };
  found.restored = script('target-environment.mjs', ['restore'], env);
});

Then('the project of the target runs with the packages of its environment', function () {
  const { environment, restored, build } = scene(this);
  assert.deepEqual([restored!.status, restored!.stdout, restored!.stderr], [0, '', '']);
  const program = 'import scales, snakes; print(snakes.length(scales.COUNT))';
  const said = execFileSync(environment + '/bin/python', ['-c', program], {
    cwd: join(build!, 'target'),
    env: { PYTHONPATH: '.', PYTHONDONTWRITEBYTECODE: '1' },
    encoding: 'utf8',
  });
  assert.equal(said, '14\n');
});

Then('the commands were told PATH, HOME, TMPDIR, LANG and CI alone', function () {
  const { environment, restored, installed, target } = scene(this);
  assert.equal(restored!.status, 0, restored!.stderr);
  const seen = readFileSync(join(environment, 'seen'), 'utf8').trim().split('\n');
  // The shell itself writes PWD, SHLVL and `_`: it was not told them.
  const told = seen
    .map((line) => line.split('=')[0]!)
    .filter((name) => !['PWD', 'SHLVL', '_', 'OLDPWD'].includes(name));
  assert.deepEqual(told.filter((name) => !name.startsWith('__CF')).sort(), [
    'CI',
    'HOME',
    'LANG',
    'PATH',
    'TMPDIR',
  ]);
  const home = seen.find((line) => line.startsWith('HOME='))!.slice('HOME='.length);
  assert.ok(home.startsWith(target!.temp + '/prepare-') && home.endsWith('/home'), home);
  assert.deepEqual(readdirSync(home), []);
  for (const secret of [...Object.values(SECRETS), 'offline-only'])
    assert.ok(!(seen.join('\n') + installed!.stderr + installed!.stdout).includes(secret), secret);
});

Then('the job leaves no archive', function () {
  const { installed, target, digest } = scene(this);
  assert.deepEqual([installed!.status, installed!.stderr, digest], [0, '', '']);
  assert.ok(!existsSync(archiveOf(target!.temp)));
});
Then('the job that builds puts nothing back', function () {
  const { target, home } = scene(this);
  const ended = script('target-environment.mjs', ['restore'], { ...target!.env, ENVIRONMENT_SHA256: '' });
  assert.deepEqual([ended.status, ended.stderr, readdirSync(home)], [0, '', []]);
});

const lastLine = (text: string) => text.trimEnd().split('\n').at(-1);
Then('the installation stops with {string} and leaves no digest', function (refusal: string) {
  const { installed, digest, target } = scene(this);
  assert.deepEqual([installed!.status, installed!.stdout, digest], [1, '', '']);
  assert.equal(lastLine(installed!.stderr), refusal);
  assert.ok(!existsSync(archiveOf(target!.temp)));
  assert.ok(!existsSync(join(ROOT, 'aos-environment')));
});

When('a byte of the archive changed', function () {
  appendFileSync(archiveOf(scene(this).target!.temp), '\0');
});
When('the workflow names no digest', function () {
  scene(this).digest = '';
});
When('the archive is a link', function () {
  const { target, home } = scene(this);
  const archive = archiveOf(target!.temp);
  renameSync(archive, join(home, 'archive'));
  symlinkSync(join(home, 'archive'), archive);
});
When('the environment is already there', function () {
  writeFileSync(join(scene(this).home, 'kept'), '');
});

Then('nothing is put back, for {string}', function (refusal: string) {
  const { restored, environment, home } = scene(this);
  assert.deepEqual([restored!.status, restored!.stdout, restored!.stderr], [1, '', refusal + '\n']);
  assert.equal(existsSync(environment), existsSync(join(home, 'kept')));
});

/** What a program can write in an archive and `tar` itself would not: the names are given to Python as they are. */
const MEMBERS: Record<string, string> = {
  'a name that goes up': "add('../escaped')",
  'an absolute name': "add(out + '/escaped')",
  'a file under a link it brings': "link('door', out); add('door/escaped')",
};
When(/^its archive is one with (.+)$/, function (member: string) {
  const found = scene(this);
  const calls = MEMBERS[member];
  assert.ok(calls, member);
  const archive = archiveOf(found.target!.temp);
  const program = `import io, sys, tarfile
archive, out = sys.argv[1:]
with tarfile.open(archive, 'w') as tar:
    def add(name):
        info = tarfile.TarInfo(name); info.size = 4; tar.addfile(info, io.BytesIO(b'text'))
    def link(name, to):
        info = tarfile.TarInfo(name); info.type = tarfile.SYMTYPE; info.linkname = to; tar.addfile(info)
    ${calls}
`;
  const made = withInput(program, (stdin) =>
    spawnSync('python3', ['-I', '-', archive, found.home], {
      stdio: [stdin, 'pipe', 'pipe'],
      encoding: 'utf8',
    }),
  );
  assert.equal(made.status, 0, made.stderr);
  // The digest is right: the job that made the archive ran the code of the target.
  found.digest = createHash('sha256').update(readFileSync(archive)).digest('hex');
});

Then('nothing is written out of the environment', function () {
  const { home, restored } = scene(this);
  assert.ok(!existsSync(join(home, 'escaped')));
  assert.deepEqual(readdirSync(home), ['aos-environment']);
  assert.ok([0, 1].includes(restored!.status!), restored!.stderr);
});

Then('the log of the job holds that line quoted', function () {
  const { installed } = scene(this);
  assert.equal(installed!.status, 0, installed!.stderr);
  assert.ok(!/^::|##\[/m.test(installed!.stderr + installed!.stdout));
  const said = installed!.stderr
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line) as { said: string });
  assert.equal(said.at(-1)!.said, '::add-mask::the ##[add-mask]the\n');
});

When("a job of the launcher's repository asks for an environment", function () {
  const env = { ...admittedEnvironment(), PATH: process.env.PATH, RUNNER_TEMP: scene(this).home };
  scene(this).restored = script('target-environment.mjs', ['prepare'], env);
});
Then('it stops with {string}', function (refusal: string) {
  const { restored } = scene(this);
  assert.deepEqual([restored!.status, restored!.stdout, restored!.stderr], [1, '', refusal + '\n']);
});
