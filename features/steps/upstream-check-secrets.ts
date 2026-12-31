import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { INSTALLED_ROOT } from '../../packages/sandbox/features/steps/helpers.js';
import { argumentsOf, build, scene, TOKEN } from '../../tools/deliver/features/steps/upstream-command.js';
import { Given, ROOT, stored, Then, When } from './helpers.js';

// Steps of features/sandbox/upstream-check-secrets.feature: the real command in a process of its own, whose start alone
// says what its environment and its arguments held.

const SEARCH = 'token-search.py';

/**
 * The command from its composition root, with a git that finds the two repositories of the scenario. The sources are
 * those of the installed checkout, because the sandbox hides the folder of the run, where the mutation tool puts its
 * copy.
 */
const DRIVER = `
import { pathToFileURL } from 'node:url';
const [main, git, ...argv] = process.argv.slice(2);
const { runUpstream, upstreamDependencies } = await import(pathToFileURL(main).href);
process.exitCode = await runUpstream({ ...upstreamDependencies(process), argv, git });
`;

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

Given('the test of that project looks for a token in every process', function () {
  const { description, merged } = scene(this);
  merged[SEARCH] = readFileSync(join(ROOT, 'features/fixtures', SEARCH), 'utf8').replace('@TOKEN@', TOKEN);
  const check = { name: 'test', command: ['python3', SEARCH], limitSeconds: 600 };
  description!['requires'] = { step: { outcome: 'passed', checks: [check] }, gate: 'none', ci: 'none' };
});

When(
  /^that search runs beside a process that holds the token in its (environment|arguments)$/,
  async function (place: 'environment' | 'arguments') {
    // Node, and not a program of the system: macOS shows the environment of those to nobody.
    const wait = "process.stdin.resume(); console.log('started')";
    const holder = spawn(process.execPath, ['-e', wait, ...(place === 'arguments' ? [TOKEN] : [])], {
      env: place === 'environment' ? { GH_TOKEN: TOKEN } : {},
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    this.cleanups.push(() => void holder.kill());
    await new Promise((resolve) => holder.stdout.once('data', resolve));
    const { status, stdout, stderr } = spawnSync('python3', [SEARCH], {
      cwd: build(this).work,
      encoding: 'utf8',
    });
    this.state['run'] = { code: status, stdout, stderr } satisfies Run;
  },
);

Then('the search found the token', function () {
  const found = { code: 1, stdout: 'searched some processes: token found\n', stderr: '' };
  assert.deepEqual(this.state['run'], found);
});

When(
  /^the upstream command plays the checks in its own process(, with the token in its environment)?$/,
  { timeout: 120_000 },
  async function (token: string | null) {
    const s = scene(this);
    const { git, work } = build(this);
    // The sandbox plays a check in a linked worktree alone, as the job makes one.
    const worktree = join(work, '.claude/worktrees/upstream');
    git(work, 'worktree', 'add', '--quiet', '--detach', worktree);
    const driver = join(s.root, 'driver.mjs');
    writeFileSync(driver, DRIVER);
    // The packages come from the installed checkout too (cucumber.mjs names those of the copy).
    const packages = join(INSTALLED_ROOT, 'features/tsconfig.json');
    const env: NodeJS.ProcessEnv = { ...process.env, INIT_CWD: worktree, TSX_TSCONFIG_PATH: packages };
    // A token of the machine that runs the suite is not one of the scenario, and neither is the summary of its job.
    for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GITHUB_STEP_SUMMARY', 'GITHUB_OUTPUT']) delete env[name];
    const main = join(INSTALLED_ROOT, 'tools/deliver/src/main.ts');
    const words = argumentsOf(this, 'check step <before> <after>');
    const child = spawn(process.execPath, ['--import', 'tsx', driver, main, s.gitProgram, ...words], {
      cwd: INSTALLED_ROOT,
      env: { ...env, ...(token === null ? {} : { GH_TOKEN: TOKEN }) },
    });
    const run: Run = { code: null, stdout: '', stderr: '' };
    child.stdout.setEncoding('utf8').on('data', (text: string) => (run.stdout += text));
    child.stderr.setEncoding('utf8').on('data', (text: string) => (run.stderr += text));
    run.code = await new Promise((resolve, reject) => child.on('error', reject).on('close', resolve));
    this.state['run'] = run;
  },
);

Then('that process ended with code 0, and gave the commit to propose', function () {
  const { code, stdout, stderr } = stored<Run>(this, 'run');
  assert.equal(code, 0, stderr);
  const { commit, files } = JSON.parse(stdout) as { commit: string; files: string[] };
  assert.deepEqual(files, ['src/fix.ts', SEARCH]);
  const { git, work, hashOf } = build(this);
  assert.equal(git(work, 'rev-parse', `${commit}^`).trim(), hashOf('theirs'));
});

Then('that process ended with code 2, no check played', function () {
  const { code, stdout, stderr } = stored<Run>(this, 'run');
  assert.deepEqual([code, stdout], [2, '']);
  assert.match(stderr, /^architect-os deliver: GH_TOKEN or GITHUB_TOKEN is set/);
});
