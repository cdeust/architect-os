import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DataTable } from '@cucumber/cucumber';
import {
  admitFullPass,
  laneCount,
  laneJobs,
  wallClockMs,
  type ShardLoad,
  type Suite,
  type Throughput,
} from '../../src/domain/full-pass.js';
import { projectedRunMs } from '../../src/domain/replay-limit.js';
import { parseThroughput } from '../../src/infrastructure/hosted-lots.js';
import { parseReplayLimit } from '../../src/infrastructure/replay-limit.js';
import { Given, Then, When, type GateWorld } from './repository.js';

// The estimate and the admission of the full pass (domain/full-pass.ts), on the committed throughput, backtested on
// measured lanes, and on throughputs written in the scenario. A load reads "covered/static/Ignored".

const COMMITTED = fileURLToPath(new URL('../../full-pass-throughput.json', import.meta.url));
const REPLAY_LIMIT = fileURLToPath(new URL('../../replay-limit.json', import.meta.url));
const GATE = fileURLToPath(new URL('../../gate.json', import.meta.url));

const throughput = (world: GateWorld) => world.state['throughput'] as Throughput;
const suite = (world: GateWorld) => world.state['suite'] as Suite;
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

/** The model over the measured duration of each job of a lane measured in seconds. */
function ratios(world: GateWorld, load: string, mutation: number, replay: number) {
  const jobs = laneJobs(throughput(world), suite(world), loadOf(load));
  return { mutation: jobs.mutation / (mutation * 1000), replay: jobs.replay / (replay * 1000) };
}

const within = (ratio: number, low: number, high: number, what: string) =>
  assert.ok(low <= ratio && ratio <= high, `${what} : ${ratio.toFixed(3)} hors de [${low}, ${high}]`);

Given('the committed throughput of the full pass', function () {
  const parsed = parseThroughput(readFileSync(COMMITTED, 'utf8'));
  assert.ok(!('failure' in parsed), JSON.stringify(parsed));
  this.state['throughput'] = parsed;
});

Given('the committed throughput runs {int} workers per runner', function (workersPerRunner: number) {
  this.state['throughput'] = { ...throughput(this), workersPerRunner };
});

Given(
  'the committed throughput runs {int} workers per runner, {int} replay processes and {int} concurrent jobs, its judge measured',
  function (workersPerRunner: number, replayProcesses: number, concurrentJobs: number) {
    this.state['throughput'] = {
      ...throughput(this),
      workersPerRunner,
      replayProcesses,
      concurrentJobs,
      lowerBounds: [],
    };
  },
);

Given(
  'a suite of {int} scenarios, its whole replay projected from the committed replay limit',
  function (scenarios: number) {
    const gate = JSON.parse(readFileSync(GATE, 'utf8')) as { replay: { limitMs: number } };
    const limit = parseReplayLimit(readFileSync(REPLAY_LIMIT, 'utf8'), gate.replay.limitMs);
    assert.ok(!('failure' in limit), JSON.stringify(limit));
    this.state['suite'] = { scenarios, replaySuiteMs: projectedRunMs(limit, scenarios) };
  },
);

Given(
  'a suite of {int} scenarios whose whole replay takes {int} ms',
  function (scenarios: number, replaySuiteMs: number) {
    this.state['suite'] = { scenarios, replaySuiteMs };
  },
);

Given(
  'a full-pass throughput with {int} workers per runner, {int} replay processes and {int} free jobs, whose terms are:',
  function (workersPerRunner: number, replayProcesses: number, free: number, table: DataTable) {
    const terms = Object.fromEntries(
      table.raw().map(([name, value]) => {
        const [count, observed] = (value as string).split('/').map(Number);
        return [name, observed === undefined ? count : { count, observed }];
      }),
    );
    this.state['throughput'] = {
      ...terms,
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
    this.state['full pass'] = admitFullPass(throughput(this), suite(this), even(loadOf(load), lanes));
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
  'lanes of {string} mutants take {string} ms of mutation, {string} ms of replay and the pass {int} ms',
  function (loads: string, mutation: string, replay: string, wall: number) {
    const lanes = loads.split(',').map(loadOf);
    const jobs = lanes.map((load) => laneJobs(throughput(this), suite(this), load));
    assert.deepEqual(jobs.map((job) => job.mutation).join(', '), mutation);
    assert.deepEqual(jobs.map((job) => job.replay).join(', '), replay);
    assert.equal(wallClockMs(throughput(this), suite(this), lanes), wall);
  },
);

Then(
  'a lane of {word} mutants measured at {int} s of mutation and {int} s of replay is estimated within {float} to {float} times its mutation and {float} to {float} times its replay',
  function (
    load: string,
    mutation: number,
    replay: number,
    mutationLow: number,
    mutationHigh: number,
    replayLow: number,
    replayHigh: number,
  ) {
    const ratio = ratios(this, load, mutation, replay);
    within(ratio.mutation, mutationLow, mutationHigh, 'mutation');
    within(ratio.replay, replayLow, replayHigh, 'rejeu');
  },
);

Then(
  'over these measured lanes the estimate of each job lies between {float} and {float} times what it took:',
  function (low: number, high: number, table: DataTable) {
    const sums = { model: { mutation: 0, replay: 0 }, measured: { mutation: 0, replay: 0 } };
    for (const lane of (table.raw()[0] as string[])[0]!.split(', ')) {
      const [load, mutation, replay] = lane.split(' ') as [string, string, string];
      const jobs = laneJobs(throughput(this), suite(this), loadOf(load));
      sums.model.mutation += jobs.mutation;
      sums.model.replay += jobs.replay;
      sums.measured.mutation += Number(mutation) * 1000;
      sums.measured.replay += Number(replay) * 1000;
    }
    within(sums.model.mutation / sums.measured.mutation, low, high, 'mutation');
    within(sums.model.replay / sums.measured.replay, low, high, 'rejeu');
    this.state['measured lanes'] = (table.raw()[0] as string[])[0]!.split(', ');
  },
);

Then(
  'the estimate of their slowest lane lies between {float} and {float} times their slowest measured lane, both jobs together',
  function (low: number, high: number) {
    let model = 0;
    let measured = 0;
    for (const lane of this.state['measured lanes'] as string[]) {
      const [load, mutation, replay] = lane.split(' ') as [string, string, string];
      const jobs = laneJobs(throughput(this), suite(this), loadOf(load));
      model = Math.max(model, jobs.mutation + jobs.replay);
      measured = Math.max(measured, (Number(mutation) + Number(replay)) * 1000);
    }
    within(model / measured, low, high, 'lot le plus lent');
  },
);

When(
  'the lanes of {word} mutants in {int} groups are counted, each count filled as evenly as it divides',
  function (load: string, groups: number) {
    const total = loadOf(load);
    const filled: number[] = [];
    const lanes = laneCount(throughput(this), suite(this), total, groups, (count) => {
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
    assert.equal(wallClockMs(throughput(this), suite(this), counted(this).loads), Number(estimate));
    assert.equal(
      'failure' in admitFullPass(throughput(this), suite(this), counted(this).loads),
      admitted === 'refused',
    );
  },
);

Then(
  /^the pass opens (\d+) lanes, estimated at (\d+) ms and admitted$/,
  function (lanes: string, estimate: string) {
    assert.equal(counted(this).lanes, Number(lanes));
    assert.deepEqual(admitFullPass(throughput(this), suite(this), counted(this).loads), {
      estimateMs: Number(estimate),
    });
  },
);

Then('on {int} lanes it would be refused with {string}', function (lanes: number, reason: string) {
  const refused = admitFullPass(throughput(this), suite(this), even(counted(this).total, lanes));
  assert.ok('failure' in refused, JSON.stringify(refused));
  assert.equal(refused.failure, reason);
});
