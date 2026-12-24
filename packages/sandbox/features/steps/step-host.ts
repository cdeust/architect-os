// The production host of a Step (features/step-host.feature): what `stepDependencies` gives each of its ports.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { CodeProcess } from '../../src/code-tool.js';
import type { Pause } from '../../src/paused-pass.js';
import { stepDependencies, type StepDependencies } from '../../src/step-tool.js';
import { fingerprintWork } from '../../src/tree-fingerprint.js';
import { Given, Then, When, stored } from './helpers.js';
import { unadmittedHost } from './unadmitted-host.js';

const HOURS: Readonly<Record<string, () => number | undefined>> = {
  'one second ago': () => Date.now() - 1000,
  'in half a second': () => Date.now() + 500,
  'in one hour': () => Date.now() + 3_600_000,
  never: () => undefined,
};

Given(/^the production host of a Step on a machine taken back (.+)$/, function (when: string) {
  const hour = HOURS[when] ?? assert.fail(when);
  this.state['step host'] = unadmittedHost(this, hour());
});

Then(/^its (session|check) is refused by "(\w+)"$/, async function (part: string, code: string) {
  const host = stored<StepDependencies>(this, 'step host');
  const played =
    part === 'check'
      ? host.check(['npm', 'test'], 60)
      : host.session('code.json', ['claude', '-p'], 'the brief', 60, () => assert.fail('a session ran'));
  await assert.rejects(played, (error: Error & { code?: string }) => {
    assert.equal(error.code ?? error.message, code, String(error));
    return true;
  });
});

interface RunFixture {
  root: string;
  run: string;
  env: NodeJS.ProcessEnv;
}
const IDENTITY = 'the same inputs';
const EFFECT = { given: 'the same tree', value: { exitCode: 0 } };
const PAUSED: Pause = { code: 'STEP_TIME_SPENT', startedAt: '2026-12-24T00:00:00.000Z', cut: [] };

Given('the production host of a Step on that run', function () {
  const { root, env } = stored<RunFixture>(this, 'runtime fixture');
  const proc = { env, argv: [], cwd: () => join(root, 'worktree') } as unknown as CodeProcess;
  this.state['step host'] = stepDependencies(proc);
});

/** Reserves the Step in the run, as the host does before it opens the journal of the pass. */
const reserved = (host: StepDependencies, root: string, step: string): void =>
  void host.store.reserve(step, { intake: join(root, 'stat'), worktree: join(root, 'worktree') });

When(
  'the host opens the journal of the Step {string}, keeps an effect in it and pauses',
  function (step: string) {
    const host = stored<StepDependencies>(this, 'step host');
    const { root } = stored<RunFixture>(this, 'runtime fixture');
    reserved(host, root, step);
    const journal = host.journal(step, IDENTITY, undefined);
    assert.equal(journal.earlier, undefined);
    journal.keep('check.lint', EFFECT);
    journal.pause(PAUSED);
  },
);

Then(
  'the state of its run holds the journal of {string}, with its effect and its pause',
  function (step: string) {
    const { root, run } = stored<RunFixture>(this, 'runtime fixture');
    const journal = join(root, 'state', 'steps', basename(run), step, 'journal');
    assert.deepEqual(readdirSync(journal).sort(), ['effect.check.lint.json', 'pause.json']);
  },
);

When(
  'that state is the one of another run of the root, and the host opens the journal of {string} again',
  function (step: string) {
    const host = stored<StepDependencies>(this, 'step host');
    const { root, run } = stored<RunFixture>(this, 'runtime fixture');
    const states = join(root, 'state', 'steps');
    const other = join(states, 'run-of-before', step);
    mkdirSync(dirname(other), { mode: 0o700 });
    renameSync(join(states, basename(run), step), other);
    // The streams of a Step are in the private directories of its run: this one has none yet.
    rmSync(join(run, 'tmp', 'steps', step), { recursive: true });
    reserved(host, root, step);
    this.state['step host journal'] = host.journal(step, IDENTITY, undefined);
  },
);

Then('the pause and the effect of the other run are the ones it gives back', function () {
  const journal = stored<ReturnType<StepDependencies['journal']>>(this, 'step host journal');
  assert.deepEqual(journal.earlier, PAUSED);
  assert.deepEqual(journal.read('check.lint'), EFFECT);
});

Then('the host reads the work of that worktree, and another one once a file is written there', function () {
  const host = stored<StepDependencies>(this, 'recordDeps');
  const worktree = stored<string>(this, 'recordRoot');
  const before = host.work();
  assert.equal(before, fingerprintWork(worktree));
  assert.ok(!existsSync(join(worktree, 'written.txt')));
  writeFileSync(join(worktree, 'written.txt'), 'the work of a pass\n');
  assert.notEqual(host.work(), before);
  assert.equal(host.work(), fingerprintWork(worktree));
});
