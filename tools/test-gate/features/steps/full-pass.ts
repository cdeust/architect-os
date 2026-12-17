import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DataTable } from '@cucumber/cucumber';
import {
  admitFullPass,
  laneCount,
  laneEstimate,
  laneJobs,
  mutantWeights,
  upperMs,
  wallClockMs,
  type Estimate,
  type ShardLoad,
  type Throughput,
} from '../../src/domain/full-pass.js';
import { parseThroughput } from '../../src/infrastructure/hosted-lots.js';
import { parseReplayLimit } from '../../src/infrastructure/replay-limit.js';
import { Given, Then, When, type GateWorld } from './repository.js';

// The estimate and the admission of the full pass (domain/full-pass.ts), on the committed throughput, backtested on
// measured lanes, and on throughputs written in the scenario. A load reads "covered/static/Ignored".

const COMMITTED = fileURLToPath(new URL('../../full-pass-throughput.json', import.meta.url));
const REPLAY_LIMIT = fileURLToPath(new URL('../../replay-limit.json', import.meta.url));
const GATE = fileURLToPath(new URL('../../gate.json', import.meta.url));

const throughput = (world: GateWorld) => world.state['throughput'] as Throughput;
const scenarios = (world: GateWorld) => world.state['scenarios'] as number;
const verdict = (world: GateWorld) => world.state['full pass'] as ReturnType<typeof admitFullPass>;

function loadOf(text: string): ShardLoad {
  const [covered, statics, ignored] = text.trim().split('/').map(Number);
  return { covered: covered as number, statics: statics as number, ignored: ignored as number };
}

/** `count` lanes holding `total`, each class as evenly as it divides: the first lanes take one more. */
function even(total: ShardLoad, count: number): ShardLoad[] {
  const part = (all: number, lane: number) => Math.floor(all / count) + (lane < all % count ? 1 : 0);
  return Array.from({ length: count }, (_, lane) => ({
    covered: part(total.covered, lane),
    statics: part(total.statics, lane),
    ignored: part(total.ignored, lane),
  }));
}

const within = (ratio: number, low: number, high: number, what: string) =>
  assert.ok(low <= ratio && ratio <= high, `${what} : ${ratio.toFixed(3)} hors de [${low}, ${high}]`);

/** A term written "mean~deviation" is a spread, "count/observed" a share, and a number itself. */
function termOf(value: string): unknown {
  const [meanMs, sdMs] = value.split('~').map(Number);
  if (sdMs !== undefined) return { meanMs, sdMs };
  const [count, observed] = value.split('/').map(Number);
  return observed === undefined ? count : { count, observed };
}

Given('the committed throughput of the full pass', function () {
  const parsed = parseThroughput(readFileSync(COMMITTED, 'utf8'));
  assert.ok(!('failure' in parsed), JSON.stringify(parsed));
  this.state['throughput'] = parsed;
});

Given('the committed throughput runs {int} workers per runner', function (workersPerRunner: number) {
  this.state['throughput'] = { ...throughput(this), workersPerRunner };
});

Given(
  'the committed throughput runs {int} workers per runner and {int} replay processes on {int} free jobs, its judge measured',
  function (workersPerRunner: number, replayProcesses: number, free: number) {
    const committed = throughput(this);
    this.state['throughput'] = {
      ...committed,
      workersPerRunner,
      replayProcesses,
      concurrentJobs: free + committed.reservedForGates,
      lowerBounds: [],
    };
  },
);

Given('the committed throughput counts no static mutant the planner did not read', function () {
  this.state['throughput'] = { ...throughput(this), staticShare: { count: 0, observed: 1 } };
});

/**
 * The levers of journal 272, each a measurement the throughput would then hold: a run of the whole suite three times
 * faster, sixteen workers per runner, sixteen replay processes, sixty simultaneous jobs, the judge measured.
 */
function levers(committed: Throughput): Throughput {
  return {
    ...committed,
    suiteRun: { meanMs: 297_687, sdMs: 68_093 },
    workersPerRunner: 16,
    replayProcesses: 16,
    concurrentJobs: 60,
    lowerBounds: [],
  };
}

Given('every lever of the full pass is measured', function () {
  this.state['throughput'] = levers(throughput(this));
});

Given('every lever of the full pass is measured but {word}', function (absent: keyof Throughput) {
  const committed = throughput(this);
  this.state['throughput'] = { ...levers(committed), [absent]: committed[absent] };
});

Given('a suite of {int} scenarios', function (count: number) {
  this.state['scenarios'] = count;
});

Given(
  'a full-pass throughput with {int} workers per runner, {int} replay processes and {int} free jobs, whose terms are:',
  function (workersPerRunner: number, replayProcesses: number, free: number, table: DataTable) {
    this.state['throughput'] = {
      ...Object.fromEntries(table.raw().map(([name, value]) => [name, termOf(value as string)])),
      concurrentJobs: free + 1,
      reservedForGates: 1,
      workersPerRunner,
      replayProcesses,
      lowerBounds: [],
    } as Throughput;
  },
);

Given('the lower bounds of the throughput are {string}', function (names: string) {
  const lowerBounds = names === '' ? [] : names.split(', ');
  this.state['throughput'] = { ...throughput(this), lowerBounds };
});

When(
  'the full pass is estimated for {word} mutants shared by {int} lanes',
  function (load: string, lanes: number) {
    this.state['full pass'] = admitFullPass(throughput(this), scenarios(this), even(loadOf(load), lanes));
  },
);

Then('the full pass is refused with {string}', function (reason: string) {
  const refused = verdict(this);
  assert.ok('failure' in refused, JSON.stringify(refused));
  assert.equal(refused.failure, reason);
  // The refusal carries the lower bounds it names, none when the estimate reached the hour.
  const named = reason.split(' sur des bornes basses : ')[1];
  assert.deepEqual(refused.lowerBounds, named === undefined ? [] : named.split(', '));
});

Then('the full pass is admitted, estimated at {int} ms', function (estimateMs: number) {
  assert.deepEqual(verdict(this), { estimateMs });
});

Then(
  'a lane of {word} mutants takes {float} ms of mutation on average, estimated at {int}, and {float} ms of replay, estimated at {int}',
  function (load: string, mutation: number, mutationUpper: number, replay: number, replayUpper: number) {
    const jobs = laneJobs(throughput(this), scenarios(this), loadOf(load));
    assert.equal(jobs.mutation.meanMs, mutation);
    assert.equal(upperMs(jobs.mutation), mutationUpper);
    assert.equal(jobs.replay.meanMs, replay);
    assert.equal(upperMs(jobs.replay), replayUpper);
  },
);

Then(
  'the lane, its two waits counted, takes {float} ms on average and is estimated at {int} ms',
  function (mean: number, upper: number) {
    const lane = laneEstimate(throughput(this), scenarios(this), this.state['lane'] as ShardLoad);
    assert.equal(lane.meanMs, mean);
    assert.equal(upperMs(lane), upper);
  },
);

Given('a lane of {word} mutants', function (load: string) {
  this.state['lane'] = loadOf(load);
});

Then('a pass of lanes of {string} mutants is estimated at {int} ms', function (loads: string, wall: number) {
  assert.equal(wallClockMs(throughput(this), scenarios(this), loads.split(',').map(loadOf)), wall);
});

Then(
  'a mutant weighs {float} ms covered, {float} ms static and {float} ms Ignored',
  function (covered: number, statics: number, ignored: number) {
    assert.deepEqual(mutantWeights(throughput(this), scenarios(this)), { covered, statics, ignored });
  },
);

Then(
  'a duration of mean {int} ms and variance {int} ms² is estimated at {int} ms',
  function (meanMs: number, varianceMs2: number, upper: number) {
    assert.equal(upperMs({ meanMs, varianceMs2 }), upper);
  },
);

/** A job measured in seconds under its estimate, and its estimate at most `high` times it. */
function bounded(job: Estimate, seconds: number, high: number, what: string) {
  within(upperMs(job) / (seconds * 1000), 1, high, what);
}

Then(
  'a lane of {word} mutants measured at {int} s of mutation and {int} s of replay took no longer than its estimate, which is at most {float} times its mutation and {float} times its replay',
  function (load: string, mutation: number, replay: number, mutationHigh: number, replayHigh: number) {
    const jobs = laneJobs(throughput(this), scenarios(this), loadOf(load));
    bounded(jobs.mutation, mutation, mutationHigh, 'mutation');
    bounded(jobs.replay, replay, replayHigh, 'rejeu');
  },
);

Then(
  'a lane that had tested {int} covered mutants {int} s after its job began took no longer than the estimate of their mutation, which is at most {float} times it',
  function (covered: number, seconds: number, high: number) {
    const { mutation } = laneJobs(throughput(this), scenarios(this), { covered, statics: 0, ignored: 0 });
    bounded(mutation, seconds, high, 'mutation');
  },
);

type Measured = { load: ShardLoad; mutation: number; replay: number };

Then(
  'over these measured lanes the mean of each job lies between {float} and {float} times what the mutation took, and between {float} and {float} times what the replay took:',
  function (low: number, high: number, replayLow: number, replayHigh: number, table: DataTable) {
    const lanes: Measured[] = (table.raw()[0] as string[])[0]!.split(', ').map((lane) => {
      const [load, mutation, replay] = lane.split(' ') as [string, string, string];
      return { load: loadOf(load), mutation: Number(mutation) * 1000, replay: Number(replay) * 1000 };
    });
    const sums = { model: { mutation: 0, replay: 0 }, measured: { mutation: 0, replay: 0 } };
    for (const lane of lanes) {
      const jobs = laneJobs(throughput(this), scenarios(this), lane.load);
      sums.model.mutation += jobs.mutation.meanMs;
      sums.model.replay += jobs.replay.meanMs;
      sums.measured.mutation += lane.mutation;
      sums.measured.replay += lane.replay;
    }
    within(sums.model.mutation / sums.measured.mutation, low, high, 'mutation');
    within(sums.model.replay / sums.measured.replay, replayLow, replayHigh, 'rejeu');
    this.state['measured lanes'] = lanes;
  },
);

Then(
  'their slowest lane, both jobs together, took no longer than the slowest estimate, which is at most {float} times it',
  function (high: number) {
    let model = 0;
    let measured = 0;
    for (const lane of this.state['measured lanes'] as Measured[]) {
      const { mutation, replay } = laneJobs(throughput(this), scenarios(this), lane.load);
      // The two jobs of a lane run on two runners: their means add and their variances add (`laneEstimate`).
      const both = {
        meanMs: mutation.meanMs + replay.meanMs,
        varianceMs2: mutation.varianceMs2 + replay.varianceMs2,
      };
      model = Math.max(model, upperMs(both));
      measured = Math.max(measured, lane.mutation + lane.replay);
    }
    within(model / measured, 1, high, 'lot le plus lent');
  },
);

Then(
  'the longest run of the whole suite the committed replay limit holds lies between the mean of a run and its estimate',
  function () {
    // One quantity in two files: tools/test-gate/replay-limit.json keeps the longest run measured, which bounds a run;
    // the throughput keeps the mean of a run and its deviation, which estimate a lane.
    const gate = JSON.parse(readFileSync(GATE, 'utf8')) as { replay: { limitMs: number } };
    const limit = parseReplayLimit(readFileSync(REPLAY_LIMIT, 'utf8'), gate.replay.limitMs);
    assert.ok(!('failure' in limit), JSON.stringify(limit));
    const { suiteRun, suiteScenarios } = throughput(this);
    const at = (ms: number) => (ms * limit.scenarios) / suiteScenarios;
    assert.ok(at(suiteRun.meanMs) < limit.maxRunMs, 'le plus long run mesuré est sous la moyenne');
    assert.ok(
      limit.maxRunMs < at(upperMs({ meanMs: suiteRun.meanMs, varianceMs2: suiteRun.sdMs ** 2 })),
      'le plus long run mesuré dépasse l’estimation d’un run',
    );
  },
);

When(
  'the lanes of {word} mutants in {int} groups are counted, each count filled as evenly as it divides',
  function (load: string, groups: number) {
    const total = loadOf(load);
    const filled: number[] = [];
    const lanes = laneCount(throughput(this), scenarios(this), total, groups, (count) => {
      filled.push(count);
      return even(total, count);
    });
    this.state['lane count'] = { lanes, filled, loads: even(total, lanes), total };
  },
);

const counted = (world: GateWorld) =>
  world.state['lane count'] as { lanes: number; filled: number[]; loads: ShardLoad[]; total: ShardLoad };

Then(
  /^the pass opens (\d+) lanes, filling "([^"]*)", estimated at (\d+) ms and (admitted|refused)$/,
  function (lanes: string, filled: string, estimate: string, admitted: string) {
    assert.equal(counted(this).lanes, Number(lanes));
    assert.equal(counted(this).filled.join(', '), filled);
    assert.equal(wallClockMs(throughput(this), scenarios(this), counted(this).loads), Number(estimate));
    assert.equal(
      'failure' in admitFullPass(throughput(this), scenarios(this), counted(this).loads),
      admitted === 'refused',
    );
  },
);

Then(
  /^the pass opens (\d+) lanes, estimated at (\d+) ms and admitted$/,
  function (lanes: string, estimate: string) {
    assert.equal(counted(this).lanes, Number(lanes));
    assert.deepEqual(admitFullPass(throughput(this), scenarios(this), counted(this).loads), {
      estimateMs: Number(estimate),
    });
  },
);

Then(
  'its slowest lane takes {int} ms on average, {int} ms under its estimate',
  function (mean: number, reserve: number) {
    const lanes = counted(this).loads.map((load) => laneEstimate(throughput(this), scenarios(this), load));
    const slowest = lanes.reduce((worst, lane) => (upperMs(lane) > upperMs(worst) ? lane : worst));
    assert.equal(Math.round(slowest.meanMs), mean);
    assert.equal(upperMs(slowest) - Math.round(slowest.meanMs), reserve);
  },
);

Then('the pass opens {int} lanes and is refused with {string}', function (lanes: number, reason: string) {
  assert.equal(counted(this).lanes, lanes);
  const refused = admitFullPass(throughput(this), scenarios(this), counted(this).loads);
  assert.ok('failure' in refused, JSON.stringify(refused));
  assert.equal(refused.failure, reason);
});

Then('on {int} lanes it would be refused with {string}', function (lanes: number, reason: string) {
  const refused = admitFullPass(throughput(this), scenarios(this), even(counted(this).total, lanes));
  assert.ok('failure' in refused, JSON.stringify(refused));
  assert.equal(refused.failure, reason);
});
