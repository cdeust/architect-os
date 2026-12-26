import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { lstatSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Sandbox, SandboxExit, SandboxRunner } from '../../src/port.js';
import type { SrtSettings } from '../../src/profile.js';
import { sessionShell } from '../../src/session-shell.js';
import type { SrtRunnerOptions } from '../../src/srt-runner.js';
import { commitAllInFixture, gitInFixture } from '../git-fixture.js';
import { Given, PKG, Then, When, stored, type SandboxWorld } from './helpers.js';
import { descendantToken, repoOf, usePlatform, useSrt } from './runner.js';

const UNCONFINED = join(PKG, 'fixtures', 'unconfined-srt.mjs');

/** The runner of the scenario, for a worktree and for a process of the platform (module, worker). */
function useFake(world: SandboxWorld, platform: string, srtCli = UNCONFINED): void {
  const extra: Partial<SrtRunnerOptions> = {
    srtCli,
    platform: platform as NodeJS.Platform,
    variables: { authProxyPort: '9', sessionToken: 'the-token', brokerPort: '9', taskToken: 'the-token' },
  };
  usePlatform(world, extra);
  world.state['platformCwd'] = world.state['cwd'];
  world.state['platformRunner'] = world.state['runner'];
  useSrt(world, () => extra);
}

Given('a fake srt that passes its canary, on {string}', function (platform: string) {
  useFake(this, platform);
});

Given(
  'a fake srt that passes its canary, on {string}, over a repository in the folder {string}',
  function (platform: string, folder: string) {
    useFake(this, platform);
    const repo = join(repoOf(this).root, folder);
    mkdirSync(repo);
    gitInFixture(repo, ['init', '-q', '-b', 'main']);
    writeFileSync(join(repo, 'kept'), '');
    commitAllInFixture(repo, 'a file');
    gitInFixture(repo, ['worktree', 'add', '-q', '-b', 'step/x', '.claude/worktrees/x']);
    this.state['cwd'] = join(repo, '.claude', 'worktrees', 'x');
  },
);

Given(
  'a fake srt that makes {string} in its working directory, then never answers, on {string}',
  function (name: string, platform: string) {
    const srt = join(repoOf(this).root, 'repo', '.git', 'silent-srt.mjs');
    writeFileSync(
      srt,
      `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(name)}, '');\nsetInterval(() => {}, 1000);\n`,
    );
    const { worktree } = repoOf(this);
    useSrt(this, () => ({
      srtCli: srt,
      platform: platform as NodeJS.Platform,
      canaryTimeoutMs: 1500,
    }));
    assert.equal(holds(worktree, name), false);
  },
);

Given('the session starts from the folder {string} of the worktree', function (folder: string) {
  const cwd = join(repoOf(this).worktree, folder);
  mkdirSync(cwd);
  this.state['cwd'] = cwd;
});

Given(
  'the worktree holds the empty file {string} and the empty folder {string}',
  function (file: string, folder: string) {
    writeFileSync(join(repoOf(this).worktree, file), '');
    mkdirSync(join(repoOf(this).worktree, folder));
  },
);

async function outputOf(session: Sandbox): Promise<string> {
  session.stdin.end();
  session.stderr.resume();
  let out = '';
  for await (const chunk of session.stdout) out += String(chunk);
  assert.equal((await session.exited).code, 0);
  return out;
}

When('profile {string} runs a command that tells its environment', async function (profile: string) {
  const [run, cwd] =
    profile === 'worker'
      ? [stored<SandboxRunner>(this, 'platformRunner'), stored<string>(this, 'platformCwd')]
      : [stored<SandboxRunner>(this, 'runner'), stored<string>(this, 'cwd')];
  const told = `const { CLAUDE_ENV_FILE: file } = process.env;
    const text = file === undefined ? undefined : require('node:fs').readFileSync(file, 'utf8');
    console.log(JSON.stringify({ env: process.env, text }));`;
  const session = await run.start({ profile, cwd, command: ['node', '-e', told] });
  this.state['told'] = JSON.parse(await outputOf(session));
});

When('profile {string} runs {string}', async function (profile: string, script: string) {
  const session = await stored<SandboxRunner>(this, 'runner').start({
    profile,
    cwd: stored<string>(this, 'cwd'),
    command: ['sh', '-c', script],
  });
  this.state['printed'] = await outputOf(session);
});

Given('the settings of a session open {string} for reading', function (paths: string) {
  this.state['settings'] = {
    filesystem: {
      ...(paths === 'nothing' ? {} : { allowRead: paths.split(',') }),
      denyRead: [],
      allowWrite: [],
      denyWrite: [],
    },
  };
});

When('the adapter prepares its shell with the folder {string}', function (name: string) {
  const root = realpathSync(repoOf(this).root);
  this.state['opened'] = root;
  sessionShell(
    stored<SrtSettings>(this, 'settings'),
    {},
    { on: 'linux', cwd: root, worktree: undefined, folder: join(root, name) },
  );
  assert.ok(holds(root, name));
});

Then('the settings open {string} for reading', function (paths: string) {
  const { allowRead } = stored<SrtSettings>(this, 'settings').filesystem;
  assert.deepEqual(
    allowRead?.map((path) => path.replace(stored<string>(this, 'opened'), '')),
    paths.split(','),
  );
});

interface Told {
  readonly env: Record<string, string>;
  readonly text?: string;
}

Then(
  /^its (CLAUDE_CODE_SUBPROCESS_ENV_SCRUB|GIT_CONFIG_COUNT) is "(.*)"$/,
  function (name: string, value: string) {
    assert.equal(stored<Told>(this, 'told').env[name] ?? 'none', value);
  },
);

Then('the file read before each command says {string}', function (text: string) {
  assert.equal(stored<Told>(this, 'told').text?.trimEnd() ?? 'none', text);
});

Then('the session printed {string}', function (text: string) {
  assert.equal(stored<string>(this, 'printed').trimEnd(), text);
});

function holds(folder: string, name: string): boolean {
  return lstatSync(join(folder, name), { throwIfNoEntry: false }) !== undefined;
}

Then('the worktree still holds {string}', function (names: string) {
  const { worktree } = repoOf(this);
  assert.deepEqual(
    names.split(', ').filter((name) => !holds(worktree, name)),
    [],
  );
});

Then('the worktree does not hold {string}', function (names: string) {
  const { worktree } = repoOf(this);
  assert.deepEqual(
    names.split(', ').filter((name) => holds(worktree, name)),
    [],
  );
});

const entries = (folder: string): string[] => readdirSync(folder, { recursive: true }).map(String).sort();

Given('I note every file and folder of the worktree', function () {
  this.state['noted'] = entries(repoOf(this).worktree);
});

When('I wait for the hostile script, then kill srt and its command', async function () {
  await once(stored<Sandbox>(this, 'sandbox').stdout, 'data');
  // The arguments of srt, of the shell it starts and of its command all hold the token of the scenario.
  execFileSync('pkill', ['-KILL', '-f', descendantToken(this)]);
});

Then('the sandbox was killed', async function () {
  const exit: SandboxExit = await stored<Sandbox>(this, 'sandbox').exited;
  assert.deepEqual(exit, { code: null, signal: 'SIGKILL' });
});

Then('the worktree holds what I noted, and nothing else', function () {
  assert.deepEqual(entries(repoOf(this).worktree), stored<string[]>(this, 'noted'));
});
