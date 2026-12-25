import { loadConfiguration, loadSources, type runCucumber } from '@cucumber/cucumber/api';
import { parseEnvelope } from '@cucumber/messages';
import assert from 'node:assert/strict';
import fs, { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from 'node:test';
import { pathToFileURL } from 'node:url';
import { failedScenarios, type RunResult } from '../../src/domain/replay.js';
import type { ExecutedPickle } from '../../src/domain/run.js';
import { byFeature, runReplayCucumber } from '../../src/infrastructure/replay-cucumber.js';
import { CucumberRunner, detectLimit, processBound, type Timed } from '../../src/infrastructure/replay.js';
import { HOLDS_THE_THREAD, boundsIn, heldSpecs, type HeldBound } from './held-run.js';
import { Given, Then, When, repository, type GateRepository } from './repository.js';

// Steps of features/cucumber-runner.feature: the runs of cucumber-js the gate starts itself, on the fixture suite
// (tools/test-gate/fixtures/suite) inside a disposable repository.

When('the instrumented runner exercises the replay selector with {string}', async function (variant: string) {
  const repo = repository(this);
  if (variant === 'success') {
    // Resolve from the running step module, including when Stryker loads it inside its instrumented copy.
    const source = new URL('../../src/infrastructure/replay-cucumber.ts', import.meta.url);
    const imported = (await import(
      source.href
    )) as typeof import('../../src/infrastructure/replay-cucumber.js');
    assert.equal(
      imported.runReplayCucumber,
      runReplayCucumber,
      'the fixture executes its local source selector',
    );
  }
  const profiles: Record<string, object> = {
    shard: { shard: '1/2' },
    retry: { retry: 1 },
    dryRun: { dryRun: true },
    failFast: { failFast: true },
    parallel: { parallel: 2 },
    extra: { paths: ['specs/second.feature'] },
    plugins: { plugin: ['unused-example'] },
    format: { format: ['json:reports/additional.json'] },
  };
  const profile = profiles[variant];
  if (profile !== undefined)
    repo.write(
      'cucumber.mjs',
      repo.read('cucumber.mjs') + '\nexport const probe = ' + JSON.stringify(profile) + ';\n',
    );
  if (variant === 'syntax') repo.write('specs/invalid.feature', 'Scenario: missing feature header\n');
  const location =
    variant === 'missing'
      ? 'specs/green.feature:9999'
      : variant === 'syntax'
        ? 'specs/invalid.feature:1'
        : 'specs/green.feature:12';
  const args = [profile === undefined ? 'replay' : 'probe', repo.path('replay.ndjson'), location];
  repo.write('replay.ndjson', 'what another run left\n');
  if (variant === 'profile absent') args[0] = 'absent';
  if (variant === 'no profile') args[0] = '';
  if (variant === 'no report') args[1] = '';
  if (variant === 'no locations') args.pop();
  let diagnostics = '';
  let called = 0;
  let begun = 0;
  const status = await runReplayCucumber(
    args,
    {
      write(text) {
        diagnostics += text;
      },
    },
    {
      async loadConfiguration(...configArgs) {
        const config = await loadConfiguration(...configArgs);
        if (variant === 'success') delete config.runConfiguration.plugins;
        return config;
      },
      async loadSources(...sourceArgs) {
        const result = await loadSources(...sourceArgs);
        return variant === 'duplicate' ? { ...result, plan: [...result.plan, ...result.plan] } : result;
      },
      async runCucumber(configuration, _environment, onMessage) {
        called++;
        const timestamp = { seconds: 0, nanos: 0 };
        const messages = [
          { testRunHookStarted: { id: 'h', testRunStartedId: 'r', hookId: 'b', timestamp } },
          { testRunStarted: { id: 'r', timestamp } },
        ] as const;
        const report = () => repo.read('replay.ndjson');
        const lines = messages.map((message) => JSON.stringify(message) + '\n');
        assert.equal(report(), '', 'the report of another run is gone');
        onMessage?.(messages[0]);
        assert.equal(begun, 0, 'the scenarios have not begun before Cucumber says so');
        assert.equal(report(), lines[0], 'a message is in the report before Cucumber goes on');
        // Some scenarios replace the functions of the module for their own.
        const replaced = mock.method(fs, 'writeSync', () => 0);
        syncBuiltinESMExports();
        try {
          onMessage?.(messages[1]);
        } finally {
          replaced.mock.restore();
          syncBuiltinESMExports();
        }
        assert.equal(begun, 1, 'the runner is told when they begin');
        assert.equal(report(), lines.join(''));
        assert.equal(
          configuration.runtime.failFast,
          variant === 'discovery',
          'only discovery may stop early in an admitted selection',
        );
        assert.deepEqual(configuration.formats.files, {});
        if (variant === 'execution error') throw new Error('fixture execution failure');
        return { success: variant !== 'step failed', support: {} } as Awaited<ReturnType<typeof runCucumber>>;
      },
    },
    { cwd: repo.dir },
    variant === 'discovery' ? true : undefined,
    () => begun++,
  );
  assert.equal(begun, called);
  this.state['replaySelector'] = { status, called, diagnostics };
});

Then(
  'the replay selector exits with {int} and authorizes execution {int} times with {string}',
  function (status: number, called: number, expected: string) {
    const actual = this.state['replaySelector'] as { status: number; called: number; diagnostics: string };
    assert.equal(actual.status, status, actual.diagnostics);
    assert.equal(actual.called, called);
    const marker = 'AOS_REPLAY_PLAN_VALID\n';
    const diagnostic =
      status === 2
        ? 'AOS_REPLAY_SELECTION: ' + expected + '\n'
        : expected === 'AOS_REPLAY_PLAN_VALID'
          ? marker
          : marker + expected + '\n';
    assert.equal(actual.diagnostics, diagnostic);
  },
);

/** What a run does in the fixture suite once it reached the point where it stays, and how it says that it is there. */
const STAY = [
  "import { writeFileSync } from 'node:fs';",
  "const stay = () => new Promise(() => { writeFileSync('reached', ''); setInterval(() => {}, 1_000); });",
];
const GREEN = 'specs/green.feature:4';

/** Leaves in `repo` a scenario that never ends, and gives its place. */
function endless(repo: GateRepository): string {
  repo.write(
    'specs/endless.feature',
    'Feature: Endless\n\n  Scenario: a step that never ends\n    Given no end\n',
  );
  repo.write(
    'specs/steps/endless.mjs',
    [...STAY, "import { Given } from '@cucumber/cucumber';", "Given('no end', { timeout: -1 }, stay);"].join(
      '\n',
    ),
  );
  return 'specs/endless.feature:3';
}

/** What each run of the outline leaves in the repository, and the scenarios it plays when they are its own. */
const RUNS: Record<string, (repo: GateRepository) => readonly string[] | void> = {
  'goes to its end': () => {},
  'is a discovery that goes to its end': () => {},
  'is stopped in a scenario': (repo) => [endless(repo)],
  'is stopped in a scenario that holds its thread': (repo) => {
    repo.write('src/math.mjs', repo.read('src/math.mjs').replace(...HOLDS_THE_THREAD));
    return heldSpecs(repo);
  },
  'is stopped while it loads its steps': (repo) =>
    repo.write('specs/steps/stuck.mjs', [...STAY, 'await stay();'].join('\n')),
  'is stopped before it confirmed its selection': (repo) =>
    repo.write('cucumber.mjs', [...STAY, 'await stay();', repo.read('cucumber.mjs')].join('\n')),
  'is killed by another before it confirmed its selection': (repo) =>
    repo.write('cucumber.mjs', "process.kill(process.pid, 'SIGKILL');\n"),
};

When(
  /^a run within (\d+) ms (goes to its end|is (?:a discovery|stopped|killed) .+)$/,
  async function (limit: string, what: string) {
    const repo = repository(this);
    const scenarios = (RUNS[what] as (typeof RUNS)[string])(repo) ?? [GREEN];
    const { held, bound } = boundsIn(repo);
    const runner = new CucumberRunner(repo.dir, 'replay', repo.path('reports/replay'), undefined, bound);
    const play = what.startsWith('is a discovery') ? runner.discover : runner.run;
    this.state['timed'] = await play.call(runner, scenarios, Number(limit));
    this.state['held'] = held;
  },
);

Then('the bounds that held it are {string}', function (bounds: string) {
  const held = this.state['held'] as HeldBound[];
  assert.equal(held.map(({ ms, end }) => `${ms} ${end}`).join(', '), bounds);
});

When('a scenario that never ends is run within {int} ms', async function (limit: number) {
  const repo = repository(this);
  const runner = new CucumberRunner(repo.dir, 'replay', repo.path('reports/replay'));
  this.state['timed'] = await runner.run([endless(repo)], limit);
});

Then(
  /^the run (was|was not) stopped(?:(, its selection confirmed)|, and "(.+)")?$/,
  function (was: string, _confirmed: string | null, why: string | null) {
    const { result, failed } = this.state['timed'] as Timed;
    assert.deepEqual(
      { stopped: result.timedOut, selection: result.selectionFailure, failed },
      { stopped: was === 'was', selection: why ?? undefined, failed: [] },
      JSON.stringify(result.run),
    );
  },
);

Then(
  'a bound of {int} ms stops after {int} ms, and one lifted after {int} ms never does',
  function (ms: number, after: number, before: number) {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      let stopped = 0;
      processBound(ms, () => stopped++);
      mock.timers.tick(before);
      assert.equal(stopped, 0);
      mock.timers.tick(after);
      assert.equal(stopped, 1);
      const lift = processBound(ms, () => stopped++);
      mock.timers.tick(before);
      lift();
      mock.timers.tick(after);
      assert.equal(stopped, 1);
    } finally {
      mock.timers.reset();
    }
  },
);

When('the replay writes its working files outside the repository', async function () {
  const repo = repository(this);
  const work = mkdtempSync(join(tmpdir(), 'replay-outside-'));
  try {
    this.state['timed'] = await new CucumberRunner(repo.dir, 'replay', work).run(
      ['specs/green.feature:4'],
      600_000,
    );
  } finally {
    rmSync(work, { recursive: true });
  }
});

When('the replay child fails after creating its Messages file', async function () {
  const repo = repository(this);
  const file = 'specs/failed-selector.mts';
  repo.write(
    file,
    [
      "import { writeFileSync } from 'node:fs';",
      'export async function runReplayCucumber(args, stderr) {',
      '  writeFileSync(args[1], "");',
      "  stderr.write('AOS_REPLAY_PLAN_VALID\\nAOS_REPLAY_EXECUTION: Error: failure after opening Messages\\n');",
      '  return 1;',
      '}',
    ].join('\n'),
  );
  const runner = new CucumberRunner(
    repo.dir,
    'replay',
    repo.path('reports/replay'),
    pathToFileURL(repo.path(file)),
  );
  const run = runner.run(['specs/green.feature:4'], 600_000);
  await assert.doesNotReject(run, 'a child execution error must be recorded as a structured result');
  this.state['timed'] = await run;
});

Then('the replay records the execution error from the child', function () {
  const { result } = this.state['timed'] as Timed;
  assert.deepEqual(result.run, { failure: 'Error: failure after opening Messages' });
  assert.equal(result.selectionFailure, undefined);
});

When('the replay child returns {string}', async function (variant: string) {
  const repo = repository(this);
  const one = ['specs/green.feature:4'];
  const both = [...one, 'specs/second.feature:3'];
  const multiple =
    variant === 'one failure among two' || variant === 'discovery failure' || variant.startsWith('a ');
  const unexpected = [
    'unexpected scenario',
    'unexpected failed scenario',
    'torn report with an unexpected scenario',
  ].includes(variant);
  const failingStep = /fail(ure|ures|ing|ed)/.test(variant);
  const original = new CucumberRunner(repo.dir, 'replay', repo.path('reports/original'));
  const witness = await original.run(unexpected || multiple ? both : one, 600_000);
  assert.ok(!('failure' in witness.result.run), JSON.stringify(witness.result));
  assert.equal(witness.result.selectionFailure, undefined);
  assert.equal(witness.result.incomplete, undefined);
  assert.equal(witness.result.badExit, undefined);
  const envelopes = repo.read('reports/original/run-1.ndjson').trimEnd().split('\n').map(parseEnvelope);
  const last = envelopes.at(-1)?.testRunFinished;
  assert.ok(last);
  if (failingStep) {
    const step = envelopes.findIndex(({ testStepFinished }) => testStepFinished !== undefined);
    const finished = envelopes[step]?.testStepFinished;
    assert.ok(finished);
    envelopes[step] = {
      testStepFinished: {
        ...finished,
        testStepResult: {
          ...finished.testStepResult,
          status: 'FAILED' as typeof finished.testStepResult.status,
        },
      },
    };
  }
  if (variant === 'failed report with unfinished attempt') {
    const finish = envelopes.findIndex(({ testCaseFinished }) => testCaseFinished !== undefined);
    assert.notEqual(finish, -1);
    envelopes.splice(finish, 1);
  }
  if (variant === 'failed report with retried attempt') {
    const finish = envelopes.findIndex(({ testCaseFinished }) => testCaseFinished !== undefined);
    const original = envelopes[finish]?.testCaseFinished;
    assert.ok(original);
    envelopes[finish] = { testCaseFinished: { ...original, willBeRetried: true } };
  }
  if (variant === 'failed report with noninitial attempt') {
    const start = envelopes.findIndex(({ testCaseStarted }) => testCaseStarted !== undefined);
    const original = envelopes[start]?.testCaseStarted;
    assert.ok(original);
    envelopes[start] = { testCaseStarted: { ...original, attempt: 1 } };
  }
  if (variant === 'foreign terminal') {
    envelopes[envelopes.length - 1] = { testRunFinished: { ...last, testRunStartedId: 'foreign' } };
  }
  if (variant === 'duplicate completion') envelopes.push({ testRunFinished: last });
  if (variant === 'unknown scenario location') {
    const index = envelopes.findIndex(({ pickle }) => pickle?.name === 'a plain scenario');
    const pickle = envelopes[index]?.pickle;
    assert(pickle);
    const { location: _location, ...unlocated } = pickle;
    envelopes[index] = { pickle: unlocated };
  }
  if (variant === 'repeated scenario') {
    const start = envelopes.find(({ testCaseStarted }) => testCaseStarted !== undefined);
    assert.ok(start);
    envelopes.splice(-1, 0, start);
  }
  if (
    variant === 'unfinished report' ||
    variant === 'unfinished report missing a scenario' ||
    variant === 'failed report without completion' ||
    variant === 'torn report with an unexpected scenario'
  )
    envelopes.pop();
  const starts = envelopes.flatMap(({ testCaseStarted }, at) => (testCaseStarted === undefined ? [] : [at]));
  if (variant === 'a report cut in its second scenario') envelopes.length = (starts[1] as number) + 1;
  if (variant === 'a report cut between two scenarios') envelopes.length = starts[1] as number;
  if (variant === 'a report torn as its second scenario begins') envelopes.length = starts[1] as number;
  if (variant === 'a report cut after its second scenario, whose last step did not pass') {
    const end = envelopes.findLastIndex(({ testCaseFinished }) => testCaseFinished !== undefined);
    const at = envelopes.findLastIndex(({ testStepFinished }) => testStepFinished !== undefined);
    const step = envelopes[at]?.testStepFinished;
    assert.ok(step && at > (starts[1] as number) + 2, 'its first step passed');
    const testStepResult = { ...step.testStepResult, status: 'FAILED' as typeof step.testStepResult.status };
    envelopes[at] = { testStepFinished: { ...step, testStepResult } };
    envelopes.length = end + 1;
  }
  if (variant === 'a complete report whose cleanup did not pass') {
    const at = envelopes.findLastIndex(({ testRunHookFinished }) => testRunHookFinished !== undefined);
    const cleanup = envelopes[at]?.testRunHookFinished;
    assert.ok(cleanup && at > (starts[1] as number));
    const result = { ...cleanup.result, status: 'FAILED' as typeof cleanup.result.status };
    envelopes[at] = { testRunHookFinished: { ...cleanup, result } };
  }
  const text = envelopes.map((entry) => JSON.stringify(entry)).join('\n');
  let expected = multiple ? both : one;
  let report: string | null = text;
  let stderr = 'AOS_REPLAY_PLAN_VALID\n';
  let status = failingStep && variant !== 'failing step with successful exit' ? 1 : 0;
  switch (variant) {
    case 'missing scenario':
    case 'unfinished report missing a scenario':
      expected = both;
      break;
    case 'two missing scenarios':
      expected = [...one, 'specs/green.feature:12', 'specs/second.feature:3'];
      break;
    case 'no preflight acknowledgement':
      stderr = '';
      break;
    case 'explicit refusal':
      stderr = 'AOS_REPLAY_SELECTION: fixture refused\n';
      status = 2;
      report = null;
      break;
    case 'refusal text with a different status':
      stderr = 'AOS_REPLAY_SELECTION: fixture refused\n';
      status = 1;
      report = null;
      break;
    case 'refusal with no diagnostic':
      stderr = '';
      status = 2;
      report = null;
      break;
    case 'crash without report':
      stderr += 'Error: fixture crash\n';
      status = 1;
      report = null;
      break;
    case 'non-zero exit after completion':
    case 'a complete report whose cleanup did not pass':
      status = 1;
      break;
    case 'execution error after a complete valid report':
      stderr += 'AOS_REPLAY_EXECUTION: Error: fixture execution rejected\n';
      status = 1;
      break;
    case 'torn report with an unexpected scenario':
    case 'a report torn as its second scenario begins':
      report += '\n{';
      break;
  }
  const selector = 'specs/returned-selector.mts';
  repo.write(
    selector,
    [
      "import { writeFileSync } from 'node:fs';",
      'export async function runReplayCucumber(args, stderr) {',
      report === null ? '' : '  writeFileSync(args[1], ' + JSON.stringify(report) + ');',
      '  stderr.write(' + JSON.stringify(stderr) + ');',
      '  return ' + status + ';',
      '}',
    ].join('\n'),
  );
  const runner = new CucumberRunner(
    repo.dir,
    'replay',
    repo.path('reports/replay'),
    pathToFileURL(repo.path(selector)),
  );
  const run =
    variant === 'discovery failure' ? runner.discover(expected, 600_000) : runner.run(expected, 600_000);
  await assert.doesNotReject(run, 'the runner must classify the observed process and Messages');
  this.state['timed'] = await run;
});

Then('the replay of the observed report records:', function (text: string) {
  const { result, failed } = this.state['timed'] as Timed;
  assert.equal(result.timedOut, false);
  const failure = 'failure' in result.run ? result.run.failure : undefined;
  assert.deepEqual(
    {
      ...(result.selectionFailure === undefined ? {} : { selection: result.selectionFailure }),
      ...(result.incomplete === undefined ? {} : { incomplete: result.incomplete }),
      ...(result.badExit === undefined ? {} : { badExit: result.badExit }),
      ...(failure === undefined ? {} : { failure }),
      ...(failed.length === 0 ? {} : { failed }),
    },
    JSON.parse(text),
  );
});

When('the runner snapshots the selector and then the worktree copy is replaced', async function () {
  const repo = repository(this);
  const source = new URL('../../src/infrastructure/replay-cucumber.ts', import.meta.url);
  const original = repo.path('specs/selector.mts');
  repo.write('specs/selector.mts', readFileSync(source, 'utf8'));
  const runner = new CucumberRunner(repo.dir, 'replay', repo.path('reports/replay'), pathToFileURL(original));
  repo.write('specs/selector.mts', 'throw Error("mutated selector loaded");\n');
  this.state['timed'] = await runner.run(['specs/green.feature:4'], 600_000);
});

Given('the gate repository holds a scenario that leaves a child process behind', function () {
  const repo = repository(this);
  repo.write(
    'specs/orphan.feature',
    'Feature: Orphan\n\n  Scenario: a step that leaves a child process behind\n    Given a child process left behind\n',
  );
  repo.write(
    'specs/steps/orphan.mjs',
    [
      "import { spawn } from 'node:child_process';",
      "import { writeFileSync } from 'node:fs';",
      "import { Given } from '@cucumber/cucumber';",
      "Given('a child process left behind', () => {",
      // Bounded: a mutant that disables the kill of the group leaves it behind for a minute, not forever.
      "  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });",
      "  writeFileSync('orphan.pid', String(child.pid));",
      '  child.unref();',
      '});',
      '',
    ].join('\n'),
  );
});

When('the replay runner runs {string} once within {int} ms', async function (test: string, limit: number) {
  const repo = repository(this);
  const runner = new CucumberRunner(repo.dir, 'replay', repo.path('reports/replay'));
  const descriptors = readdirSync('/dev/fd').length;
  const started = performance.now();
  this.state['timed'] = await runner.run([test], limit);
  this.state['wallMs'] = performance.now() - started;
  this.state['descriptors'] = readdirSync('/dev/fd').length - descriptors;
});

Then('the replay run passed within its limit', function () {
  const { result } = this.state['timed'] as Timed;
  assert.equal(result.timedOut, false);
  assert.ok(!('failure' in result.run), JSON.stringify(result.run));
  assert.deepEqual(
    result.run.pickles.flatMap((pickle) =>
      pickle.attempts.flatMap((a) => a.steps.map((step) => step.status)),
    ),
    ['PASSED'],
  );
  assert.equal(Object.hasOwn(result, 'selectionFailure'), false);
});

Given('the gate repository holds a scenario that writes a megabyte to its standard output', function () {
  const repo = repository(this);
  repo.write(
    'specs/chatty.feature',
    'Feature: Chatty\n\n  Scenario: a step that writes a megabyte\n    Given a megabyte written to the standard output\n',
  );
  repo.write(
    'specs/steps/chatty.mjs',
    [
      "import { writeSync } from 'node:fs';",
      "import { Given } from '@cucumber/cucumber';",
      "Given('a megabyte written to the standard output', () => {",
      "  writeSync(1, 'x'.repeat(1024 * 1024));",
      '});',
      '',
    ].join('\n'),
  );
});

Then('the replay runner left no file descriptor open', function () {
  assert.equal(this.state['descriptors'], 0);
});

/**
 * The state of a process: '' once it is gone, `Z` for a zombie (dead, not yet reaped by its new parent). Linux:
 * /proc/<pid>/stat, whose third field is the state (proc(5)); elsewhere kill(pid, 0), which ends with ESRCH once the
 * process is reaped. No command is launched: process launching lives behind the port (.dependency-cruiser.cjs).
 */
const stateOf = (pid: number): string => {
  if (existsSync('/proc')) {
    try {
      return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]?.charAt(0) ?? '';
    } catch {
      return '';
    }
  }
  try {
    process.kill(pid, 0);
    return 'S';
  } catch {
    return '';
  }
};

Then('the child process left behind is gone', async function () {
  const pid = Number(repository(this).read('orphan.pid'));
  let state = stateOf(pid);
  for (let tries = 0; tries < 30 && state !== '' && !state.startsWith('Z'); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    state = stateOf(pid);
  }
  assert.ok(state === '' || state.startsWith('Z'), `process ${pid} still running: ${state}`);
});

Then('the replay runner measured the run, within its wall time', function () {
  const { ms, result } = this.state['timed'] as Timed;
  assert.ok(!('failure' in result.run), JSON.stringify(result.run));
  assert.ok(ms > 0 && ms <= (this.state['wallMs'] as number), `${ms} / ${String(this.state['wallMs'])}`);
});

Then('the detect limit of scenarios of {float} ms is {int} ms', function (lasted: number, limit: number) {
  assert.equal(detectLimit(lasted), limit);
});

When('the replay runner is given the following scenario list:', async function (text: string) {
  const repo = repository(this);
  const runner = new CucumberRunner(repo.dir, 'replay', repo.path('reports/replay'));
  const run = runner.run(JSON.parse(text) as string[], 600_000);
  await assert.doesNotReject(run, 'an invalid scenario list must be refused before starting a child');
  this.state['timed'] = await run;
});

When(
  /^the replay runner plays "(.+)" (to their end|up to the first failure)$/,
  async function (scenarios: string, how: string) {
    const repo = repository(this);
    const runner = new CucumberRunner(repo.dir, 'replay', repo.path('reports/replay'));
    const tests = scenarios.split(', ');
    this.state['timed'] = await (how === 'to their end'
      ? runner.run(tests, 600_000)
      : runner.discover(tests, 600_000));
  },
);

Then(
  'the replay run failed in {string}, broke in {string} and played {string}',
  function (failed: string, broke: string, played: string) {
    const timed = this.state['timed'] as Timed;
    assert.deepEqual(
      {
        failed: timed.failed.join(', '),
        began: timed.began,
        broke: timed.brokeIn,
        played: timed.played.join(', '),
      },
      { failed, began: true, broke: broke || undefined, played },
      JSON.stringify(timed.result),
    );
  },
);

Then('the replay run began no scenario, and played {string}', function (scenarios: string) {
  const { failed, began, brokeIn, played } = this.state['timed'] as Timed;
  assert.deepEqual(
    { failed, began, brokeIn, played: played.join(', ') },
    { failed: [], began: false, brokeIn: undefined, played: scenarios },
  );
});

Then('the invalid replay selection creates no run artifacts', function () {
  const { result, ms, failed, began } = this.state['timed'] as Timed;
  const diagnostic = 'sélection de scénarios de rejeu invalide';
  assert.deepEqual(result, {
    run: { failure: diagnostic },
    timedOut: false,
    selectionFailure: diagnostic,
  });
  assert.equal(ms, 0);
  assert.deepEqual({ failed, began }, { failed: [], began: false });
  assert.equal(repository(this).exists('reports/replay'), false);
});

Then('the replay refuses its scenario selection with {string}', function (reason: string) {
  const { result } = this.state['timed'] as Timed;
  assert.equal(result.selectionFailure, reason, JSON.stringify(result.run));
});

Then('no scenario failed in malformed attempts, failing hooks and an invalid selection', function () {
  const location = 'specs/runtime.feature:2';
  const name = 'step « runtime flag is read »';
  const attempt = {
    attempt: 0,
    willBeRetried: false,
    steps: [
      { name: 'hook setup:1', status: 'PASSED' },
      { name, status: 'FAILED' },
    ],
  };
  const pickle = { id: 'runtime', pickleSteps: 1, attempts: [attempt] };
  const valid: RunResult = { timedOut: false, run: { pickles: [pickle], runHooks: [] } };
  assert.deepEqual(failedScenarios(valid, [location]), [location]);
  const withAttempts = (attempts: ExecutedPickle['attempts']): RunResult => ({
    timedOut: false,
    run: { pickles: [{ ...pickle, attempts }], runHooks: [] },
  });
  for (const invalid of [
    { ...valid, timedOut: true },
    { ...valid, incomplete: true } as const,
    { ...valid, selectionFailure: 'fixture disallowed' },
    { ...valid, run: { failure: 'fixture report unreadable' } },
    { ...valid, run: { pickles: [pickle], runHooks: [{ name: 'hook teardown:1', status: 'FAILED' }] } },
    withAttempts([]),
    withAttempts(new Array<typeof attempt>(1)),
    withAttempts([attempt, attempt]),
    withAttempts([{ ...attempt, attempt: 1 }]),
    withAttempts([{ ...attempt, willBeRetried: true }]),
    withAttempts([{ ...attempt, steps: [{ name, status: 'UNDEFINED' }] }]),
    withAttempts([{ ...attempt, steps: [{ name, status: 'PASSED' }] }]),
    withAttempts([
      {
        ...attempt,
        steps: [
          { name: 'hook teardown:1', status: 'FAILED' },
          { name, status: 'FAILED' },
        ],
      },
    ]),
  ]) {
    assert.doesNotThrow(() => {
      assert.deepEqual(failedScenarios(invalid, [location]), []);
    }, 'unusable Messages cannot name a scenario or interrupt a replay');
  }
  const previous = { name: 'step « before the failure »', status: 'PASSED' };
  const later = { ...attempt, steps: [previous, ...attempt.steps] };
  assert.deepEqual(failedScenarios(withAttempts([later]), [location]), [location]);
});

Then(
  'the actual replay subprocess keeps ordinary test variables and drops the Gate lease',
  async function () {
    const repo = repository(this),
      file = 'specs/probe.mts',
      observed = repo.path('replay-env.json');
    repo.write(
      file,
      "import {writeFileSync} from 'node:fs';export async function runReplayCucumber(){writeFileSync(" +
        JSON.stringify(observed) +
        ',JSON.stringify({marker:process.env.AOS_GATE_LEASE_FD,ordinary:process.env.AOS_TEST_PUBLIC_VALUE}));return 0;}',
    );
    const previous = process.env;
    process.env = {
      ...previous,
      AOS_GATE_LEASE_FD: '9',
      AOS_TEST_PUBLIC_VALUE: 'fixture',
    };
    try {
      await new CucumberRunner(
        repo.dir,
        'replay',
        repo.path('reports/probe'),
        pathToFileURL(repo.path(file)),
      ).run(['specs/green.feature:4'], 600000);
    } finally {
      process.env = previous;
    }
    assert.deepEqual(JSON.parse(repo.read('replay-env.json')), { ordinary: 'fixture' });
  },
);

// The system bounds a command line (128 KiB for one argument on Linux, MAX_ARG_STRLEN): these lines are 520 KB.
When('the replay runner is given {int} scenarios of one feature', async function (count: number) {
  const repo = repository(this);
  repo.write(
    'specs/listing-selector.mts',
    "import { writeFileSync } from 'node:fs';\n" +
      "export async function runReplayCucumber(args) { writeFileSync('received.json', JSON.stringify(args)); return 0; }",
  );
  const runner = new CucumberRunner(
    repo.dir,
    'replay',
    repo.path('reports/replay'),
    pathToFileURL(repo.path('specs/listing-selector.mts')),
  );
  const tests = Array.from({ length: count }, (_, index) => `specs/large/suite.feature:${index + 1}`);
  await runner.run(tests, 600_000);
  this.state['large selection'] = tests;
});

Then('the replay child received them all, in order', function () {
  const repo = repository(this);
  const [profile, report, ...received] = JSON.parse(repo.read('received.json')) as string[];
  assert.equal(profile, 'replay');
  assert.equal(report, repo.path('reports/replay/run-1.ndjson'));
  assert.deepEqual(received, this.state['large selection']);
});

Then('the paths of the scenarios {string} are {string}', function (locations: string, paths: string) {
  assert.deepEqual(byFeature(locations.split(', ')), paths.split(', '));
});
