// The replay-limit.json of the fixture repositories (tools/test-gate/replay-limit.json is the committed one).

/** The words of provenance a fixture file carries: only their presence is read. */
const PROVENANCE = {
  runs: ['https://github.com/fixture/repository/actions/runs/1'],
  code: 'fixture',
  wholeSuiteRun: 'fixture',
  rule: 'fixture',
  worstCase: 'fixture',
  refresh: 'fixture',
};

/**
 * A file of replay-limit.json for the fixtures: the numbers given, the ratio 0.8, and the hard bound of the committed
 * file. With its defaults (100 ms measured on 1000 scenarios) a run of a fixture suite is bounded at one minute, the
 * least bound, or at `limitMs` when that is less.
 */
export function replayLimitFixture(limitMs: number, maxRunMs = 100, scenarios = 1000): string {
  return JSON.stringify({
    description: 'fixture',
    unit: 'milliseconds',
    limitMs,
    alarmRatio: 0.8,
    measured: { maxRunMs, scenarios },
    hardBound: { lotTimeoutMinutes: 360, reserveMinutes: 30, worstCaseRuns: 10, worstCaseExtraMs: 20_000 },
    provenance: PROVENANCE,
  });
}
