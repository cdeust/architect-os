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
  type Throughput,
} from '../../src/domain/full-pass.js';
import { parseThroughput } from '../../src/infrastructure/hosted-lots.js';
import { Given, Then, When, type GateWorld } from './repository.js';

// The estimate and the admission of the full pass (domain/full-pass.ts), on the committed throughput and on throughputs
// written in the scenario. A load reads "covered/static/ignored".

const COMMITTED = fileURLToPath(new URL('../../full-pass-throughput.json', import.meta.url));

const throughput = (world: GateWorld) => world.state['throughput'] as Throughput;
const verdict = (world: GateWorld) => world.state['full pass'] as ReturnType<typeof admitFullPass>;

function loadOf(text: string): ShardLoad {
  const [covered, statics, ignored] = text.trim().split('/').map(Number);
  return { covered: covered as number, statics: statics as number, ignored: ignored as number };
}

/** `count` lanes holding `total` covered mutants, as evenly as it divides: the first lanes take one more. */
function even(total: number, count: number): ShardLoad[] {
  return Array.from({ length: count }, (_, lane) => ({
    covered: Math.floor(total / count) + (lane < total % count ? 1 : 0),
    statics: 0,
    ignored: 0,
  }));
}

Given('the committed throughput of the full pass', function () {
  const parsed = parseThroughput(readFileSync(COMMITTED, 'utf8'));
  assert.ok(!('failure' in parsed), JSON.stringify(parsed));
  this.state['throughput'] = parsed;
});

Given(
  'a full-pass throughput with {int} workers per runner and {int} free jobs, whose terms are:',
  function (workersPerRunner: number, free: number, table: DataTable) {
    const terms = Object.fromEntries(table.raw().map(([name, value]) => [name, Number(value)]));
    this.state['throughput'] = {
      ...terms,
      concurrentJobs: free + 1,
      reservedForGates: 1,
      workersPerRunner,
      lowerBounds: [],
    } as Throughput;
  },
);

Given('the lower bounds of the throughput are {string}', function (names: string) {
  const lowerBounds = names === '' ? [] : names.split(', ');
  this.state['throughput'] = { ...throughput(this), lowerBounds };
});

When('the full pass is estimated for {int} lanes of {word} mutants', function (lanes: number, load: string) {
  this.state['full pass'] = admitFullPass(
    throughput(this),
    Array.from({ length: lanes }, () => loadOf(load)),
  );
});

Then('the full pass is refused with {string}', function (reason: string) {
  assert.deepEqual(verdict(this), { failure: reason });
});

Then('the full pass is admitted, estimated at {int} ms', function (estimateMs: number) {
  assert.deepEqual(verdict(this), { estimateMs });
});

Then(
  'lanes of {string} mutants take {string} ms of mutation, {string} ms of replay and the pass {int} ms',
  function (loads: string, mutation: string, replay: string, wall: number) {
    const lanes = loads.split(',').map(loadOf);
    const jobs = lanes.map((load) => laneJobs(throughput(this), load));
    assert.deepEqual(jobs.map((job) => job.mutation).join(', '), mutation);
    assert.deepEqual(jobs.map((job) => job.replay).join(', '), replay);
    assert.equal(wallClockMs(throughput(this), lanes), wall);
  },
);

When(
  'the lanes of {int} covered mutants in {int} groups are counted, each count filled as evenly as it divides',
  function (total: number, groups: number) {
    const filled: number[] = [];
    const lanes = laneCount(throughput(this), { covered: total, statics: 0, ignored: 0 }, groups, (count) => {
      filled.push(count);
      return even(total, count);
    });
    this.state['lane count'] = { lanes, filled, loads: even(total, lanes) };
  },
);

Then(
  /^the pass opens (\d+) lanes, filling "([^"]*)", estimated at (\d+) ms and (admitted|refused)$/,
  function (lanes: string, filled: string, estimate: string, admitted: string) {
    const counted = this.state['lane count'] as { lanes: number; filled: number[]; loads: ShardLoad[] };
    assert.equal(counted.lanes, Number(lanes));
    assert.equal(counted.filled.join(', '), filled);
    assert.equal(wallClockMs(throughput(this), counted.loads), Number(estimate));
    assert.equal('failure' in admitFullPass(throughput(this), counted.loads), admitted === 'refused');
  },
);
