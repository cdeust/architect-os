import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import type { MutantRecord } from '../../src/domain/mutation.js';
import type { ReplayCase, RunResult } from '../../src/domain/replay.js';
import { limitAlarm, projectedRunMs, runLimitMs, type ReplayLimit } from '../../src/domain/replay-limit.js';
import { CONFIG_PATH } from '../../src/infrastructure/config.js';
import { runHostedGate } from '../../src/infrastructure/hosted-gate.js';
import { discardTimings, openTimingJournal, receiptOf } from '../../src/infrastructure/timing-journal.js';
import { Workspace } from '../../src/infrastructure/workspace.js';
import {
  replayAll,
  recordedRun,
  type ReplayRun,
  type Runner,
  type Timed,
} from '../../src/infrastructure/replay.js';
import { parseReplayLimit, REPLAY_LIMIT } from '../../src/infrastructure/replay-limit.js';
import { command } from './hosted.js';
import { replayLimitFixture } from './replay-limit-fixture.js';
import { Given, Then, When, repository, type GateRepository } from './repository.js';

// Steps of features/replay-limit.feature: tools/test-gate/replay-limit.json, the projection that guards the limit of a
// whole-suite replay run, and the record of what each run cost.

const COMMITTED = (name: string) => fileURLToPath(new URL('../../' + name, import.meta.url));

/** The limit of the gate configuration of the fixture repository, in milliseconds. */
function gateLimit(repo: GateRepository): number {
  return (JSON.parse(repo.read(CONFIG_PATH)) as { replay: { limitMs: number } }).replay.limitMs;
}

function setField(target: Record<string, unknown>, path: string, value: unknown): void {
  const names = path.split('.');
  const leaf = names.pop() as string;
  let holder = target;
  for (const name of names) holder = holder[name] as Record<string, unknown>;
  holder[leaf] = value;
}

const committed = (world: { state: Record<string, unknown> }) =>
  world.state['replay limit file'] as Record<string, unknown>;
const GATE_LIMIT_MS = 1_920_000;

Given('the committed replay limit file', function () {
  this.state['replay limit file'] = JSON.parse(readFileSync(COMMITTED('replay-limit.json'), 'utf8'));
  this.state['replay limit gate'] = (
    JSON.parse(readFileSync(COMMITTED('gate.json'), 'utf8')) as { replay: { limitMs: number } }
  ).replay.limitMs;
});

When(/^the replay limit file field "([^"]+)" is set to '(.*)'$/, function (field: string, value: string) {
  setField(committed(this), field, JSON.parse(value));
});

When('the gate states a replay limit of {int} ms', function (limitMs: number) {
  this.state['replay limit gate'] = limitMs;
});

const parsed = (world: { state: Record<string, unknown> }) =>
  parseReplayLimit(JSON.stringify(committed(world)), world.state['replay limit gate'] as number);

Then('the replay limit file is accepted', function () {
  const limit = parsed(this);
  assert.ok(!('failure' in limit), JSON.stringify(limit));
});

Then('the replay limit file is refused with a reason holding {string}', function (field: string) {
  const limit = parsed(this);
  assert.ok('failure' in limit, 'accepted');
  assert.match(limit.failure, /hors schéma/);
  for (const name of field.split('.')) assert.ok(limit.failure.includes(name), limit.failure);
});

Then('the replay limit file is refused with {string} at {string}', function (message: string, path: string) {
  const limit = parsed(this);
  assert.ok('failure' in limit, 'accepted');
  assert.equal(limit.failure, `hors schéma : ✖ ${message}   → at ${path}`);
});

Then('the replay limit file repeats the limit of gate.json: {int} ms', function (limitMs: number) {
  assert.equal(limitMs, GATE_LIMIT_MS);
  assert.equal(this.state['replay limit gate'], limitMs);
  assert.equal(committed(this)['limitMs'], limitMs);
  const limit = parsed(this);
  assert.ok(!('failure' in limit), JSON.stringify(limit));
  assert.deepEqual(limit, { limitMs, alarmRatio: 0.8, maxRunMs: 895_492, scenarios: 9554 });
});

Then(
  'the replay limit file states the hard bound: a lot of {int} minutes, {int} of reserve, {int} runs and {int} ms',
  function (
    lotTimeoutMinutes: number,
    reserveMinutes: number,
    worstCaseRuns: number,
    worstCaseExtraMs: number,
  ) {
    assert.deepEqual(committed(this)['hardBound'], {
      lotTimeoutMinutes,
      reserveMinutes,
      worstCaseRuns,
      worstCaseExtraMs,
    });
    // The ceiling is the greatest whole minute under which that worst case holds in the lot less its reserve.
    const room = (lotTimeoutMinutes - reserveMinutes) * 60_000 - worstCaseExtraMs;
    assert.equal(committed(this)['limitMs'], Math.floor(room / worstCaseRuns / 60_000) * 60_000);
  },
);

Then(
  'the lot timeout of the replay limit file is the timeout of the replay job of the hosted lane workflow',
  function () {
    const workflow = parse(readFileSync(COMMITTED('../../.github/workflows/gate-lane.yml'), 'utf8')) as {
      jobs: { replay: { 'timeout-minutes': number } };
    };
    const { lotTimeoutMinutes } = committed(this)['hardBound'] as { lotTimeoutMinutes: number };
    assert.equal(workflow.jobs.replay['timeout-minutes'], lotTimeoutMinutes);
  },
);

Then(/^the replay limit file is (accepted|refused) for its hard bound$/, function (verdict: string) {
  const limit = parsed(this);
  if (verdict === 'accepted') return assert.ok(!('failure' in limit), JSON.stringify(limit));
  assert.ok('failure' in limit, 'accepted');
  assert.equal(
    limit.failure,
    'hors schéma : ✖ the worst case of a mutant under limitMs is above the lot timeout less its reserve   → at hardBound',
  );
});

Then('the replay limit file names the runs it was measured on', function () {
  const { provenance } = committed(this) as { provenance: { runs: string[] } };
  assert.deepEqual(
    provenance.runs.map((run) => run.replace('https://github.com/cdeust/architect-os/actions/runs/', '')),
    ['48219058428', '48240831062'],
  );
});

Then('the replay limit file is refused when it is absent', function () {
  assert.deepEqual(parseReplayLimit(null, GATE_LIMIT_MS), { failure: 'absent' });
});

Then('the replay limit file is not valid JSON', function () {
  const limit = parseReplayLimit('{', GATE_LIMIT_MS);
  assert.ok('failure' in limit);
  assert.match(limit.failure, /^JSON invalide/);
});

const limitOf = (maxRunMs: number, scenarios: number, limitMs: number): ReplayLimit => ({
  limitMs,
  alarmRatio: 0.8,
  maxRunMs,
  scenarios,
});

Then(
  'a suite of {int} scenarios is projected at {int} ms by a run of {int} ms measured on {int} scenarios',
  function (scenarios: number, projected: number, maxRunMs: number, measured: number) {
    assert.equal(projectedRunMs(limitOf(maxRunMs, measured, 1_000), scenarios), projected);
  },
);

Then(
  'the limit of {int} ms, a run of {int} ms measured on {int} scenarios, {word} a suite of {int} scenarios',
  function (limitMs: number, maxRunMs: number, measured: number, verdict: string, scenarios: number) {
    const alarm = limitAlarm(limitOf(maxRunMs, measured, limitMs), scenarios, REPLAY_LIMIT);
    if (verdict === 'accepts') return assert.equal(alarm, null);
    assert.equal(verdict, 'refuses');
    const projected = Math.ceil((maxRunMs * scenarios) / measured);
    assert.equal(
      alarm,
      `${REPLAY_LIMIT} : ${scenarios} scénarios projettent un run de ${projected} ms, au-delà de ${0.8 * limitMs} ms ` +
        `(0.8 de replay.limitMs, ${limitMs} ms, le plafond d'un run) : suivre provenance.refresh`,
    );
  },
);

Then(
  'a run of a suite of {int} scenarios is bounded at {int} ms under the ceiling of {int} ms by a run of {int} ms measured on {int} scenarios',
  function (scenarios: number, bound: number, limitMs: number, maxRunMs: number, measured: number) {
    assert.equal(runLimitMs(limitOf(maxRunMs, measured, limitMs), scenarios), bound);
  },
);

Given(
  'the gate replay limit file states {int} ms of limit and a longest run of {int} ms on {int} scenario(s)',
  function (limitMs: number, maxRunMs: number, scenarios: number) {
    repository(this).write(REPLAY_LIMIT, replayLimitFixture(limitMs, maxRunMs, scenarios));
  },
);

Given('the gate replay limit file is the fixture of the gate configuration', function () {
  const repo = repository(this);
  repo.write(REPLAY_LIMIT, replayLimitFixture(gateLimit(repo)));
});

Given('the gate replay limit file is removed', function () {
  repository(this).remove(REPLAY_LIMIT);
});

Then('the gate refuses the replay limit file before any run, saying {string}', function (reason: string) {
  const repo = repository(this);
  assert.equal(repo.exitCode, 1, repo.output);
  assert.ok(repo.output.includes(reason), repo.output);
  assert.ok(repo.output.startsWith(`porte de test : ${REPLAY_LIMIT} : `), repo.output);
  assert.equal(repo.exists('reports/mutation/replay.json'), false);
  assert.equal(repo.exists('reports/replay'), false);
});

Then('the hosted judge refuses the replay limit file: {string}', async function (reason: string) {
  const repo = repository(this);
  const refused = await command(repo, 'collect', JSON.stringify(this.state['hosted lanes']));
  assert.equal(refused.status, 1, refused.output);
  assert.ok(
    refused.output.startsWith('porte de test hébergée : ' + REPLAY_LIMIT + ' ' + reason),
    refused.output,
  );
  assert.equal(repo.exists('reports/mutation/replay.json'), false);
  assert.equal(repo.exists('reports/mutation/mutation.json'), false);
});

Then('the hosted judge is red on the suite size of every lane, and writes no record', async function () {
  const repo = repository(this);
  const lanes = this.state['hosted lanes'] as number[];
  const refused = await command(repo, 'collect', JSON.stringify(lanes));
  assert.equal(refused.status, 1, refused.output);
  for (const lane of lanes) {
    const line = refused.output
      .split('\n')
      .find((candidate) => candidate.includes(`lot ${lane} : ${REPLAY_LIMIT} : `));
    assert.ok(line !== undefined, refused.output);
    assert.match(line, /scénarios projettent un run de \d+ ms, au-delà de 480000 ms/);
  }
  assert.equal(repo.exists('reports/mutation/replay.json'), false);
});

Then('the hosted judge is green on the same lanes', async function () {
  const repo = repository(this);
  const accepted = await command(repo, 'collect', JSON.stringify(this.state['hosted lanes']));
  assert.equal(accepted.status, 0, accepted.output);
  assert.ok(repo.exists('reports/mutation/replay.json'));
});

Then('the hosted plan job is refused by the replay limit file: {string}', async function (reason: string) {
  const repo = repository(this);
  const planned = await command(repo, 'lanes');
  assert.equal(planned.status, 1, planned.output);
  assert.ok(
    planned.output.startsWith('porte de test hébergée : ' + REPLAY_LIMIT + ' ' + reason),
    planned.output,
  );
  assert.equal(repo.exists('reports/mutation-lanes.json'), false);
});

Then(
  'the receipt of timings of each lane records every run of the suite and no verdict reads it',
  async function () {
    const repo = repository(this);
    const lanes = this.state['hosted lanes'] as number[];
    const receipt = (lane: number) => `reports/replay-shards/${lane}/timings.json`;
    const originals = lanes.map((lane) => repo.read(receipt(lane)));
    try {
      for (const [index, lane] of lanes.entries()) {
        const timings = JSON.parse(originals[index] as string) as { runs: Record<string, unknown>[] };
        assert.ok(timings.runs.length > 0);
        for (const run of timings.runs) {
          assert.deepEqual(Object.keys(run).sort(), [
            'elapsedMs',
            'file',
            'id',
            'kind',
            'limitMs',
            'scenarios',
            'timedOut',
          ]);
          assert.ok(['discovery', 'control', 'mutant', 'recheck'].includes(run['kind'] as string));
          assert.ok(Number.isSafeInteger(run['elapsedMs']) && (run['elapsedMs'] as number) >= 0);
          assert.ok(Number.isSafeInteger(run['scenarios']) && (run['scenarios'] as number) > 0);
          assert.equal(typeof run['timedOut'], 'boolean');
          assert.equal(typeof run['file'], 'string');
          assert.equal(typeof run['id'], 'string');
          // The bound derived from the scenarios of the lot's report (one minute for a fixture suite), not the
          // ceiling of the gate configuration, 600 000 ms.
          if (run['kind'] !== 'mutant') assert.equal(run['limitMs'], 60_000);
          // A mutant with a control is bounded by three times a control of the fixture, never by the ceiling.
          assert.notEqual(run['limitMs'], 600_000);
        }
        // A mutant the tool says survives runs without a control: the derived bound is its own.
        assert.ok(
          timings.runs.some((run) => run['limitMs'] === 60_000),
          JSON.stringify(timings.runs),
        );
        // A run past its limit, written in the receipt, changes no verdict: it is read by nobody who judges.
        for (const run of timings.runs) Object.assign(run, { elapsedMs: 10 ** 9, timedOut: true });
        repo.write(receipt(lane), JSON.stringify(timings));
      }
      const accepted = await command(repo, 'collect', JSON.stringify(lanes));
      assert.equal(accepted.status, 0, accepted.output);
    } finally {
      for (const [index, lane] of lanes.entries()) repo.write(receipt(lane), originals[index] as string);
    }
  },
);

const pickleOf = (status: string) => ({
  id: 'pickle',
  pickleSteps: 1,
  attempts: [{ attempt: 0, willBeRetried: false, steps: [{ name: 'step « a step »', status }] }],
});
const passed: RunResult = { timedOut: false, run: { pickles: [pickleOf('PASSED')], runHooks: [] } };
const failed: RunResult = { timedOut: false, run: { pickles: [pickleOf('FAILED')], runHooks: [] } };
type Script = { call: 'discover' | 'run'; tests: string[]; limit: number; answer: Timed }[];
const stopped: RunResult = { timedOut: true, run: { failure: 'arrêté à sa limite' } };

Then('the replay reports each run it starts, as it ended, and only those', async function () {
  const repo = repository(this);
  const file = 'src/runs.mjs';
  const source = 'export const original = true;\n';
  repo.write(file, source);
  const location = 'specs/runs.feature:4';
  const wide = Array.from({ length: 24 }, (_, index) => 'specs/runs.feature:' + (2 + index * 2));
  const witness = { location, pickle: 'pickle', step: 0, name: 'step « a step »' };
  const make = (id: string, status: string, tests: string[], survives = false): ReplayCase => ({
    file,
    source,
    mutated: 'export const original = false;\n',
    tests,
    fallback: [],
    problem: null,
    mutant: { id, status } as MutantRecord,
    expectation: { survives },
  });
  const cases = [
    make('first', 'RuntimeError', wide),
    make('second', 'RuntimeError', wide),
    make('killed', 'Killed', [location]),
    make('survivor', 'Survived', [location], true),
  ];
  // Every call of the replay on the runner, in order, with what it answers. A control of one scenario is shared by
  // the three mutants that ask for it: only the first is run. The killed mutant is detected by a run stopped at its
  // limit, a broken run, which a fresh control follows; the survivor has no control and the limit of the gate.
  const script: Script = [
    { call: 'discover', tests: wide, limit: 20_000, answer: { result: failed, ms: 11, witness } },
    { call: 'run', tests: [location], limit: 20_000, answer: { result: passed, ms: 6 } },
    { call: 'run', tests: [location], limit: 10_018, answer: { result: failed, ms: 3, witness } },
    { call: 'discover', tests: wide, limit: 20_000, answer: { result: failed, ms: 12, witness } },
    { call: 'run', tests: [location], limit: 10_018, answer: { result: failed, ms: 4, witness } },
    { call: 'run', tests: [location], limit: 10_018, answer: { result: stopped, ms: 77 } },
    { call: 'run', tests: [location], limit: 20_000, answer: { result: passed, ms: 8 } },
    { call: 'run', tests: [location], limit: 20_000, answer: { result: passed, ms: 9 } },
  ];
  const scripted = (calls: Script): Runner => {
    const next = (call: 'discover' | 'run', tests: readonly string[], limit: number): Timed => {
      const step = calls.shift();
      assert.ok(step !== undefined, 'a run nobody scripted');
      assert.deepEqual([step.call, step.tests, step.limit], [call, tests, limit]);
      return step.answer;
    };
    return {
      discover: async (tests, limit) => next('discover', tests, limit),
      run: async (tests, limit) => next('run', tests, limit),
    };
  };
  const runner = scripted(script);
  const runs: ReplayRun[] = [];
  const entries = await replayAll(cases, repo.workspace(), runner, 20_000, {
    discoverRuntimeErrors: true,
    onRun: (run) => runs.push(run),
  });
  assert.deepEqual(script, []);
  assert.deepEqual(
    entries.map(({ divergence }) => divergence),
    [null, null, null, null],
  );
  const run = (
    id: string,
    kind: ReplayRun['kind'],
    scenarios: number,
    limitMs: number,
    ms: number,
    timedOut = false,
  ) => ({ file, id, kind, scenarios, limitMs, ms, timedOut }) satisfies ReplayRun;
  assert.deepEqual(runs, [
    run('first', 'discovery', 24, 20_000, 11),
    run('first', 'control', 1, 20_000, 6),
    run('first', 'mutant', 1, 10_018, 3),
    run('second', 'discovery', 24, 20_000, 12),
    run('second', 'mutant', 1, 10_018, 4),
    run('killed', 'mutant', 1, 10_018, 77, true),
    run('killed', 'recheck', 1, 20_000, 8),
    run('survivor', 'mutant', 1, 20_000, 9),
  ]);
  // A replay that is not asked for the runs does not need to be: no hook, no failure.
  const quietScript: Script = [
    { call: 'run', tests: [location], limit: 20_000, answer: { result: passed, ms: 1 } },
  ];
  const quiet = await replayAll([cases[3] as ReplayCase], repo.workspace(), scripted(quietScript), 20_000);
  assert.deepEqual(quietScript, []);
  assert.deepEqual(
    quiet.map(({ divergence }) => divergence),
    [null],
  );
  assert.equal(repo.read(file), source);
});

Then(
  'the local replay records every run it started beside its record, both naming the same report',
  function () {
    const repo = repository(this);
    const record = JSON.parse(repo.read('reports/mutation/replay.json')) as { report: string };
    const timings = JSON.parse(repo.read('reports/mutation/replay-runs.json')) as {
      report: string;
      runs: Record<string, unknown>[];
    };
    assert.deepEqual(Object.keys(timings).sort(), ['report', 'runs']);
    assert.equal(timings.report, record.report);
    assert.ok(timings.runs.length > 0);
    for (const run of timings.runs) {
      assert.deepEqual(Object.keys(run).sort(), [
        'elapsedMs',
        'file',
        'id',
        'kind',
        'limitMs',
        'scenarios',
        'timedOut',
      ]);
      assert.ok(['discovery', 'control', 'mutant', 'recheck'].includes(run['kind'] as string));
      assert.ok(Number.isSafeInteger(run['elapsedMs']) && (run['elapsedMs'] as number) >= 0);
      assert.ok(Number.isSafeInteger(run['scenarios']) && (run['scenarios'] as number) > 0);
      // A control and a run without one are bounded by the bound derived from the scenarios of the report (one minute
      // for a fixture suite), not by the ceiling of the gate configuration, 600 000 ms; a mutant with a control, by
      // its control.
      if (run['kind'] !== 'mutant') assert.equal(run['limitMs'], 60_000);
      assert.ok(Number.isSafeInteger(run['limitMs']));
      assert.equal(typeof run['timedOut'], 'boolean');
    }
  },
);

Then('a refused local replay leaves no receipt of runs nor their journal', function () {
  const repo = repository(this);
  assert.equal(repo.exists('reports/mutation/replay-runs.json'), false);
  assert.equal(repo.exists('reports/mutation/replay-runs.ndjson'), false);
});

// The receipt of an earlier replay and its journal, which a replay that is refused must not leave behind and one that
// runs must replace.
Given('the gate repository holds the receipt of runs of an earlier replay and its journal', function () {
  const repo = repository(this);
  repo.write('reports/mutation/replay-runs.json', '{"report":"stale","runs":[]}\n');
  repo.write('reports/mutation/replay-runs.ndjson', '{"header":{"report":"stale"},"lists":["runs"]}\n');
  assert.equal(repo.exists('reports/mutation/replay-runs.json'), true);
});

Then('a replay that throws after two runs leaves the receipt of those runs', async function () {
  const repo = repository(this);
  const file = 'src/thrown.mjs';
  const source = 'export const original = true;\n';
  repo.write(file, source);
  const location = 'specs/thrown.feature:4';
  const make = (id: string): ReplayCase => ({
    file,
    source,
    mutated: 'export const original = false;\n',
    tests: [location],
    fallback: [],
    problem: null,
    mutant: { id, status: 'Survived' } as MutantRecord,
    expectation: { survives: true },
  });
  let calls = 0;
  const runner: Runner = {
    async run() {
      calls++;
      if (calls === 3) throw new Error('the replay stops here');
      return { result: passed, ms: 40 + calls };
    },
  };
  const receipt = 'reports/mutation/thrown-runs.json';
  const fresh = discardTimings(repo.workspace(), receipt);
  const journal = openTimingJournal(repo.workspace(), fresh, { report: 'thrown' }, ['runs']);
  await assert.rejects(
    replayAll([make('a'), make('b'), make('c')], repo.workspace(), runner, 20_000, {
      onRun: (ended) => journal.record('runs', recordedRun(ended)),
    }),
    /the replay stops here/,
  );
  const run = (id: string, elapsedMs: number) => ({
    file,
    id,
    kind: 'mutant',
    scenarios: 1,
    limitMs: 20_000,
    timedOut: false,
    elapsedMs,
  });
  // Killed there, the replay leaves its journal and no receipt; the journal holds the two runs, as the receipt formed
  // from it once the replay ends.
  const runs = { report: 'thrown', runs: [run('a', 41), run('b', 42)] };
  assert.equal(repo.exists(receipt), false);
  assert.deepEqual(receiptOf(repo.read('reports/mutation/thrown-runs.ndjson')), runs);
  journal.close();
  assert.deepEqual(JSON.parse(repo.read(receipt)), runs);
  assert.equal(repo.read(file), source);
});

Then('the local replay left the receipt of its report with no run', function () {
  const repo = repository(this);
  const record = JSON.parse(repo.read('reports/mutation/replay.json')) as {
    report: string;
    mutants: unknown[];
  };
  assert.deepEqual(record.mutants, []);
  assert.deepEqual(JSON.parse(repo.read('reports/mutation/replay-runs.json')), {
    report: record.report,
    runs: [],
  });
});

function temporaryFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return temporaryFiles(path);
    return entry.name.endsWith('.tmp') ? [path] : [];
  });
}

Then('no temporary file is left in the reports of the gate repository', function () {
  const repo = repository(this);
  assert.ok(repo.exists('reports'));
  assert.deepEqual(temporaryFiles(repo.path('reports')), []);
});

Then('the workspace replaces a receipt, leaving no temporary file and no open descriptor', function () {
  const repo = repository(this);
  const workspace = repo.workspace();
  // The descriptors of this process (/dev/fd on macOS and Linux): `replace` opens one per call and must close it.
  const descriptors = readdirSync('/dev/fd').length;
  workspace.replace('reports/receipt/receipt.json', 'first\n');
  assert.equal(repo.read('reports/receipt/receipt.json'), 'first\n');
  workspace.replace('reports/receipt/receipt.json', 'second\n');
  assert.equal(repo.read('reports/receipt/receipt.json'), 'second\n');
  assert.deepEqual(temporaryFiles(repo.path('reports/receipt')), []);
  assert.equal(readdirSync('/dev/fd').length, descriptors);
});

Then(
  'the workspace fails to replace a receipt when {string} with {string}, leaving the old receipt whole, what it found untouched and no temporary file of its own',
  function (obstacle: string, code: string) {
    const repo = repository(this);
    const workspace = repo.workspace();
    const path = 'reports/receipt/receipt.json';
    const file = workspace.path(path);
    const directory = dirname(file);
    const temporary = `${file}.${process.pid}.tmp`;
    const outside = repo.path('outside.txt');
    workspace.replace(path, 'old\n');
    // What the call finds at the temporary name before it runs: it did not create it, so it neither writes through it
    // nor removes it.
    let planted: 'directory' | 'link' | 'dangling' | null = null;
    if (obstacle === 'the directory refuses a new file') {
      chmodSync(directory, 0o500);
    } else if (obstacle === 'a directory holds the name of the temporary file') {
      mkdirSync(temporary);
      writeFileSync(join(temporary, 'inside'), 'x');
      planted = 'directory';
    } else if (obstacle === 'a link holds the name of the temporary file') {
      writeFileSync(outside, 'outside\n');
      symlinkSync(outside, temporary);
      planted = 'link';
    } else if (obstacle === 'a dangling link holds the name of the temporary file') {
      symlinkSync(outside, temporary);
      planted = 'dangling';
    } else {
      assert.equal(obstacle, 'a directory holds the name of the receipt');
      rmSync(file);
      mkdirSync(file);
    }
    try {
      assert.throws(() => workspace.replace(path, 'new\n'), { code });
    } finally {
      chmodSync(directory, 0o700);
    }
    if (obstacle === 'a directory holds the name of the receipt') assert.ok(statSync(file).isDirectory());
    else {
      assert.ok(lstatSync(file).isFile());
      assert.equal(repo.read(path), 'old\n');
    }
    if (planted === 'directory') {
      assert.ok(lstatSync(temporary).isDirectory());
      assert.equal(readFileSync(join(temporary, 'inside'), 'utf8'), 'x');
    }
    if (planted === 'link') {
      assert.ok(lstatSync(temporary).isSymbolicLink());
      assert.equal(readlinkSync(temporary), outside);
      assert.equal(readFileSync(outside, 'utf8'), 'outside\n');
    }
    if (planted === 'dangling') {
      assert.ok(lstatSync(temporary).isSymbolicLink());
      assert.equal(readlinkSync(temporary), outside);
      assert.equal(existsSync(outside), false);
    }
    const left = readdirSync(directory).filter((name) => name.endsWith('.tmp'));
    assert.deepEqual(left, planted === null ? [] : [basename(temporary)]);
  },
);

Then(
  'a hosted replay lane that cannot apply its first mutant leaves the receipt of timings of its lane, with no mutant and no run',
  async function () {
    const repo = repository(this);
    const lanes = this.state['hosted lanes'] as number[];
    for (const lane of lanes) {
      const output = `reports/replay-shards/${lane}`;
      const { producer, manifest, record } = JSON.parse(repo.read(output + '/replay.json')) as {
        producer: string;
        manifest: string;
        record: { report: string };
      };
      // A workspace without the lease, which alone may apply a mutant: the lane stops at its first mutant, before
      // any run of cucumber-js and before any mutant ends (GATE_ACTIVE_LEASE_REQUIRED), as a lane killed then would.
      let text = '';
      const status = await runHostedGate(['replay', String(lane)], {
        root: repo.dir,
        out: { write: (chunk) => (text += chunk) },
        workspace: new Workspace(repo.dir),
        // The lanes were planned by the gate of a change: so is this replay, now: whatever the environment of the suite.
        env: {},
      });
      assert.notEqual(status, 0, text);
      assert.match(text, /GATE_ACTIVE_LEASE_REQUIRED/);
      assert.equal(repo.exists(output + '/replay.json'), false);
      assert.deepEqual(JSON.parse(repo.read(output + '/timings.json')), {
        producer,
        manifest,
        report: record.report,
        mutants: [],
        runs: [],
      });
    }
  },
);
