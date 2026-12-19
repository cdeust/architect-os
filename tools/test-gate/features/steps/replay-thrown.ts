import assert from 'node:assert/strict';
import type { MutantRecord } from '../../src/domain/mutation.js';
import type { ReplayCase } from '../../src/domain/replay.js';
import { discardTimings, openTimingJournal, receiptOf } from '../../src/infrastructure/timing-journal.js';
import { replayAll, recordedRun, type Runner } from '../../src/infrastructure/replay.js';
import { passed } from './replay-limit.js';
import { Then, repository } from './repository.js';

// A replay killed by a throw after two runs (features/replay-limit.feature): its journal holds the runs that ended,
// and the receipt formed from it once the journal closes.

const THROWN = 'src/thrown.mjs';
const THROWN_SOURCE = 'export const original = true;\n';

/** A surviving mutant `id` of the thrown fixture, replayed by its one scenario. */
const thrownCase = (id: string): ReplayCase => ({
  file: THROWN,
  source: THROWN_SOURCE,
  mutated: 'export const original = false;\n',
  tests: ['specs/thrown.feature:4'],
  fallback: [],
  problem: null,
  mutant: { id, status: 'Survived' } as MutantRecord,
  expectation: { survives: true },
});

/** A runner whose third run throws: the two before pass, in 41 and 42 ms. */
function throwingRunner(): Runner {
  let calls = 0;
  return {
    async run() {
      calls++;
      if (calls === 3) throw new Error('the replay stops here');
      return { result: passed, ms: 40 + calls };
    },
  };
}

/** The receipt of a mutant run of the thrown fixture, under the bound of twenty seconds. */
const thrownRun = (id: string, elapsedMs: number) => ({
  file: THROWN,
  id,
  kind: 'mutant',
  scenarios: 1,
  limitMs: 20_000,
  timedOut: false,
  elapsedMs,
});

Then('a replay that throws after two runs leaves the receipt of those runs', async function () {
  const repo = repository(this);
  repo.write(THROWN, THROWN_SOURCE);
  const runner = throwingRunner();
  const receipt = 'reports/mutation/thrown-runs.json';
  const fresh = discardTimings(repo.workspace(), receipt);
  const journal = openTimingJournal(repo.workspace(), fresh, { report: 'thrown' }, ['runs']);
  await assert.rejects(
    replayAll([thrownCase('a'), thrownCase('b'), thrownCase('c')], repo.workspace(), runner, 20_000, {
      onRun: (ended) => journal.record('runs', recordedRun(ended)),
    }),
    /the replay stops here/,
  );
  // Killed there, the replay leaves its journal and no receipt; the journal holds the two runs, as the receipt formed
  // from it once the replay ends.
  const runs = { report: 'thrown', runs: [thrownRun('a', 41), thrownRun('b', 42)] };
  assert.equal(repo.exists(receipt), false);
  assert.deepEqual(receiptOf(repo.read('reports/mutation/thrown-runs.ndjson')), runs);
  journal.close();
  assert.deepEqual(JSON.parse(repo.read(receipt)), runs);
  assert.equal(repo.read(THROWN), THROWN_SOURCE);
});
