// The checks of a change as a Step starts them (features/sandbox/change-check.feature): the frozen copy of the
// launcher, the profile `checker`, the real srt, and the entry `aos` of this repository in a project of one package.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { CHANGE_PROJECT } from '../../packages/sandbox/features/change-project.js';
import { commitAllInFixture, gitInFixture } from '../../packages/sandbox/features/git-fixture.js';
import { INSTALLED_PKG, INSTALLED_ROOT } from '../../packages/sandbox/features/steps/helpers.js';
import { srtOptions } from '../../packages/sandbox/src/code-tool.js';
import { requiredStepChecks } from '../../packages/sandbox/src/launcher-delivery-target.js';
import { checkOutcome } from '../../packages/sandbox/src/pass-end.js';
import { SrtSandboxRunner } from '../../packages/sandbox/src/srt-runner.js';
import { freezeStepLauncher, stepAdmissionAuthority } from '../../packages/sandbox/src/step-admission.js';
import type { CheckOutcome } from '../../packages/sandbox/src/step-checks.js';
import { checkInput, checkVariables, sandboxCheck } from '../../packages/sandbox/src/step-tool.js';
import { readChange, type TreeChange } from '../../packages/sandbox/src/tree-fingerprint.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, stored, Then, When } from './helpers.js';

interface Checked {
  readonly worktree: string;
  readonly start: string;
  change?: TreeChange;
  readonly played: Map<string, CheckOutcome & { readonly command: readonly string[] }>;
}
const KEY = 'the checked project';

/** What the entry of this repository reads before it starts a program. */
const ENTRY = [
  'aos',
  '.nvmrc',
  'rattle/tables/launch_account.tsv',
  'tools/runtime/package.json',
  'tools/runtime/admission.json',
  'tools/runtime/node-locations',
  'tools/runtime/node-bundle-pins',
  'tools/runtime/account.sh',
  'tools/runtime/bundled-node.sh',
  'tools/runtime/src',
];
/** The program of the checks, what it reads, and the profile it runs in: a part of what a Step freezes. */
const FROZEN = ['change-check.mjs', 'src/change-check.ts', 'git-closed.json', 'profiles/checker.json'];

Given(
  'a Step works on a project of one package that starts its programs with the entry of this repository',
  function () {
    const repository = realpathSync(mkdtempSync(join(tmpdir(), 'aos-checked-')));
    this.cleanups.push(() => rmSync(repository, { recursive: true, force: true }));
    for (const [path, text] of Object.entries(CHANGE_PROJECT)) {
      mkdirSync(dirname(join(repository, path)), { recursive: true });
      writeFileSync(join(repository, path), text);
    }
    for (const path of ENTRY) cpSync(join(INSTALLED_ROOT, path), join(repository, path), { recursive: true });
    gitInFixture(repository, ['init', '-q']);
    commitAllInFixture(repository, 'start');
    const start = gitInFixture(repository, ['rev-parse', 'HEAD']).trim();
    // A Step works in a linked worktree: the runner refuses the main checkout of a repository.
    const worktree = join(repository, '.claude', 'worktrees', 'step');
    gitInFixture(repository, ['worktree', 'add', '-q', '--detach', worktree]);
    this.state[KEY] = { worktree, start, played: new Map() } satisfies Checked;
  },
);

When(
  'the Step sets the answer of the project to {int} and adds the scenario {string}',
  function (answer: number, step: string) {
    const { worktree } = stored<Checked>(this, KEY);
    writeFileSync(join(worktree, 'packages/core/src/index.ts'), `export const answer: number = ${answer};\n`);
    writeFileSync(
      join(worktree, 'features/answer.feature'),
      `Feature: the answer\n  Scenario: the change\n    Then ${step}\n`,
    );
  },
);

/**
 * What the sandbox reads comes from the installed checkout: the mutation tool plays the scenarios from a copy in the
 * folder of the run, which the profile `checker` does not let a check read, and whose sources are instrumented.
 */
const installed = {
  canaryProbe: join(INSTALLED_PKG, 'src', 'canary-probe.mjs'),
  modules: join(INSTALLED_ROOT, 'node_modules'),
};

/** The folder that stands for the authority of the account: a machine has one once a Step was admitted on it. */
function authorityOf(world: ArchitectWorld): string {
  const authority = mkdtempSync(join(tmpdir(), 'aos-authority-'));
  world.cleanups.push(() => rmSync(authority, { recursive: true, force: true }));
  return authority;
}

/** Plays the checks of the target as a Step does, `authority` taking the place of the one of the account. */
async function playChecks(world: ArchitectWorld, authority: string): Promise<void> {
  const checked = stored<Checked>(world, KEY);
  const { worktree, start, played } = checked;
  const target = JSON.parse(readFileSync(join(ROOT, 'tools/deliver/targets/architect-os.json'), 'utf8'));
  const checks = requiredStepChecks(target);
  assert.ok(checks !== 'none');
  const files = FROZEN.map((file) => [file, readFileSync(join(INSTALLED_PKG, file), 'utf8')]);
  const { dir, dispose } = freezeStepLauncher(Object.fromEntries(files), worktree);
  world.cleanups.push(dispose);
  const proc = {
    env: { ...process.env, PATH: [dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter) },
    execPath: process.execPath,
  } as unknown as Parameters<typeof srtOptions>[0];
  const options = {
    ...srtOptions(proc, checkVariables(undefined, dir), dir),
    canaryProbe: installed.canaryProbe,
  };
  const ofAccount = stepAdmissionAuthority();
  assert.ok(options.trusted.includes(ofAccount));
  const trusted = options.trusted.map((path) => (path === ofAccount ? authority : path));
  checked.change = readChange(worktree, start);
  for (const check of checks) {
    assert.ok(typeof check === 'object');
    const { name, command, limitSeconds } = check;
    const runner = new SrtSandboxRunner({ ...options, trusted });
    const facts = JSON.parse(checkInput(command, limitSeconds, checked.change, Date.now()));
    const input = JSON.stringify({ ...facts, modules: installed.modules });
    const outcome = await sandboxCheck(runner, worktree, undefined, input)(command, limitSeconds);
    played.set(name, { ...outcome, command });
  }
}

When(
  'the host plays the checks the target asks for, each in its sandbox',
  { timeout: 300_000 },
  async function (this: ArchitectWorld) {
    await playChecks(this, authorityOf(this));
  },
);

Then('no check starts in a sandbox once the authority of the account is gone', async function () {
  const authority = authorityOf(this);
  rmSync(authority, { recursive: true });
  await assert.rejects(playChecks(this, authority), {
    code: 'ISOLATION_UNAVAILABLE',
    message: `ISOLATION_UNAVAILABLE: chemin de confiance absent : ${authority}`,
  });
  assert.equal(stored<Checked>(this, KEY).played.size, 0);
});

Then(
  'the check {string} exits with {int}, says of the change {string}, and its output holds:',
  function (name: string, code: number, said: string, text: string) {
    const { played, change } = stored<Checked>(this, KEY);
    const outcome = played.get(name);
    assert.ok(outcome, name);
    assert.deepEqual([outcome.exitCode, outcome.stopped, outcome.cut], [code, false, false], outcome.output);
    assert.equal(checkOutcome(outcome, change!.tree), said, outcome.output);
    assert.ok(outcome.output.includes(text), outcome.output);
  },
);

Then('the worktree of the Step still holds the change the host read, and nothing else', function () {
  const { worktree, start, change } = stored<Checked>(this, KEY);
  assert.deepEqual(
    change?.files.map(({ status, path }) => `${status} ${path}`),
    ['A features/answer.feature', 'M packages/core/src/index.ts'],
  );
  assert.deepEqual(readChange(worktree, start), change);
});
