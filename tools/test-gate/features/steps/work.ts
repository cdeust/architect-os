import type { DataTable } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import {
  componentOf,
  divisionText,
  jobsFor,
  look,
  numbered,
  partOf,
  recorded,
  units,
  type Durations,
  type Look,
  type Remainder,
  type WorkPolicy,
} from '../../src/domain/work.js';
import { named, planOf, type GatePlan } from '../../src/infrastructure/gate-plan.js';
import type { Lot } from '../../src/infrastructure/mutation-lot-proof.js';
import { Given, Then, When, type GateWorld } from './repository.js';

// Steps of features/work.feature: how the work of the hosted gate is divided, on numbers of the scenario's choosing.

/** Numbers no scenario of this feature depends on until it states them. */
export const workPolicy = (stated: Partial<WorkPolicy>): WorkPolicy => ({
  jobMs: 1,
  jobStartMs: 1,
  scenarioMs: 1,
  mutantMs: 1,
  runStartMs: 1,
  runnerRatio: 1,
  runners: 1,
  maxJobs: 1,
  ...stated,
});

interface Division {
  policy: WorkPolicy;
  durations: Durations;
  look?: Look;
  left?: Remainder<string>[];
  units?: Remainder<string>[][];
}

function division(world: GateWorld): Division {
  const found = (world.state['division'] ??= { policy: workPolicy({}), durations: new Map() });
  return found as Division;
}

const listed = (list: string) => (list === '' ? [] : list.split(', '));

Given(
  'jobs of {int} s, {int} at once, {int} at most in a matrix',
  function (seconds: number, runners: number, maxJobs: number) {
    const scene = division(this);
    scene.policy = { ...scene.policy, jobMs: seconds * 1000, runners, maxJobs };
  },
);

Then('{int} s of work open {int} jobs', function (seconds: number, jobs: number) {
  assert.equal(jobsFor(seconds * 1000, division(this).policy), jobs);
});

Then('the division of {int} s reads {string}', function (seconds: number, said: string) {
  assert.equal(divisionText('suite', seconds * 1000, division(this).policy), said);
});

Then(
  '{int} items dealt among {int} parts are each in one, in their order, and neighbours are apart',
  function (count: number, parts: number) {
    const items = numbered(count);
    assert.equal(items.length, count);
    assert.equal(items[0], 1);
    const dealt = numbered(parts).map((part) => partOf(items, part, parts));
    assert.deepEqual(
      dealt.flat().sort((a, b) => a - b),
      items,
    );
    const sizes = dealt.map((part) => part.length);
    assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, sizes.join());
    for (const part of dealt)
      part.forEach((item, index) => assert.ok(index === 0 || item === (part[index - 1] as number) + parts));
  },
);

Then('the component of {string} is {string}', function (file: string, component: string) {
  assert.equal(componentOf(file) ?? 'none', component);
});

Given('a first look of {int} s at most', function (seconds: number) {
  const scene = division(this);
  scene.policy = { ...scene.policy, jobStartMs: seconds * 1000 };
});

Given('a suite whose scenarios last:', function (table: DataTable) {
  division(this).durations = new Map(
    table.hashes().map(({ scenario, s }) => [scenario as string, Number(s) * 1000]),
  );
});

When('a mutant of {string} is run by {string}', function (file: string, scenarios: string) {
  const scene = division(this);
  const ran = new Set(listed(scenarios));
  scene.look = look(file, { atLoad: false, scenarios: ran }, ran, scene.durations, scene.policy);
});

When(
  'a mutant of {string} that runs at load is in a file run by {string}',
  function (file: string, scenarios: string) {
    const scene = division(this);
    const coverage = { atLoad: true, scenarios: new Set<string>() };
    scene.look = look(file, coverage, new Set(listed(scenarios)), scene.durations, scene.policy);
  },
);

Then('its first look plays {string}', function (scenarios: string) {
  assert.deepEqual(division(this).look?.first, listed(scenarios));
});

Then('nothing is left', function () {
  assert.deepEqual(division(this).look?.rest, []);
});

Then('{string} are left', function (scenarios: string) {
  assert.deepEqual(division(this).look?.rest, listed(scenarios));
});

/** Cuts mutants m1, m2… with `counts` scenarios each, taken from one suite of scenarios of `ms` each. */
function cut(world: GateWorld, counts: readonly number[], ms: number, runStartMs: number): void {
  const scene = division(world);
  const suite = numbered(Math.max(0, ...counts)).map((line) => `s.feature:${line}`);
  scene.durations = new Map(suite.map((scenario) => [scenario, ms]));
  scene.policy = { ...scene.policy, runStartMs };
  scene.left = counts.map((count, index) => ({
    mutant: `m${index + 1}`,
    scenarios: suite.slice(0, count),
  }));
  scene.units = units(scene.left, scene.durations, scene.policy);
}

When(
  '{int} mutants each have {int} scenarios of {int} ms left, and a run costs {int} ms before its first scenario',
  function (mutants: number, each: number, ms: number, start: number) {
    cut(
      this,
      numbered(mutants).map(() => each),
      ms,
      start,
    );
  },
);

When(
  'mutants have {string} scenarios of {int} ms left, and a run costs {int} ms before its first scenario',
  function (counts: string, ms: number, start: number) {
    cut(this, listed(counts).map(Number), ms, start);
  },
);

When(
  '{int} mutants have nothing left before one with {int} scenarios of {int} ms, and a run costs {int} ms before its first scenario',
  function (none: number, count: number, ms: number, start: number) {
    cut(this, [...numbered(none).map(() => 0), count], ms, start);
  },
);

Given('a scenario takes {int} ms and a mutant {int} ms', function (scenarioMs: number, mutantMs: number) {
  const scene = division(this);
  scene.policy = { ...scene.policy, scenarioMs, mutantMs };
});

When(
  'a change of {int} mutant\\(s), {int} of them set aside, is planned with the canary {string}, a functional suite of {int} scenarios and the scenarios {string}',
  function (mutants: number, aside: number, canary: string, suite: number, scenarios: string) {
    const lot = (file: string, reasons: readonly (string | null)[]): Lot => ({
      file,
      sourceSha256: '',
      whole: false,
      nativeMutants: reasons.length,
      lines: [],
      mutants: reasons.map((ignored) => ({ ignored }) as Lot['mutants'][number]),
    });
    const reasons = numbered(mutants).map((n) => (n > aside ? null : 'équivalent'));
    const lots = [lot(canary, [null, null, null, null, null, null]), lot('src/m.ts', reasons)];
    const judged = {
      head: 'head',
      firstParent: null,
      destination: { reference: 'main', commit: null, commits: 1 },
    };
    this.state['plan'] = planOf(judged, { canary, lots }, suite, listed(scenarios), division(this).policy);
  },
);

Then('its first run plays {string}', function (scenarios: string) {
  assert.deepEqual((this.state['plan'] as GatePlan).scenarios, listed(scenarios));
});

Then(
  'the plan opens {int} job\\(s) for the suite, {int} for the first run and {int} for the looks',
  function (suite: number, first: number, lanes: number) {
    assert.deepEqual((this.state['plan'] as GatePlan).jobs, { suite, first, lanes });
  },
);

Then('a plan with a lot that names no file and no mutants is refused: {string}', function (refusal: string) {
  const plan = {
    canary: 'c',
    lots: [{}],
    suite: 1,
    scenarios: ['s'],
    jobs: { suite: 1, first: 1, lanes: 1 },
  };
  assert.throws(
    () => named(JSON.stringify(plan)),
    (error: Error) => error.message.replaceAll('\n', ' ') === refusal,
  );
});

Then('they are cut into {int} units', function (count: number) {
  assert.equal(division(this).units?.length, count);
});

Then('every scenario of every mutant is in one unit and one only, in its order', function () {
  const { left, units: cutUnits } = division(this);
  const pieces = (cutUnits as Remainder<string>[][]).flat();
  for (const { mutant, scenarios } of left as Remainder<string>[]) {
    const played = pieces.filter((piece) => piece.mutant === mutant).flatMap((piece) => piece.scenarios);
    assert.deepEqual(played, scenarios);
  }
  assert.ok(pieces.every(({ scenarios }) => scenarios.length > 0));
});

Then(
  'no unit is empty but the only one of nothing left, and none passes its share by more than one scenario and the runs of one mutant',
  function () {
    const { left, units: cutUnits, durations, policy } = division(this);
    const own = cutUnits as Remainder<string>[][];
    const starts = 3 * policy.runStartMs;
    const cost = (pieces: readonly Remainder<string>[]) =>
      pieces.reduce((sum, { scenarios }) => sum + starts + recorded(scenarios, durations), 0);
    const work = cost((left as Remainder<string>[]).filter(({ scenarios }) => scenarios.length > 0));
    const share = work / jobsFor(work, policy);
    const longest = Math.max(0, ...durations.values());
    assert.ok(own.length <= jobsFor(work, policy), String(own.length));
    for (const pieces of own) {
      assert.ok(pieces.length > 0 || (own.length === 1 && work === 0));
      assert.ok(cost(pieces) <= share + longest + starts, `${cost(pieces)} for a share of ${share}`);
    }
  },
);
