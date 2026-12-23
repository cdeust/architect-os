import type { DataTable } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseWorkPolicy } from '../../src/infrastructure/work-policy.js';
import type { WorkPolicy } from '../../src/domain/work.js';
import { Then } from './repository.js';

// Steps of features/work-policy.feature: tools/test-gate/hosted-work.json and broken copies of it.

const committed = () => readFileSync(new URL('../../hosted-work.json', import.meta.url), 'utf8');

function policy(): WorkPolicy {
  const read = parseWorkPolicy(committed());
  assert.ok(!('failure' in read), JSON.stringify(read));
  return read;
}

Then('the committed work policy is:', function (table: DataTable) {
  const [row] = table.hashes();
  const expected = Object.entries(row as Record<string, string>).map(([name, value]) => [
    name,
    Number(value),
  ]);
  assert.deepEqual(policy(), Object.fromEntries(expected));
});

/** `value`, up to the next multiple of `step`. */
const up = (value: number, step: number) => Math.ceil(value / step) * step;

Then('the share of a job is the root of the equation its source gives, to the next ten seconds', function () {
  const { jobMs, jobStartMs, scenarioMs, mutantMs, runners } = policy();
  // The run it is computed on: 16,027 and 14,915 scenarios, 1,667 mutants, and 1,000 s of what the looks leave.
  const work = ((16_027 + 14_915) * scenarioMs + 1_667 * mutantMs) / 1000 + 1_000;
  const start = jobStartMs / 1000;
  // Three stages of (start + share) last as long as `runners` jobs at once take over the work and its starts.
  const [a, b, c] = [3, 3 * start - work / runners, (-work * start) / runners];
  const share = (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
  assert.equal(up(share, 10), jobMs / 1000);
});

Then(
  'the estimate of a mutant is three runs and the mean of its scenarios, to the next hundred milliseconds',
  function () {
    const { mutantMs, runStartMs, scenarioMs } = policy();
    assert.equal(up(3 * runStartMs + 5.86 * scenarioMs, 100), mutantMs);
  },
);

Then('a lane stops taking mutants after the share of a job on the slowest runner', function () {
  const { jobMs, runnerRatio } = policy();
  // The 519 s the limit of gate-lane.yml counts for the looks of a lane (`jobLimits`).
  assert.equal(Math.ceil((jobMs * runnerRatio) / 1000), 519);
});

type Fields = Record<string, unknown> & { provenance: Record<string, unknown> };

const FAULTS: Record<string, (fields: Fields) => void> = {
  'no description': (fields) => (fields['description'] = ''),
  'a share of zero': (fields) => (fields['jobMs'] = 0),
  'a start of zero': (fields) => (fields['jobStartMs'] = 0),
  'a scenario of zero': (fields) => (fields['scenarioMs'] = 0),
  'a mutant below zero': (fields) => (fields['mutantMs'] = -1),
  'a run of a fraction': (fields) => (fields['runStartMs'] = 1.5),
  'a slowest runner that is faster': (fields) => (fields['runnerRatio'] = 0.9),
  'no runner': (fields) => (fields['runners'] = 0),
  'a matrix of 257 jobs': (fields) => (fields['maxJobs'] = 257),
  'a matrix of no job': (fields) => (fields['maxJobs'] = 0),
  'a number nobody reads': (fields) => (fields['maxLanes'] = 16),
  'a source nobody reads': ({ provenance }) => (provenance['maxLanes'] = 'none'),
  'no run to read again': ({ provenance }) => (provenance['runs'] = []),
  'a run that is no address': ({ provenance }) => (provenance['runs'] = ['51032414070']),
};

function refusalOf(change: (fields: Fields) => void): string {
  const fields = JSON.parse(committed()) as Fields;
  change(fields);
  const read = parseWorkPolicy(JSON.stringify(fields));
  return 'failure' in read ? read.failure : 'accepted';
}

Then('the work policy with {} is refused with {string}', function (fault: string, refusal: string) {
  const starts = (said: string, expected: string) => assert.equal(said.slice(0, expected.length), expected);
  if (fault === 'no JSON') {
    const read = parseWorkPolicy('{');
    return starts('failure' in read ? read.failure : 'accepted', refusal);
  }
  if (fault !== 'a number without its source') return starts(refusalOf(FAULTS[fault] as () => void), refusal);
  const sources = Object.keys((JSON.parse(committed()) as Fields).provenance).filter(
    (name) => name !== 'runs',
  );
  assert.ok(sources.length > 8);
  for (const source of sources)
    starts(
      refusalOf(({ provenance }) => (provenance[source] = '')),
      refusal.replace('<source>', source),
    );
});
