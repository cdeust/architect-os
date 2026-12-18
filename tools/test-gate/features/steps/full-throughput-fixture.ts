import { HOUR_MS } from '../../src/domain/full-pass.js';

/**
 * A throughput of a fixture on `free` free jobs: every term is a millisecond but a covered mutant's, and no static
 * mutant runs or replays the whole suite, so that a lane of `capacity` covered mutants ends within the hour and one
 * more does not. A lane of `c` covered and `s` static mutants is estimated at `c × (coveredMs + 1) + s × 2 + n + 8` ms
 * for a suite of `n` scenarios (domain/full-pass.ts), and a fixture's suite holds far fewer than a covered mutant's
 * milliseconds.
 */
export function fixtureThroughput(free: number, capacity: number) {
  const terms = [
    'planPickupMs',
    'judgePickupMs',
    'planMs',
    'laneSetupMs',
    'suiteScenarios',
    'staticMs',
    'replaySetupMs',
    'replayVerdictMs',
    'replayTimeoutMs',
    'replayStaticMs',
    'judgeMs',
  ];
  const spreads = ['lanePickup', 'replayPickup', 'suiteRun'];
  const shares = ['staticWholeSuite', 'staticShare', 'replayTimeout', 'replayStaticWholeSuite'];
  return {
    description: 'fixture',
    unit: 'milliseconds',
    concurrentJobs: free + 1,
    reservedForGates: 1,
    workersPerRunner: 1,
    replayProcesses: 1,
    ...Object.fromEntries(terms.map((term) => [term, 1])),
    ...Object.fromEntries(spreads.map((term) => [term, { meanMs: 1, sdMs: 0 }])),
    ...Object.fromEntries(shares.map((term) => [term, { count: 0, observed: 1 }])),
    coveredMs: Math.ceil(HOUR_MS / (capacity + 1)),
    lowerBounds: [],
    provenance: {
      runs: ['https://github.com/fixture/repository/actions/runs/1'],
      ...Object.fromEntries(
        [
          ...terms,
          ...spreads,
          ...shares,
          'concurrentJobs',
          'reservedForGates',
          'workersPerRunner',
          'replayProcesses',
          'coveredMs',
        ].map((term) => [term, 'fixture']),
      ),
    },
  };
}
