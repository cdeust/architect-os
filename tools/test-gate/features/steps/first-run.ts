import type { DataTable } from '@cucumber/cucumber';
import {
  DryRunStatus,
  MutantRunStatus,
  TestStatus,
  type DryRunOptions,
  type DryRunResult,
  type MutantRunOptions,
  type TestRunner,
} from '@stryker-mutator/api/test-runner';
import { PluginKind } from '@stryker-mutator/api/plugin';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { mock } from 'node:test';
import type { Detection, Finding } from '../../src/domain/finding.js';
import { numbered, partOf, type WorkPolicy } from '../../src/domain/work.js';
import { firstRunOnly, strykerPlugins } from '../../src/infrastructure/first-run-plugin.js';
import {
  evidenceText,
  FIRST_RUN,
  FIRST_RUN_TIMES,
  firstRunText,
  joinFirstRun,
  knownFrom,
  type Evidence,
} from '../../src/infrastructure/first-run.js';
import type { GatePlan } from '../../src/infrastructure/gate-plan.js';
import { mutantReport } from '../../src/infrastructure/mutant-report.js';
import { sha256 } from '../../src/infrastructure/replay.js';
import { gateReportPath } from '../../src/infrastructure/report-paths.js';
import { Given, Then, When, repository, type GateWorld } from './repository.js';
import { workPolicy } from './work.js';

// Steps of features/first-run.feature: what Stryker leaves of each part, made here from two tables, then joined.

const ROOT = '/checkout';
const FILE = 'src/a.mjs';
const SOURCE = 'let a = true;\nlet b = true;\nlet c = true;\n';

interface NativeMutant {
  id: string;
  mutatorName: string;
  replacement: string;
  status: string;
  statusReason?: string;
  static?: boolean;
  coveredBy: string[];
  location: { start: { line: number; column: number }; end: { line: number; column: number } };
}

/** What a part leaves, before it is written: its files, its tests and its times. */
interface Part {
  mutate: string[];
  source: string;
  mutants: NativeMutant[];
  tests: { id: string; feature: string; line: number }[];
  elapsedMs: number;
  times: Record<string, number>;
  /** The text of its times, when it is no JSON. */
  timesText?: string;
}

interface Scene {
  plan: GatePlan;
  rows: { scenario: string; ms: number; mutants: string[] }[];
  aroundMs: number;
  atLoad: { mutant: string; part: number }[];
  fault: (parts: Part[]) => void;
  joined?: Evidence;
}

const sceneOf = (world: GateWorld) => world.state['first run'] as Scene;
const listed = (list: string) => (list === '' ? [] : list.split(', '));

Given('a plan whose one file holds the mutants:', function (table: DataTable) {
  const mutants = table.hashes().map((row) => ({
    start: { line: Number(row['line']), column: 9 },
    end: { line: Number(row['line']), column: 13 },
    mutatorName: row['mutator'] as string,
    replacement: row['replacement'] as string,
    ignored: row['set aside'] || null,
  }));
  const lot = {
    file: FILE,
    sourceSha256: sha256(SOURCE),
    whole: true,
    lines: [],
    nativeMutants: mutants.length,
    mutants,
  };
  const plan = {
    head: 'head',
    firstParent: 'parent',
    destination: 'main',
    canary: 'src/canary.mjs',
    lots: [lot],
    suite: 4,
    scenarios: [],
    jobs: { suite: 1, first: 1, lanes: 1 },
  } as unknown as GatePlan;
  this.state['first run'] = { plan, rows: [], aroundMs: 0, atLoad: [], fault: () => {} } satisfies Scene;
});

function dividedIn(scene: Scene, first: number): void {
  const scenarios = scene.rows.map(({ scenario }) => scenario);
  scene.plan = { ...scene.plan, scenarios, jobs: { ...scene.plan.jobs, first } };
}

Given(
  'a first run of {int} parts whose scenarios last, and run:',
  function (parts: number, table: DataTable) {
    const scene = sceneOf(this);
    scene.rows = table.hashes().map((row) => ({
      scenario: row['scenario'] as string,
      ms: Number(row['ms']),
      mutants: listed(row['mutants'] as string),
    }));
    dividedIn(scene, parts);
  },
);

Given('the plan has {int} part', function (parts: number) {
  dividedIn(sceneOf(this), parts);
});

Given('each part took {int} ms around its scenarios', function (ms: number) {
  sceneOf(this).aroundMs = ms;
});

Given('mutant {int} runs at load in part {int}', function (mutant: number, part: number) {
  sceneOf(this).atLoad.push({ mutant: String(mutant), part });
});

type Costs = Partial<Pick<WorkPolicy, 'scenarioMs' | 'jobMs'>>;

function assertPart(world: GateWorld, part: number, features: string, limitMs: number, costs: Costs): void {
  const { plan } = sceneOf(world);
  const text = firstRunText(plan, part, workPolicy(costs));
  assert.deepEqual(JSON.parse(text), { lots: plan.lots, features: listed(features), limitMs });
}

Then(
  'part {int} plays {string} on the files of the plan, for at most {int} ms with {int} ms a scenario',
  function (part: number, features: string, limitMs: number, scenarioMs: number) {
    assertPart(this, part, features, limitMs, { scenarioMs });
  },
);

Then(
  'part {int} plays {string} on the files of the plan, for at most {int} ms, with {int} ms a scenario and jobs of {int} ms',
  function (part: number, features: string, limitMs: number, scenarioMs: number, jobMs: number) {
    assertPart(this, part, features, limitMs, { scenarioMs, jobMs });
  },
);

/** What Stryker leaves of part `number` when nothing goes wrong. */
function partOfRun({ plan, rows, aroundMs, atLoad }: Scene, number: number): Part {
  const own = partOf(rows, number, plan.jobs.first);
  const tests = own.map(({ scenario }) => {
    const [feature, line] = scenario.split(':') as [string, string];
    return { id: `t-${scenario}`, feature, line: Number(line) };
  });
  // Two alike mutants are one for whoever covers: the scenarios of the second are those of the first.
  const runs = (mutant: string) =>
    own.filter(({ mutants }) => mutants.includes(mutant === '3' ? '2' : mutant)).map((row) => row.scenario);
  const lots = plan.lots[0] as GatePlan['lots'][number];
  const mutants = lots.mutants.map(
    ({ start, end, mutatorName, replacement, ignored }, index): NativeMutant => {
      const id = String(index + 1);
      const coveredBy = runs(id).map((scenario) => `t-${scenario}`);
      const row = { id, mutatorName, replacement, location: { start, end } };
      if (ignored !== null) return { ...row, status: 'Ignored', statusReason: ignored, coveredBy: [] };
      const loaded = atLoad.some(({ mutant, part }) => mutant === id && part === number);
      const status = loaded || coveredBy.length > 0 ? 'Survived' : 'NoCoverage';
      return { ...row, status, static: loaded, coveredBy };
    },
  );
  return {
    mutate: [FILE],
    source: SOURCE,
    mutants,
    tests,
    elapsedMs: Math.max(0, own.reduce((sum, { ms }) => sum + ms, 0) + aroundMs),
    times: Object.fromEntries(own.map(({ scenario, ms }) => [scenario, ms])),
  };
}

function written({ mutate, source, mutants, tests, elapsedMs, times, timesText }: Part) {
  const testFiles: Record<string, { tests: object[] }> = {};
  for (const { id, feature, line } of tests)
    (testFiles[feature] ??= { tests: [] }).tests.push({
      id,
      name: id,
      location: { start: { line, column: 1 } },
    });
  return {
    native: JSON.stringify({ files: { [FILE]: { source, mutants } }, testFiles, config: { mutate } }),
    times: timesText ?? JSON.stringify({ elapsedMs, scenarios: times }),
  };
}

function join(scene: Scene): Evidence {
  const parts = numbered(scene.plan.jobs.first).map((number) => partOfRun(scene, number));
  scene.fault(parts);
  return joinFirstRun(ROOT, { plan: scene.plan, hash: 'the plan' }, parts.map(written));
}

When('the parts of the first run are joined', function () {
  const scene = sceneOf(this);
  scene.joined = join(scene);
  assert.equal(scene.joined.plan, 'the plan');
});

Then('its scenarios cost {string} ms', function (costs: string) {
  assert.deepEqual(sceneOf(this).joined?.costs, listed(costs).map(Number));
});

Then('its mutants are run by:', function (table: DataTable) {
  const { plan, joined } = sceneOf(this);
  const ran = Object.entries((joined as Evidence).coverage).map(([key, { atLoad, scenarios }]) => ({
    mutant: key,
    scenarios: scenarios.map((index) => plan.scenarios[index]).join(', '),
    atLoad,
  }));
  assert.deepEqual(
    ran,
    table.hashes().map((row) => ({
      mutant: `${FILE}#${row['mutant']}`,
      scenarios: row['scenarios'],
      atLoad: row['at load'] === 'yes',
    })),
  );
});

/** The first run as the jobs that judge read it. */
function knownOf({ plan, joined }: Scene) {
  return knownFrom({ plan, hash: 'the plan' }, evidenceText(joined as Evidence));
}

Then('the scenarios that ran {string} at all are {string}', function (file: string, scenarios: string) {
  assert.deepEqual([...knownOf(sceneOf(this)).near], [[file, new Set(listed(scenarios))]]);
});

Then('the report says of the mutants, once the gate found:', function (table: DataTable) {
  const found = new Map<string, Finding>();
  for (const row of table.hashes()) {
    const by = listed(row['by'] as string);
    const finding = row['found'] as Detection | 'passes' | '';
    if (finding === '') continue;
    found.set(
      `${FILE}#${row['mutant']}`,
      finding === 'passes' ? { outcome: 'passes' } : { outcome: 'detected', how: finding, by },
    );
  }
  const known = knownOf(sceneOf(this));
  const { files } = JSON.parse(mutantReport(known, found, () => SOURCE).text) as {
    files: Record<string, { mutants: (NativeMutant & { killedBy: string[] })[] }>;
  };
  const named = (ids: string[]) => ids.map((id) => known.plan.scenarios[Number(id)]).join(', ');
  assert.deepEqual(
    files[FILE]?.mutants.map((mutant, index) => ({
      mutant: String(index + 1),
      status: mutant.status,
      reason: mutant.statusReason,
      killedBy: named(mutant.killedBy),
      coveredBy: named(mutant.coveredBy),
      atLoad: mutant.static,
    })),
    table.hashes().map((row) => ({
      mutant: row['mutant'],
      status: row['status'],
      reason: row['reason'] || undefined,
      killedBy: row['by'],
      coveredBy: row['covered by'],
      atLoad: row['at load'] === 'yes',
    })),
  );
});

const extra = (status: string, reason?: string): NativeMutant => ({
  id: 'extra',
  mutatorName: 'StringLiteral',
  replacement: '""',
  status,
  ...(reason === undefined ? { static: false } : { statusReason: reason }),
  coveredBy: [],
  location: { start: { line: 1, column: 1 }, end: { line: 1, column: 4 } },
});

const FAULTS: Record<string, (parts: [Part, Part]) => void> = {
  'one part fewer': (parts) => void (parts as Part[]).pop(),
  'one part more': (parts) => void (parts as Part[]).push(parts[0]),
  'a scenario that was not timed': ([one]) => void delete one.times['b.feature:3'],
  'a scenario timed under another name': ([one]) => {
    delete one.times['b.feature:3'];
    one.times['c.feature:3'] = 1;
  },
  'a scenario of another part timed too': ([one]) => void (one.times['a.feature:7'] = 1),
  'times that are no JSON': ([one]) => void (one.timesText = '{'),
  'a time below zero': ([one]) => void (one.times['b.feature:3'] = -1),
  'a scenario that did not run': ([one]) => void one.tests.pop(),
  'a scenario that ran under another name': ([one]) => void (one.tests[1]!.line = 4),
  'a scenario of another part': ([one, two]) => void one.tests.push(two.tests[0]!),
  'the files of another plan': ([one]) => void (one.mutate = ['src/b.mjs']),
  'another source': ([one]) => void (one.source += '\n'),
  'a mutant missing': ([, two]) => void two.mutants.shift(),
  'an active mutant out of the plan': ([one]) => void one.mutants.push(extra('NoCoverage')),
  'a mutant out of the plan, set aside': ([one]) => void one.mutants.push(extra('Ignored', 'hors lot')),
  'a mutant that does not say when it runs': ([, two]) => void delete two.mutants[0]!.static,
};

Given('the first run left {}', function (fault: string) {
  sceneOf(this).fault = FAULTS[fault] as (parts: Part[]) => void;
});

Then('the parts of the first run are refused: {string}', function (refusal: string) {
  const scene = sceneOf(this);
  assert.throws(
    () => join(scene),
    (error: Error) => error.message.startsWith(refusal) || assert.equal(error.message, refusal) === undefined,
  );
});

const RUNS: Record<string, DryRunResult> = {
  Complete: {
    status: DryRunStatus.Complete,
    tests: [
      { id: 'a.feature:3', name: 'one', status: TestStatus.Success, timeSpentMs: 3 },
      { id: 'a.feature:7', name: 'two', status: TestStatus.Success, timeSpentMs: 4.5 },
    ],
  },
  Error: { status: DryRunStatus.Error, errorMessage: 'no' },
  Timeout: { status: DryRunStatus.Timeout },
};

interface Plugin {
  given: DryRunResult;
  answer: DryRunResult;
  asked: unknown[];
  recorded: { elapsedMs: number; scenarios: Record<string, number> }[];
}

/** What the clock says when the runner under test is asked, and how long the run it times takes. */
const [ASKED_AT, TOOK] = [1000, 20];

/** The runner under test, over one that answers `given` 20 ms after it was asked, on the clock `clock`. */
function runnerOver(given: DryRunResult, clock = { now: ASKED_AT }) {
  const asked: unknown[] = [];
  const recorded: Plugin['recorded'] = [];
  const runner = firstRunOnly(
    {
      init: async () => void asked.push('init'),
      dryRun: async (options) => {
        asked.push(options);
        clock.now += TOOK;
        return given;
      },
    },
    (times) => recorded.push(times),
  );
  return { runner, asked, recorded };
}

When('the runner of the first run plays a run that is {string}', async function (status: string) {
  const given = RUNS[status] as DryRunResult;
  const clock = { now: ASKED_AT };
  const { runner, asked, recorded } = runnerOver(given, clock);
  const options = { timeout: 7 } as DryRunOptions;
  const now = mock.method(performance, 'now', () => clock.now);
  try {
    await runner.init?.();
    const answer = await runner.dryRun(options);
    assert.deepEqual(asked, ['init', options]);
    this.state['plugin'] = { given, answer, asked, recorded } satisfies Plugin;
  } finally {
    now.mock.restore();
  }
});

Then('Stryker is given that run', function () {
  const { given, answer } = this.state['plugin'] as Plugin;
  assert.equal(answer, given);
});

Then('what each scenario took is recorded, and the run around them', function () {
  const { recorded } = this.state['plugin'] as Plugin;
  assert.deepEqual(recorded, [{ elapsedMs: TOOK, scenarios: { 'a.feature:3': 3, 'a.feature:7': 4.5 } }]);
});

// The factory of a test runner is given the injector of Stryker (typed-inject): a value, then the class to build.
When('Stryker asks the plugin {string} for a first run', async function (name: string) {
  const given = RUNS['Complete'] as DryRunResult;
  const asked: unknown[] = [];
  const cucumber = {
    init: async () => void asked.push('init'),
    dryRun: async (options: DryRunOptions) => {
      asked.push(options);
      return given;
    },
  };
  const injector = { provideValue: () => injector, injectClass: () => cucumber };
  const plugin = strykerPlugins.find((one) => one.name === name);
  assert.equal(plugin?.kind, PluginKind.TestRunner);
  const factory = plugin.factory as unknown as { (given: unknown): TestRunner; inject: readonly string[] };
  assert.deepEqual(factory.inject, ['$injector']);
  const previous = process.env;
  process.env = { ...previous, ...repository(this).admittedEnvironment() };
  try {
    // Where the job wrote the part of this run.
    mkdirSync(dirname(gateReportPath(process.env, FIRST_RUN)), { recursive: true });
    const runner = factory(injector);
    const options = { timeout: 7 } as DryRunOptions;
    await runner.init?.();
    const answer = await runner.dryRun(options);
    assert.deepEqual(asked, ['init', options]);
    this.state['plugin'] = { given, answer, asked, recorded: [] } satisfies Plugin;
    this.state['times'] = JSON.parse(readFileSync(gateReportPath(process.env, FIRST_RUN_TIMES), 'utf8'));
  } finally {
    process.env = previous;
  }
});

Then('its times are left for the job that joins the parts', function () {
  const { elapsedMs, scenarios } = this.state['times'] as Plugin['recorded'][number];
  assert.deepEqual(scenarios, { 'a.feature:3': 3, 'a.feature:7': 4.5 });
  assert.ok(elapsedMs >= 0);
});

Then('nothing is recorded', function () {
  assert.deepEqual((this.state['plugin'] as Plugin).recorded, []);
});

Then(
  'the runner of the first run answers for a mutant without a run, and says that it reloads its environment',
  async function () {
    const { runner, asked, recorded } = runnerOver(RUNS['Complete'] as DryRunResult);
    const answer = await runner.mutantRun({} as MutantRunOptions);
    assert.deepEqual(answer, { status: MutantRunStatus.Survived, nrOfTests: 0 });
    assert.deepEqual(await runner.capabilities(), { reloadEnvironment: true });
    assert.deepEqual([asked, recorded], [[], []]);
  },
);
