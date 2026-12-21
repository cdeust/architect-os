import assert from 'node:assert/strict';
import { debtEntries } from '../../src/domain/debt.js';
import { combineNative } from '../../src/infrastructure/mutation-shards.js';
import { parseMutationReport } from '../../src/infrastructure/mutation-report.js';
import { Given, Then, repository } from './repository.js';

Given('the gate repository declares a mutation profile of one scenario', function () {
  // The combiner reads the scenarios of the checkout's mutation profile (infrastructure/mutation-catalog.ts): a fixture
  // holds one.
  const repo = repository(this);
  repo.write('cucumber.mjs', "export default {};\nexport const mutation = { paths: ['specs/*.feature'] };\n");
  repo.write('specs/one.feature', 'Feature: one\n  Scenario: one\n    Given one\n');
});

// The recombination of the lanes of a campaign (infrastructure/mutation-shards.ts, `combineNative`): every verdict of
// every lane, its status, its static mark and its scenarios, as one lane holding them all would report it.
const KEPT = 'src/kept.mjs';
const KEPT_SOURCE = "export function keep(value) {\n  return value > 1 ? 'many' : 'one';\n}\n";

/** One verdict of the native report, at its own column of the second line of the kept file. */
function verdict(id: string, kind: string, column: number) {
  const [status, mark] = kind.startsWith('static ') ? [kind.slice(7), true] : [kind, false];
  return {
    id,
    mutatorName: 'StringLiteral',
    replacement: '""',
    status,
    static: mark,
    coveredBy: status === 'NoCoverage' ? [] : ['0'],
    killedBy: status === 'Killed' ? ['0'] : [],
    location: { start: { line: 2, column }, end: { line: 2, column: column + 1 } },
  };
}

/** The native report of a lane holding `mutants`, on the one scenario of the fixture's mutation profile. */
function laneReport(mutants: ReturnType<typeof verdict>[]) {
  const raw = {
    schemaVersion: '1.0',
    thresholds: { high: 80, low: 60, break: null },
    config: { mutate: [KEPT] },
    files: { [KEPT]: { source: KEPT_SOURCE, language: 'javascript', mutants } },
    testFiles: {
      'specs/one.feature': { tests: [{ id: '0', name: 'one', location: { start: { line: 2, column: 3 } } }] },
    },
  };
  const report = parseMutationReport(JSON.stringify(raw));
  assert.ok(!('failure' in report), JSON.stringify(report));
  return { raw, report };
}

/** Each verdict of a combined report by the id it had in its lane: what the judge and the registry read of it. */
function verdicts(combined: {
  readonly files: Readonly<Record<string, { readonly mutants: readonly { readonly id: string }[] }>>;
}) {
  return Object.fromEntries(
    combined.files[KEPT]!.mutants.map(({ id, ...rest }) => [id.slice(id.indexOf('/') + 1), rest]),
  );
}

/** The survivors of a combined report, as rule 6 identifies them against tools/test-gate/mutation-debt.json. */
function registryOf(combined: unknown) {
  const report = parseMutationReport(JSON.stringify(combined));
  assert.ok(!('failure' in report), JSON.stringify(report));
  return JSON.stringify(debtEntries(report));
}

type Combined = Awaited<ReturnType<typeof combineNative>>;
type Change = (mutant: Record<string, unknown>) => Record<string, unknown>;

/** The report `combined` whose every mutant of the kept file went through `change`. */
function flattened(combined: Combined, change: Change) {
  const kept = combined.files[KEPT]!;
  const files = { [KEPT]: { ...kept, mutants: kept.mutants.map((m) => change({ ...m })) } };
  return { ...combined, files };
}

Then(
  'the lanes {string} recombine to the report of one lane holding them all, and a combiner that flattens their statuses is refused',
  async function (lanes: string) {
    const repo = repository(this);
    let next = 0;
    const split = lanes
      .split(' | ')
      .map((lane) => lane.split(', ').map((kind) => verdict(String(next), kind, 10 + next++)));
    // The combiner reads of a lot its file and its scope only; the proof of its mutants is the judge's, not this one's.
    const lots = [{ file: KEPT, sourceSha256: '', whole: true, nativeMutants: 0, lines: [], mutants: [] }];
    const combined = await combineNative(repo.dir, split.map(laneReport), lots);
    const single = await combineNative(repo.dir, [laneReport(split.flat())], lots);
    const kinds = new Set(split.flat().map(({ status, static: mark }) => (mark ? 'static ' : '') + status));
    assert.deepEqual([...kinds].sort(), [
      'Ignored',
      'Killed',
      'NoCoverage',
      'Survived',
      'static Killed',
      'static Survived',
    ]);
    // The identity the judge rests on: the same verdicts, the same survivors, whatever lanes held them.
    const identical = (candidate: typeof combined) => {
      assert.deepEqual(verdicts(candidate), verdicts(single));
      assert.equal(registryOf(candidate), registryOf(single));
    };
    identical(combined);
    assert.ok(JSON.parse(registryOf(combined)).length > 0);
    // A combiner that flattens the statuses of the lanes into one, or drops their static marks or their scenarios,
    // makes another report: the identity refuses each.
    const flatten = (change: Change) => flattened(combined, change);
    for (const change of [
      (m: Record<string, unknown>) => ({ ...m, status: 'Survived' }),
      (m: Record<string, unknown>) => ({ ...m, status: 'Killed' }),
      (m: Record<string, unknown>) => ({ ...m, static: false }),
      (m: Record<string, unknown>) => ({ ...m, killedBy: [] }),
      (m: Record<string, unknown>) => ({
        ...m,
        status: m['status'] === 'NoCoverage' ? 'Survived' : m['status'],
      }),
    ])
      assert.throws(() => identical(flatten(change) as unknown as typeof combined), assert.AssertionError);
  },
);
