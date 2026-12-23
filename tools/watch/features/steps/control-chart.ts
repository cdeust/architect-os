import assert from 'node:assert/strict';
import type { DataTable } from '@cucumber/cucumber';
import { BandsRefusal, dayAfter, type SigmaTier } from '../../src/domain/bands.js';
import { breachesOf } from '../../src/domain/breach.js';
import { readChart, type Reading } from '../../src/domain/control-chart.js';
import {
  judgeConclusion,
  judgeJobs,
  pointsOf,
  type GateJob,
  type Point,
} from '../../src/domain/gate-runs.js';
import { FsFiles } from '../../src/infrastructure/fs-files.js';
import { parseMetric } from '../../src/infrastructure/bands-schema.js';
import { METRIC } from '../../src/infrastructure/bands-command.js';
import { REPOSITORY, Then, When } from './support.js';

const FIRST = '2026-03-01';
const committedMetric = () => parseMetric(new FsFiles(REPOSITORY).read(METRIC)!);

/** `refused/judged` a day, from the first day on; `-` leaves a day without a point. */
const series = (text: string): Point[] =>
  text.split(' ').flatMap((entry, index) => {
    if (entry === '-') return [];
    const [refused, judged] = entry.split('/').map(Number) as [number, number];
    const commit = { run: '1', sha: 'a' };
    return [
      {
        day: dayAfter(FIRST, index),
        commits: Array.from({ length: judged }, () => commit),
        failures: Array.from({ length: refused }, () => ({
          ...commit,
          attempt: 1,
          startedAt: '',
          completedAt: '',
          first: false,
        })),
      },
    ];
  });

function said(reading: Reading): string {
  switch (reading.kind) {
    case 'insufficient-history':
      return `insufficient history, ${reading.baselinePoints} points`;
    case 'flat-baseline':
      return `flat baseline at ${reading.mean}, ${reading.departed ? 'left' : 'not left'}`;
    case 'measured':
      return `distance ${reading.distance.toFixed(4)}, ${reading.tier ?? 'none'}: ${reading.signals.join(' ')}`.trim();
  }
}

When(
  'the chart reads the series {string} against {int} days of at least {int} points',
  function (text: string, days: number, minimum: number) {
    this.state['reading'] = readChart(series(text), days, minimum).at(-1);
  },
);

When(
  'the chart reads {int} days alternating {string}, then {string}',
  function (days: number, pair: string, text: string) {
    const baseline = Array.from({ length: days / 2 }, () => pair).join(' ');
    this.state['reading'] = readChart(series(`${baseline} ${text}`), 30, days).at(-1);
  },
);

Then('its last reading is {string}', function (expected: string) {
  assert.equal(said(this.state['reading'] as Reading), expected);
});

Then('readings of these tiers open these breaches from {string} on:', (from: string, table: DataTable) => {
  for (const [tiers, breaches] of table.raw().slice(1)) {
    const readings = tiers!.split(' ').map((tier, index): Reading => {
      const point = { day: dayAfter(FIRST, index), commits: [], failures: [] };
      if (tier === 'unread') return { point, baselinePoints: 0, kind: 'insufficient-history', signals: [] };
      return {
        point,
        baselinePoints: 20,
        kind: 'measured',
        mean: 0,
        deviation: 1,
        distance: 0,
        signals: [],
        tier: tier === 'none' ? undefined : (tier as SigmaTier),
      };
    });
    const found = breachesOf('m', readings, from);
    assert.equal(found.map(({ id }) => id).join(' '), breaches, tiers!);
    for (const { id, tier, reading } of found) assert.equal(id, `m-${reading.point.day}-${tier}`);
  }
});

/** `name:conclusion:runner[step=conclusion,...]`, one after another by `;`. The runner gives the hour the job ended. */
const jobsOf = (text: string): GateJob[] =>
  text === ''
    ? []
    : text.split(';').map((entry) => {
        const [, name, conclusion, runner, steps] = /^(\w+):(\w+):(\d+)\[(.*)\]$/.exec(entry)!;
        return {
          name: name!,
          attempt: 1,
          conclusion: conclusion!,
          runner: Number(runner),
          startedAt: `${FIRST}T00:00:00Z`,
          completedAt: runner === '0' ? null : `${FIRST}T0${runner}:00:00Z`,
          steps: steps!
            .split(',')
            .filter((step) => step !== '')
            .map((step) => step.split('=') as [string, string])
            .map(([stepName, ended]) => ({ name: stepName, conclusion: ended })),
        };
      });

const judged = (conclusion: string | null, jobs: readonly GateJob[]) =>
  judgeConclusion(conclusion) ?? judgeJobs(jobs, committedMetric());

Then(
  'an attempt that ended in {string} with the jobs {string} is {string}',
  (conclusion: string, jobs: string, expected: string) => {
    const judgement = judged(conclusion, jobsOf(jobs));
    const words = {
      passed: () => 'passed',
      failed: () => `failed at ${judgement.kind === 'failed' ? judgement.completedAt : ''}`,
      unjudged: () => `unjudged ${judgement.kind === 'unjudged' ? judgement.reason : ''}`,
    };
    assert.equal(words[judgement.kind](), expected);
  },
);

Then('an attempt that ended in {string} is refused as {string}', (conclusion: string, refusal: string) => {
  const undated = jobsOf('linux:failure:7[Gate=failure]').map((job) => ({ ...job, completedAt: null }));
  assert.throws(() => judged(conclusion === 'none' ? null : conclusion, undated), {
    constructor: BandsRefusal,
    message: refusal,
  });
});

Then('the commits {string} make the points:', (text: string, table: DataTable) => {
  const commits = text.split(' ').map((entry) => {
    const [sha, day, result] = entry.split(':') as [string, string, string];
    const failure = { run: '5', attempt: 1, sha, completedAt: `${day}T01:00:00Z`, first: true };
    return { sha, day, run: '5', ...(result === 'refused' ? { failure } : {}) };
  });
  assert.deepEqual(
    pointsOf(commits).map(({ day, failures, commits: judged }) => [
      day,
      `${failures.length}/${judged.length}`,
    ]),
    table.raw(),
  );
});
