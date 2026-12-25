import type { DataTable } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { detectLimit } from '../../src/infrastructure/replay.js';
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

// The figures below are those of the provenance of the file: run 51757184557, but the two of `runnerRatio`.

Then(
  'the cost of a scenario is the mean of the Cucumber lots that were measured, to the next millisecond',
  function () {
    assert.equal(up((1_578 * 1000) / 17_478, 1), policy().scenarioMs);
  },
);

Then(
  'the cost of a mutant is the mean of the lanes that were measured and one control more, to the next second',
  function () {
    assert.equal(up(22.1 + 2.6 + 2, 1) * 1000, policy().mutantMs);
  },
);

Then(
  'the start of a job is between that of a job of the suite and that of one that judges mutants',
  function () {
    const { jobStartMs } = policy();
    assert.ok((48 + 24) * 1000 < jobStartMs && jobStartMs < (48 + 48) * 1000);
  },
);

Then(
  'the most a job is given is one part in fifty at most from the best share of the largest stage that was measured',
  function () {
    const { jobMs, jobStartMs, mutantMs, runners } = policy();
    const work = 1_848 * mutantMs;
    // How long the stage lasts with jobs of `share` (`jobsFor` of domain/work.ts).
    const lasts = (share: number) => (work + (work * jobStartMs) / share) / runners + share / 2;
    assert.ok(lasts(jobMs) <= 1.02 * lasts(Math.sqrt((2 * work * jobStartMs) / runners)));
  },
);

interface Job {
  name: string;
  uses?: string;
  with?: { minutes?: number };
  'timeout-minutes'?: number | string;
}

const root = new URL('../../../../', import.meta.url);
const text = (file: string) => readFileSync(new URL(file, root), 'utf8');
const jobsOf = (workflow: string) => (parse(text(workflow)) as { jobs: Record<string, Job> }).jobs;

/** The limit of `job`, in minutes: its own, or that of the one job of the file it calls, which can be given it. */
function limitOf({ uses, with: given, 'timeout-minutes': own }: Job): number {
  if (uses === undefined) return Number(own);
  const [called, ...more] = Object.values(jobsOf(uses));
  assert.ok(called !== undefined && more.length === 0, `${uses} has not one job`);
  const limit = called['timeout-minutes'];
  return Number(limit === '${{ inputs.minutes }}' ? given?.minutes : limit);
}

/** The limit of each job of gate-run.yml, by the name that a run gives it: `<n>` stands for its number in a matrix. */
const limits = (): Map<string, number> =>
  new Map(
    Object.values(jobsOf('.github/workflows/gate-run.yml')).map((job) => [
      job.name.replace(/\$\{\{ matrix\.\w+ \}\}/, '<n>'),
      limitOf(job),
    ]),
  );

/** The limits of the jobs that share the work: those of a matrix, by their names without a number. */
const limitsOfJobs = (): Record<string, number> =>
  Object.fromEntries(
    [...limits()].flatMap(([name, minutes]) =>
      name.endsWith('-<n>') ? [[name.slice(0, -'-<n>'.length), minutes]] : [],
    ),
  );

Then('the workflows limit the jobs that share the work to:', function (table: DataTable) {
  const expected = table.hashes().map(({ job, minutes }) => [job, Number(minutes)]);
  assert.deepEqual(limitsOfJobs(), Object.fromEntries(expected));
});

Then('each of them is the worst job of its kind on the slowest runner', function () {
  const { jobMs, jobStartMs, runnerRatio } = policy();
  const [start, bound] = [2 * jobStartMs, detectLimit(jobMs)];
  // What the `jobLimits` of the file adds: the first run instruments and joins; a job that judges plays the canary, and
  // ends at worst by a mutant that never ends, whose scenario is tried alone and whose part is played four times.
  const [instrumented, canary, alone, starts] = [188_000, 73_000, 305_000, 42_000];
  const endless = (limit: number) => 4 * limit + alone + starts;
  const minutes = (ms: number) => up(ms / 60_000, 5);
  assert.deepEqual(limitsOfJobs(), {
    'gate-linux-cucumber': minutes(start + 3 * jobMs),
    'gate-linux-first': minutes(start + instrumented + bound),
    'gate-linux-lane': minutes(start + canary + jobMs * runnerRatio + endless(detectLimit(jobStartMs))),
    'gate-linux-unit': minutes(start + canary + endless(bound)),
  });
});

/** The rows of the one table of jobs of `document`: a job, what it does and its limit. */
function rowsOfJobs(document: string): string[] {
  const [, table, ...more] = document.split(/^\| Job +\| What it does +\| Limit +\|\n\|[ |-]+\|\n/m);
  assert.ok(table !== undefined && more.length === 0, 'the document has not one table of the jobs');
  return table
    .slice(0, table.search(/^(?!\|)/m))
    .trimEnd()
    .split('\n');
}

/** Throws unless `document` gives each job of gate-run.yml in one row, with its limit, and no other job. */
function assertRowsOfJobs(document: string): void {
  const rows = rowsOfJobs(document).map(
    (row) => /^\| `([^`]+)` +\|.*\| (\d+) min +\|$/.exec(row) ?? [row, row],
  );
  for (const [name, minutes] of limits()) {
    const said = rows.filter(([, job]) => job === name).map(([, , limit]) => Number(limit));
    assert.deepEqual(said, [minutes], `${name}: ${minutes} min in the workflows, [${said}] in the document`);
  }
  for (const [, job] of rows) assert.ok(limits().has(String(job)), `${job}: no job of gate-run.yml`);
}

Then(
  'the table of the jobs in {string} has one row for each job of gate-run.yml, with its limit',
  function (document: string) {
    assertRowsOfJobs(text(document));
  },
);

Then(
  'a copy of {string} with another limit for one job, without its row or with its row twice is refused by the name of that job',
  function (file: string) {
    const document = text(file);
    const rows = rowsOfJobs(document);
    assert.equal(rows.length, limits().size);
    for (const row of rows) {
      const [, name] = row.split('`');
      const another = row.replace(/(\d+) min/, (_, minutes) => `${Number(minutes) + 1} min`);
      for (const copy of [`${another}\n`, '', `${row}\n${row}\n`])
        assert.throws(
          () => assertRowsOfJobs(document.replace(`${row}\n`, () => copy)),
          ({ message }: Error) => message.startsWith(`${name}: `),
        );
    }
  },
);

/** A number that a document repeats: a limit in minutes, by its job, or a number of the policy, in the unit it is said in. */
function repeated(name: string): string {
  const [field, unit] = name.split(' ');
  const value = limits().get(name) ?? policy()[field as keyof WorkPolicy];
  assert.ok(value !== undefined, name);
  return String(value / (unit === 's' ? 1000 : unit === 'min' ? 60_000 : 1));
}

Then(
  'these documents say, with the numbers of the work policy and the limits of the workflows:',
  function (table: DataTable) {
    for (const { document = '', sentence = '' } of table.hashes()) {
      const said = sentence.replace(/\{([^}]+)\}/g, (_, name: string) => repeated(name));
      assert.ok(text(document).includes(said), `${document} does not say: ${said}`);
    }
  },
);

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
