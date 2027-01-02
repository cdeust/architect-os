import type { DataTable } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import type { RunResult } from '../../src/domain/replay.js';
import { numbered, type WorkPolicy } from '../../src/domain/work.js';
import { mutationLots } from '../../src/infrastructure/mutation-inventory.js';
import { runHostedGate } from '../../src/infrastructure/hosted-gate.js';
import { settled } from '../../src/infrastructure/hosted-job.js';
import { CucumberRunner, type Timed } from '../../src/infrastructure/replay.js';
import {
  Campaign,
  filesOf,
  passed,
  type Answer,
  type ModelFile,
  type ModelFunction,
  type ModelSuite,
} from './campaign.js';
import { CONFIG_PATH } from '../../src/infrastructure/config.js';
import { FIRST_RUN } from '../../src/infrastructure/first-run.js';
import { DEBT_PATH, Given, Then, When, repository, type GateWorld } from './repository.js';

// Steps of features/hosted-gate.feature: the commands of the jobs of .github/workflows/gate-run.yml, one after the
// other, on a model of a suite (campaign.ts).

const LONG = { timeout: 600_000 };

export function campaign(world: GateWorld): Campaign {
  const found = world.state['campaign'];
  assert.ok(found instanceof Campaign, 'a campaign must be given first');
  return found;
}

/** `count` scenarios, a hundred to a feature. */
const suiteOf = (count: number): string[] =>
  numbered(count).map((n) => `features/f${Math.ceil(n / 100)}.feature:${((n - 1) % 100) + 3}`);

/** The committed numbers. */
const COMMITTED = JSON.parse(
  readFileSync(new URL('../../hosted-work.json', import.meta.url), 'utf8'),
) as WorkPolicy;

/** The jobs each stage has at once: the `max-parallel` of its matrix in the workflow. */
const { jobs: HOSTED_JOBS } = parse(
  readFileSync(new URL('../../../../.github/workflows/gate-run.yml', import.meta.url), 'utf8'),
) as { jobs: Record<string, { strategy?: { 'max-parallel'?: number } }> };
const atOnce = (job: string): number => {
  const held = HOSTED_JOBS[job]?.strategy?.['max-parallel'];
  assert.ok(held !== undefined, `the matrix of ${job} has no max-parallel`);
  return held;
};

/** Those a run of the model takes its time from. */
const MEASURED = { scenarioMs: COMMITTED.scenarioMs, runStartMs: COMMITTED.runStartMs };

/** The scenarios that run a function of `changeOf`, and what a mutant of it then costs: three runs, six scenarios. */
const FEW = 6;
const MODEL_POLICY = { mutantMs: 3 * MEASURED.runStartMs + FEW * MEASURED.scenarioMs };

/** A change of `mutants` mutants, two to a function; six scenarios run each function and the last of them sees it. */
function changeOf(mutants: number, scenarios: readonly string[]): ModelFile[] {
  const functions = numbered(mutants / 2).map((n): ModelFunction => {
    const runBy = numbered(FEW).map((step) => scenarios[(n * 31 + step * 7) % scenarios.length] as string);
    return { name: `f${n}`, runBy, seenBy: runBy.slice(-1) };
  });
  return numbered(Math.ceil(functions.length / 25)).map((n) => ({
    path: `modules/m${n}/src/m.mjs`,
    functions: functions.slice((n - 1) * 25, n * 25),
  }));
}

function open(world: GateWorld, suite: ModelSuite, policy: Record<string, number> = {}): Campaign {
  const opened = new Campaign(repository(world), suite, { ...MODEL_POLICY, ...policy });
  world.state['campaign'] = opened;
  return opened;
}

Given('a change of {int} mutants in a suite of {int} scenarios', function (mutants: number, count: number) {
  const scenarios = suiteOf(count);
  open(this, { files: changeOf(mutants, scenarios), scenarios, ...MEASURED });
});

Given('a change of documents alone, in a suite of {int} scenarios', function (count: number) {
  open(this, { files: [], documents: ['docs/read-me.md'], scenarios: suiteOf(count), ...MEASURED });
});

Then('the first run plays {string} alone, for at most {int} s', function (features: string, seconds: number) {
  const own = campaign(this);
  assert.equal(own.plan().jobs.first, 1);
  const { lots, ...part } = JSON.parse(own.repo.read(FIRST_RUN));
  assert.deepEqual(part, { features: [features], limitMs: seconds * 1000 });
  assert.deepEqual(lots, own.plan().lots);
});

Given(
  'a change of {int} mutants that each cost what the committed policy says, in a suite of {int} scenarios',
  function (mutants: number, count: number) {
    const scenarios = suiteOf(count);
    const { mutantMs } = COMMITTED;
    // Three runs detect it: its scenarios, the last of which sees it, then that one alone, on the original and again.
    const witnessMs = (mutantMs - 3 * MEASURED.runStartMs - (FEW - 1) * MEASURED.scenarioMs) / 3;
    open(this, { files: changeOf(mutants, scenarios), scenarios, ...MEASURED, witnessMs }, { mutantMs });
  },
);

Given(
  'a change of {int} mutants in a suite of {int} scenarios, with jobs of {int} s',
  function (mutants: number, count: number, seconds: number) {
    const scenarios = suiteOf(count);
    const files = changeOf(mutants, scenarios);
    open(this, { files, scenarios, ...MEASURED }, { jobMs: seconds * 1000 });
  },
);

Given(
  'a change whose one mutant runs at load, seen by the last of {int} scenarios alone',
  function (count: number) {
    const scenarios = suiteOf(count);
    const files = [{ path: 'modules/m/src/m.mjs', functions: [], atLoad: { seenBy: scenarios.slice(-1) } }];
    open(this, { files, scenarios, ...MEASURED });
  },
);

Given(
  'a change whose one mutant runs at load, seen by {string} alone in a suite of {int} scenarios',
  function (scenario: string, count: number) {
    const files = [{ path: 'modules/m/src/m.mjs', functions: [], atLoad: { seenBy: [scenario] } }];
    open(this, { files, scenarios: suiteOf(count), ...MEASURED });
  },
);

Given('a change whose functions are:', function (table: DataTable) {
  const listed = (list: string) => (list === '' ? [] : list.split(', '));
  const functions = table.hashes().map((row): ModelFunction => ({
    name: row['function'] as string,
    runBy: listed(row['run by'] as string),
    seenBy: listed(row['seen by'] as string),
    how: row['how'] as 'fails',
  }));
  const scenarios = numbered(8).map((n) => `features/f.feature:${n}`);
  open(this, { files: [{ path: 'modules/m/src/m.mjs', functions }], scenarios, ...MEASURED });
});

Given(
  'a change whose functions are each run by all of {int} scenarios:',
  function (count: number, table: DataTable) {
    const scenarios = suiteOf(count);
    const functions = table.hashes().map((row): ModelFunction => ({
      name: row['function'] as string,
      runBy: scenarios,
      seenBy: scenarios.filter((scenario) => scenario === row['seen by']),
      how: row['how'] as 'fails',
    }));
    open(this, { files: [{ path: 'modules/m/src/m.mjs', functions }], scenarios, ...MEASURED });
  },
);

Given(
  'a change that declares its one mutant equivalent, with {string}, seen by {string}',
  function (reason: string, seenBy: string) {
    const scenarios = suiteOf(200);
    const atLoad = { seenBy: seenBy === '' ? [] : [seenBy], equivalent: reason };
    open(this, { files: [{ path: 'modules/m/src/m.mjs', functions: [], atLoad }], scenarios, ...MEASURED });
  },
);

async function everyJob(world: GateWorld, afterLanes: (own: Campaign) => void = () => undefined) {
  const own = campaign(world);
  await own.known();
  await own.lanes();
  afterLanes(own);
  const units = await own.units();
  world.state['units'] = units;
  world.state['judged'] = await own.judge();
}

When('every job of the hosted gate runs', LONG, function () {
  return everyJob(this);
});

When(
  'every job of the hosted gate runs, and lane 1 proves nothing of its first mutant, because {string}',
  LONG,
  function (why: string) {
    return everyJob(this, (own) => unproven(own, why));
  },
);

Then('the judge answers {string}', function (output: string) {
  const { code, output: said } = this.state['judged'] as Answer;
  assert.equal(said.trimEnd(), output);
  assert.equal(code, 0);
});

Then('the plan said {string}', function (line: string) {
  const { output } = campaign(this).answers.get('plan') as Answer;
  assert.ok(output.split('\n').includes(line), output);
});

/** The three divisions of the plan, a line each. */
Then('the plan said nothing else', function () {
  const { output } = campaign(this).answers.get('plan') as Answer;
  assert.match(output, /^(?:.+\n){3}$/);
});

Then(
  'the suite took {int} job\\(s), the first run {int}, the looks {int} and the rest {int}',
  function (suite, first, lanes, units) {
    assert.deepEqual(
      { ...campaign(this).plan().jobs, units: this.state['units'] },
      { suite, first, lanes, units },
    );
  },
);

/** The milliseconds of each job of a stage, its start included. */
function stage(own: Campaign, stageName: 'suite' | 'first' | 'lane' | 'unit', jobs: number): number[] {
  const { jobStartMs, runStartMs, scenarioMs } = COMMITTED;
  const { suite, scenarios } = own.plan();
  // The jobs of the suite and of the first run play their scenarios once: they are no command of the model.
  if (stageName === 'suite' || stageName === 'first') {
    const share = Math.ceil((stageName === 'suite' ? suite : scenarios.length) / jobs);
    return numbered(jobs).map(() => jobStartMs + runStartMs + share * scenarioMs);
  }
  return numbered(jobs).map((job) => jobStartMs + (own.answers.get(`${stageName} ${job}`) as Answer).ms);
}

/** How long the jobs of a matrix last when `held` of them run at once and the others wait their turn, in order. */
function elapsed(jobs: readonly number[], held: number): number {
  const free = numbered(held).map(() => 0);
  for (const job of jobs) free[free.indexOf(Math.min(...free))]! += job;
  return Math.max(...free);
}

Then(
  'the longest job works {int} s, and the whole run lasts {float} minutes with 16 jobs at once',
  function (seconds: number, minutes: number) {
    const own = campaign(this);
    const { suite, first, lanes } = own.plan().jobs;
    const matrices = {
      suite: { jobs: stage(own, 'suite', suite), held: atOnce('gate-linux-cucumber') },
      first: { jobs: stage(own, 'first', first), held: atOnce('gate-linux-first') },
      lanes: { jobs: stage(own, 'lane', lanes), held: atOnce('gate-linux-lane') },
      units: { jobs: stage(own, 'unit', this.state['units'] as number), held: atOnce('gate-linux-unit') },
    };
    const longest = Math.max(...Object.values(matrices).flatMap(({ jobs }) => jobs)) - COMMITTED.jobStartMs;
    const last = ({ jobs, held }: { jobs: readonly number[]; held: number }) => elapsed(jobs, held);
    // The suite and the first run start together, each on its own runners; the lanes wait for both, the units for them.
    const whole =
      (Math.max(last(matrices.suite), last(matrices.first)) + last(matrices.lanes) + last(matrices.units)) /
      60_000;
    assert.deepEqual([Math.ceil(longest / 1000), whole.toFixed(1)], [seconds, minutes.toFixed(1)]);
  },
);

Then('every mutant of the change is {word}, by one scenario that sees it', function (status: string) {
  const own = campaign(this);
  const functions = new Map(
    own.suite.files.flatMap((file) => file.functions.map((one) => [one.name, one.seenBy] as const)),
  );
  const found = own.statuses();
  assert.equal(found.length, own.suite.files.slice(1).flatMap((file) => file.functions).length * 2);
  for (const { file, line, status: given, killedBy } of found) {
    assert.equal(given, status);
    const name = own.repo
      .read(file)
      .split('\n')
      .slice(0, line)
      .findLast((text) => text.startsWith('export function '));
    assert.deepEqual(killedBy, functions.get(/function (\w+)/.exec(name as string)?.[1] as string));
  }
});

/** The name of what `file` of the change exports around its line `line`. */
function exportedAt(own: Campaign, file: string, line: number): string {
  const text = own.repo.read(file).split('\n');
  const holder = text.slice(0, line).findLast((one) => one.startsWith('export ')) as string;
  return /(?:function|const) (\w+)/.exec(holder)?.[1] as string;
}

Then('the mutants of the change are:', function (table: DataTable) {
  const own = campaign(this);
  const found = own.statuses().map(({ id, file, line, mutator, status, reason, killedBy }) => ({
    id,
    of: exportedAt(own, file, line),
    mutator,
    status,
    'killed by': killedBy.join(', '),
    reason,
  }));
  assert.deepEqual(
    found,
    table.hashes().map((row, index) => ({ id: found[index]?.id, reason: '', 'killed by': '', ...row })),
  );
});

Then(
  'the first looks left the mutants of {string} to the rest, and together they hold every scenario once',
  function (names: string) {
    const own = campaign(this);
    const file = 'modules/m/src/m.mjs';
    const original = own.repo.read(file).split('\n');
    const parts = new Map<string, (readonly string[])[]>();
    for (const { discover, tests, mutated } of own.runner.runs) {
      if (mutated?.path !== file || !discover || tests.length === 1) continue;
      parts.set(mutated.text, [...(parts.get(mutated.text) ?? []), tests]);
    }
    const left = [...parts].filter(([, held]) => held.length > 1);
    const of = left.map(([text]) => {
      const lines = text.split('\n');
      return exportedAt(own, file, original.findIndex((line, index) => line !== lines[index]) + 1);
    });
    assert.deepEqual([...new Set(of)].join(', '), names);
    const { runBy } = own.suite.files.at(-1)?.functions[0] as ModelFunction;
    for (const [, held] of left) assert.deepEqual(held.flat().sort(), [...runBy].sort());
  },
);

Then(
  'every scenario of the suite ran once on that mutant, in {int} parts, and {string} once more alone',
  function (count: number, again: string) {
    const own = campaign(this);
    const runs = own.runner.runs.filter(({ mutated }) => mutated?.path === 'modules/m/src/m.mjs');
    const parts = runs.filter(({ tests }) => tests.length > 1);
    assert.equal(parts.length, count);
    assert.deepEqual(parts.flatMap(({ tests }) => tests).sort(), [...own.plan().scenarios].sort());
    assert.deepEqual(
      runs.filter((run) => !parts.includes(run)).map(({ tests }) => tests),
      [[again]],
    );
  },
);

Then('the lanes left {int} of the {int} mutants to the rest', function (left: number, all: number) {
  const own = campaign(this);
  const looked = numbered(own.plan().jobs.lanes).flatMap(
    (lane) => (JSON.parse(own.repo.read(filesOf.lane(lane) + '/found.json')) as { found: unknown[] }).found,
  );
  assert.equal(all - looked.length, left);
});

When('the plan job, {int} lanes and the judge derive the plan', LONG, async function (lanes: number) {
  const own = campaign(this);
  let inventories = 0;
  const inventory: typeof mutationLots = (...args) => {
    inventories++;
    return mutationLots(...args);
  };
  own.hosted = (...args) => own.timed(args.join(' '), (job) => runHostedGate(args, { ...job, inventory }));
  await own.whole();
  assert.equal(own.plan().jobs.lanes, lanes);
  this.state['inventories'] = inventories;
});

Then('the change was inventoried {int} times', function (times: number) {
  assert.equal(this.state['inventories'], times);
});

Given(
  'a change of {int} mutants in a suite of {int} scenarios, with {int} jobs at most in a matrix and a first look of one scenario',
  function (mutants: number, count: number, maxJobs: number) {
    const scenarios = suiteOf(count);
    const files = changeOf(mutants, scenarios);
    open(this, { files, scenarios, ...MEASURED }, { maxJobs, jobStartMs: 1 });
  },
);

Given(
  'a change of {int} mutants in a suite of {int} scenarios, on a runner where a run takes {int} s before its first scenario',
  function (mutants: number, count: number, seconds: number) {
    const scenarios = suiteOf(count);
    const files = changeOf(mutants, scenarios);
    open(this, { files, scenarios, ...MEASURED, runStartMs: seconds * 1000 });
  },
);

Given(
  'a change of {int} mutants no scenario sees, each run by one, with lanes that last exactly as long as {int} runs',
  function (mutants: number, runs: number) {
    const [scenarios, runStartMs, scenarioMs] = [suiteOf(8), 60_000, 1000];
    const functions = numbered(mutants / 2).map((n): ModelFunction => {
      return { name: `f${n}`, runBy: scenarios.slice(0, 1), seenBy: [] };
    });
    const suite = { files: [{ path: 'modules/m/src/m.mjs', functions }], scenarios, runStartMs, scenarioMs };
    open(this, suite, { jobMs: runs * (runStartMs + scenarioMs), runnerRatio: 1 });
  },
);

When('the jobs of the hosted gate run up to the units', LONG, async function () {
  const own = campaign(this);
  await own.known();
  await own.lanes();
  await own.done('units');
});

type Fields = Record<string, unknown>;
type Edit = (fields: Fields) => void;

/** Rewrites the JSON of `path`. */
function edit(own: Campaign, path: string, change: Edit): void {
  const fields = JSON.parse(own.repo.read(path)) as Fields;
  change(fields);
  own.repo.write(path, JSON.stringify(fields));
}

const found = (directory: string) => directory + '/found.json';
const { lane, unit, first } = filesOf;
const field =
  (name: string, value: unknown): Edit =>
  (fields) => {
    if (value === undefined) delete fields[name];
    else fields[name] = value;
  };

/** Lane 1 proves nothing of its first mutant, and says `why`. */
const unproven = (own: Campaign, why: string) =>
  edit(own, found(lane(1)), ({ found }) => ((found as unknown[][])[0]![1] = { outcome: 'unproven', why }));

/** What the judge is given in the place of what a job left, by its name in the feature. */
const FAULTS: Record<string, (own: Campaign) => void> = {
  'the answers of lane 2 as those of lane 1': ({ repo }) =>
    repo.write(found(lane(1)), repo.read(found(lane(2)))),
  'the answers of lane 1 bound to another plan': (own) => edit(own, found(lane(1)), field('plan', 'other')),
  'the answers of lane 1 bound to another first run': (own) =>
    edit(own, found(lane(1)), field('evidence', 'other')),
  'the answers of lane 1 bound to units': (own) => edit(own, found(lane(1)), field('units', 'some')),
  'the answers of unit 1 bound to other units': (own) => edit(own, found(unit(1)), field('units', 'other')),
  'the answers of unit 1 bound to no units': (own) => edit(own, found(unit(1)), field('units', undefined)),
  'no answers of lane 2': ({ repo }) => repo.remove(found(lane(2))),
  'no answers of unit 2': ({ repo }) => repo.remove(found(unit(2))),
  'an answer of unit 1 for another mutant': (own) =>
    edit(own, found(unit(1)), ({ found }) => ((found as unknown[][])[0]![0] = 'modules/m1/src/m.mjs#99')),
  'one answer fewer from unit 1': (own) =>
    edit(own, found(unit(1)), ({ found }) => (found as unknown[]).pop()),
  'the answers of lane 1 without a key': (own) => edit(own, found(lane(1)), field('plan', undefined)),
  'the answers of lane 1 with a key nobody writes': (own) => edit(own, found(lane(1)), field('extra', 1)),
  'the answers of lane 1 behind a byte-order mark': ({ repo }) =>
    repo.write(found(lane(1)), '\ufeff' + repo.read(found(lane(1)))),
  'the answers of lane 1 with a byte outside UTF-8': ({ repo }) =>
    writeFileSync(repo.path(found(lane(1))), Buffer.from([0xff])),
  'a canary of lane 2 whose asserted function passes': (own) =>
    edit(own, found(lane(2)), ({ canary }) => ((canary as unknown[][])[0]![1] = { outcome: 'passes' })),
  'the answers of lane 1 without its canary': (own) => edit(own, found(lane(1)), field('canary', [])),
  'an answer of lane 1 that proves nothing and says no reason': (own) => unproven(own, ''),
  'no report of part 2 of the first run': ({ repo }) => repo.remove(first(2) + '/native.json'),
  'the report of part 1 of the first run as that of part 2': ({ repo }) =>
    repo.write(first(2) + '/native.json', repo.read(first(1) + '/native.json')),
  'another first run, whose scenarios lasted longer': (own) =>
    edit(
      own,
      first(2) + '/times.json',
      (fields) => (fields['elapsedMs'] = (fields['elapsedMs'] as number) * 2),
    ),
};

/** The place of the list an announcement of the feature names, in the arguments of `collect`. */
const ANNOUNCED: Record<string, number> = {
  'another list of Cucumber jobs': 0,
  'another list of first runs': 1,
  'another list of lanes': 2,
  'another list of units': 3,
};

When('the judge is given {}', async function (fault: string) {
  const own = campaign(this);
  const lists = own.announced();
  const announced = ANNOUNCED[fault];
  if (announced === undefined) (FAULTS[fault] as (given: Campaign) => void)(own);
  else lists[announced] = '[1,2,3,4,5,6,7,8,9,10,11,12]';
  this.state['answer'] = await own.hosted('collect', ...lists);
});

Then('the hosted gate refuses it: {string}', function (refusal: string) {
  const { code, output } = this.state['answer'] as Answer;
  assert.ok(output.replaceAll('\n', ' ').startsWith(`porte de test hébergée : ${refusal}`), output);
  assert.equal(code, 1);
});

Then('the jobs of the hosted gate said:', function (table: DataTable) {
  const own = campaign(this);
  assert.deepEqual(
    table.hashes().map(({ command }) => ({ command, said: own.answers.get(command as string)?.output })),
    table.hashes().map(({ command, said }) => ({ command, said: (said as string) + '\n' })),
  );
});

Then('the report of the judge is one of Stryker', function () {
  const report = JSON.parse(repository(this).read('reports/mutation/mutation.json')) as Fields;
  const { schemaVersion, thresholds, files, testFiles } = report;
  const tests = Object.values(testFiles as Record<string, { tests: { id: string; name: string }[] }>);
  // mutation-testing-report-schema: the version, the thresholds and the language of each file are required.
  assert.deepEqual(
    {
      schemaVersion,
      thresholds,
      languages: Object.values(files as Record<string, Fields>).map(({ language }) => language),
      tests: tests.flatMap((own) => own.tests.map(({ id, name }) => [id, name])),
    },
    {
      schemaVersion: '2',
      thresholds: { high: 100, low: 100 },
      languages: Object.keys(files as Fields).map(() => 'typescript'),
      tests: campaign(this)
        .plan()
        .scenarios.map((name, index) => [String(index), name]),
    },
  );
});

const LEFT_BY_A_RUN = 'reports/mutants/run-1.ndjson';

Given('an earlier run of a job left what Cucumber reported', function () {
  repository(this).write(LEFT_BY_A_RUN, '{}');
});

Then('no job read what the earlier run left', function () {
  assert.equal(repository(this).exists(LEFT_BY_A_RUN), false);
});

Then('no mutation report is left', function () {
  assert.equal(repository(this).exists('reports/mutation/mutation.json'), false);
});

const MUTATION_PLAN = 'reports/mutation-plan.json';
const FIRST = 'reports/first-run.json';
const LEFT = 'reports/mutant-units.json';

const lotsOf = (fields: Fields) => fields['lots'] as { file: string; sourceSha256: string }[];
const unitsOf = (fields: Fields) => fields['units'] as { mutant: string; scenarios: number[] }[][];

/** What a job is given in the place of what an earlier one left, by its name in the feature. */
const GIVEN: Record<string, (own: Campaign) => void> = {
  'the plan of another commit': (own) => edit(own, MUTATION_PLAN, field('head', '0'.repeat(40))),
  'the plan of another first parent': (own) => edit(own, MUTATION_PLAN, field('firstParent', '0'.repeat(40))),
  'the plan of another source': (own) =>
    edit(own, MUTATION_PLAN, (fields) => {
      const lot = lotsOf(fields).find(({ file }) => file === 'modules/m1/src/m.mjs');
      (lot as { sourceSha256: string }).sourceSha256 = '0'.repeat(64);
    }),
  'a plan without its jobs': (own) => edit(own, MUTATION_PLAN, field('jobs', undefined)),
  'no plan': ({ repo }) => repo.remove(MUTATION_PLAN),
  'the first run of another plan': (own) => edit(own, FIRST, field('plan', 'other')),
  'a first run with a cost missing': (own) => edit(own, FIRST, ({ costs }) => (costs as number[]).pop()),
  'a first run without a mutant': (own) =>
    edit(own, FIRST, ({ coverage }) => delete (coverage as Fields)['modules/m1/src/m.mjs#1']),
  'no first run': ({ repo }) => repo.remove(FIRST),
  'a first run that is no JSON': ({ repo }) => repo.write(FIRST, '{'),
  'the units of another plan': (own) => edit(own, LEFT, field('plan', 'other')),
  'units with a mutant of no plan': (own) =>
    edit(own, LEFT, (fields) => (unitsOf(fields)[0]![0]!.mutant = 'modules/m1/src/m.mjs#99')),
  'units with a scenario of no plan': (own) =>
    edit(own, LEFT, (fields) => unitsOf(fields)[0]![0]!.scenarios.push(100_000)),
  'a configuration that is no JSON': ({ repo }) => repo.write(CONFIG_PATH, '{'),
  'a configuration without a canary': (own) => edit(own, CONFIG_PATH, field('canary', undefined)),
  'a configuration that judges no mutant': (own) => edit(own, CONFIG_PATH, field('mutants', undefined)),
  'a Linux job without mutation': (own) =>
    edit(own, CONFIG_PATH, ({ jobs }) => ((jobs as Record<string, Fields>)['linux']!['mutation'] = false)),
  'a configuration without a Linux job': (own) =>
    edit(own, CONFIG_PATH, ({ jobs }) => delete (jobs as Fields)['linux']),
  'no registry of debt': ({ repo }) => repo.remove(DEBT_PATH),
  'a registry of debt no commit before could read': ({ repo }) => {
    const readable = repo.read(DEBT_PATH);
    repo.write(DEBT_PATH, '{');
    repo.commit('first parent');
    repo.write(DEBT_PATH, readable);
    repo.commit('head');
  },
  'no unit at all': (own) => edit(own, LEFT, field('units', [])),
};

When('{} is given to {string}', LONG, async function (given: string, command: string) {
  const own = campaign(this);
  (GIVEN[given] as (one: Campaign) => void)(own);
  this.state['answer'] = await own.hosted(...command.split(' '));
});

/** The files each command leaves for the others. */
const LEAVES: Record<string, readonly string[]> = {
  plan: [MUTATION_PLAN, 'reports/gate-jobs.json'],
  evidence: [FIRST],
  'first 1': ['reports/first-run/part.json'],
  'lane 1': [found(lane(1)), lane(1) + '/timings.json', lane(1) + '/timings.ndjson'],
  units: [LEFT, 'reports/gate-jobs.json'],
  'unit 1': [found(unit(1)), unit(1) + '/timings.json', unit(1) + '/timings.ndjson'],
};

Then('{string} leaves none of its files', function (command: string) {
  const { repo } = campaign(this);
  assert.deepEqual(
    (LEAVES[command] as readonly string[]).filter((path) => repo.exists(path)),
    [],
  );
});

Given('the jobs of a run left their files', function () {
  for (const path of Object.values(LEAVES).flat()) repository(this).write(path, `left at ${path}`);
});

/** Every file the jobs hand to one another, with its text. */
function handed({ repo }: Campaign): Map<string, string> {
  const names = readdirSync(repo.path('reports'), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
  return new Map(names.map((name) => [name, readFileSync(name, 'latin1')]));
}

When('{string} is asked of the hosted gate', LONG, async function (command: string) {
  const own = campaign(this);
  this.state['before'] = handed(own);
  this.state['answer'] = await own.hosted(...(command === '' ? [] : command.split(' ')));
});

Then('the files of every job are as they were', function () {
  const before = this.state['before'] as Map<string, string>;
  assert.ok(before.size > 0);
  assert.deepEqual(handed(campaign(this)), before);
});

/** What a machine that is not as the others answers for any run: a hook that fails comes before any scenario. */
const MACHINES: Record<string, (tests: readonly string[]) => RunResult> = {
  'every scenario fails': () => ({
    run: { pickles: [], runHooks: [{ name: 'BeforeAll', status: 'FAILED' }] },
    timedOut: false,
    badExit: true,
  }),
  'no scenario ever fails': (tests) => ({
    run: { pickles: tests.map(passed), runHooks: [] },
    timedOut: false,
  }),
};

When('{string} runs on a machine where {}', LONG, async function (command: string, fault: string) {
  const own = campaign(this);
  const answer = MACHINES[fault] as (tests: readonly string[]) => RunResult;
  own.runner.run = async (tests): Promise<Timed> => {
    const result = answer(tests);
    return { result, ms: 1, failed: [], began: false, brokeIn: undefined, played: tests };
  };
  own.runner.discover = own.runner.run;
  this.state['answer'] = await own.hosted(...command.split(' '));
});

Then('a job given no runner runs cucumber-js in the checkout it judges', function () {
  const repo = repository(this);
  const { runner } = settled({
    root: repo.dir,
    out: { write: () => undefined },
    workspace: repo.workspace(),
  });
  assert.ok(runner(repo.dir, 'default', repo.path('work')) instanceof CucumberRunner);
});

Then('{string} leaves the time of its runs and no answer', function (command: string) {
  const own = campaign(this);
  const [kind, number] = command.split(' ') as ['lane' | 'unit', string];
  const directory = filesOf[kind](Number(number));
  assert.equal(own.repo.exists(found(directory)), false);
  const { runs } = JSON.parse(own.repo.read(directory + '/timings.json')) as { runs: unknown[] };
  assert.ok(runs.length > 0);
});
