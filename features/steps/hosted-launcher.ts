import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { ROOT, Then } from './helpers.js';

interface Launcher {
  takeSubscription(env: Record<string, string | undefined>): () => Promise<{ accessToken: string }>;
  sessionProcess(launch: { root: string; run: string; PATH: string; worktree: string }): {
    env: Record<string, string | undefined>;
    cwd(): string;
  };
  planningWorktree(launcher: string, name: string): string;
  publicErrors(report: (entry: unknown) => void): Writable;
  stepErrors(report: (entry: unknown) => void): Writable;
}
const launcher = async (): Promise<Launcher> =>
  import(pathToFileURL(join(ROOT, 'scripts/hosted-launcher.mjs')).href);

Then(
  'the launcher takes the subscription out of its environment, and a second read is refused',
  async function () {
    const { takeSubscription } = await launcher();
    const env = { CLAUDE_CODE_OAUTH_TOKEN: 'fixture', KEPT: 'kept' };
    assert.deepEqual(await takeSubscription(env)(), { accessToken: 'fixture' });
    assert.deepEqual(env, { KEPT: 'kept' });
    assert.throws(() => takeSubscription(env), { message: 'LOOP_SUBSCRIPTION_TOKEN_INVALID' });
  },
);

Then('the process given to a session holds the admitted run and no credential of the job', async function () {
  const { sessionProcess } = await launcher();
  const { ARCHITECT_OS_RUNTIME_ROOT: root, ARCHITECT_OS_RUN_DIR: run } = process.env;
  const secrets = {
    GITHUB_TOKEN: 'private-forge',
    CLAUDE_CODE_OAUTH_TOKEN: 'private-model',
    EXTRA: 'private',
  };
  const before = Object.keys(secrets).map((name) => [name, process.env[name]] as const);
  Object.assign(process.env, secrets);
  try {
    const { env, cwd } = sessionProcess({ root: root!, run: run!, PATH: '/usr/bin', worktree: '/work' });
    assert.equal(cwd(), '/work');
    assert.equal(env['INIT_CWD'], '/work');
    assert.equal(env['PATH'], '/usr/bin');
    assert.equal(env['ARCHITECT_OS_RUN_DIR'], run);
    for (const name of Object.keys(secrets)) assert.ok(!Object.hasOwn(env, name), name);
    assert.doesNotMatch(JSON.stringify(env), /private/);
  } finally {
    for (const [name, value] of before)
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  }
});

/** A repository of one commit, away from the configuration of this machine. */
async function withRepository(use: (repo: string, git: (...args: string[]) => string) => Promise<void>) {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'hosted-launcher-')));
  const env = { PATH: process.env['PATH'], GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8' }).trim();
  try {
    git('init', '-q');
    writeFileSync(join(repo, 'file.txt'), 'content\n');
    git('add', 'file.txt');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Fixture');
    await use(repo, git);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

Then('the planning worktree of a repository is a linked, detached and clean copy of its head', async () => {
  const { planningWorktree } = await launcher();
  await withRepository(async (repo, git) => {
    const worktree = planningWorktree(repo, 'define-fixture');
    assert.equal(worktree, join(repo, '.claude/worktrees/define-fixture'));
    assert.equal(readFileSync(join(worktree, 'file.txt'), 'utf8'), 'content\n');
    assert.equal(git('-C', worktree, 'rev-parse', 'HEAD'), git('rev-parse', 'HEAD'));
    assert.equal(git('-C', worktree, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD');
    assert.equal(git('-C', worktree, 'status', '--porcelain'), '');
    assert.notEqual(git('-C', worktree, 'rev-parse', '--absolute-git-dir'), join(repo, '.git'));
  });
});

Then('a second planning worktree of the same name is refused with {string}', async (message: string) => {
  const { planningWorktree } = await launcher();
  await withRepository(async (repo) => {
    planningWorktree(repo, 'define-fixture');
    assert.throws(() => planningWorktree(repo, 'define-fixture'), { message });
  });
});

Then(
  /^the line "(.*)" of (a session|Step) gives the public log (.+)$/,
  async (line: string, writer: string, report: string) => {
    const { publicErrors, stepErrors } = await launcher();
    const said: unknown[] = [];
    const log = (writer === 'Step' ? stepErrors : publicErrors)((entry) => said.push(entry));
    await new Promise<void>((done) => log.end(line + '\n', done));
    assert.deepEqual(said, report === 'nothing' ? [] : [JSON.parse(report)]);
  },
);
