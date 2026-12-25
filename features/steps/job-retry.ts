import assert from 'node:assert/strict';
import { CHANGES } from '../support/retry-changes.js';
import { FAILURE, HEAD, type Hub, type Swept, drive, pullOf, runOf } from '../support/retry-github.js';
import { ENDED } from '../support/retry-losses.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, Then, When } from './helpers.js';

/** The sweeps of scripts/ci_job_retry.py over a GitHub in memory (features/support/retry-github.ts). */

const hubOf = (world: ArchitectWorld) => world.state['hub'] as Hub;
const sweptOf = (world: ArchitectWorld) => world.state['swept'] as Swept;

/** The title a workflow gives to its run, where it gives one. */
const TITLES: Record<string, string> = {
  'claude-review.yml': `PR Review feature ${HEAD}`,
  'claude.yml': 'Claude Code for #7',
  'loop-stage.yml': `Loop stage step/one ${HEAD}`,
};

Given(
  'a run of {string} created at {string} whose attempt {int} failed at {string}, saying {string}',
  function (
    this: ArchitectWorld,
    file: string,
    created: string,
    attempt: number,
    ended: string,
    word: string,
  ) {
    const run = runOf(41, {
      path: `.github/workflows/${file}`,
      run_attempt: attempt,
      created_at: created,
      updated_at: ended,
      display_title: TITLES[file] ?? 'a title',
    });
    this.state['hub'] = {
      now: '',
      last: '',
      runs: [run],
      words: { 41: [[FAILURE, word]] },
      before: [],
      ended: ENDED,
      pulls: [pullOf()],
      issues: { 7: 'open' },
      filed: { [`claude-review-of-${HEAD}`]: [41] },
      waits: {},
      refs: { 'refs/heads/main': 'c'.repeat(40), 'refs/heads/step/one': HEAD },
      refused: [],
    } satisfies Hub;
  },
);

Given(
  'one of its jobs says {string} and {string}',
  function (this: ArchitectWorld, title: string, word: string) {
    hubOf(this).words['41'] = [[title, word]];
  },
);

Given(/^(.*), for that run$/, function (this: ArchitectWorld, change: string) {
  CHANGES[change]!(hubOf(this));
});

When(
  'the retry sweeps at {string}, the last sweep having run at {string}',
  function (this: ArchitectWorld, now: string, last: string) {
    const hub = hubOf(this);
    Object.assign(hub, { now, last });
    this.state['swept'] = drive(hub);
  },
);
Then(
  'it runs {string} again, and the pull request reads {string}',
  function (this: ArchitectWorld, runs: string, wait: string) {
    const { reran, waits, lines } = sweptOf(this);
    assert.deepEqual(
      lines.filter(([done]) => !done),
      [],
    );
    assert.equal(reran.join(' '), runs);
    assert.deepEqual(
      waits.map(([head, state, text]) => [head, `${state}: ${text}`]),
      wait === '' ? [] : [[HEAD, wait]],
    );
  },
);

Then('it says {string}', function (this: ArchitectWorld, line: string) {
  assert.deepEqual(sweptOf(this).lines, [[true, line]]);
});

Then(
  'swept every hour, a limit that lasts {int} hours is met by the attempts that start at the hours {string}',
  function (this: ArchitectWorld, limit: number, hours: string) {
    assert.equal((drive({ ...hubOf(this), limit }) as number[]).join(' '), hours);
  },
);

Given(
  '{int} runs of the month that failed for another reason',
  function (this: ArchitectWorld, count: number) {
    const step = Math.floor((25 * 24 * 3600) / count);
    const runs = Array.from({ length: count }, (_, index) => {
      const created_at = new Date(Date.parse('2026-11-25T00:00:00Z') + index * step * 1000);
      const updated_at = new Date(created_at.getTime() + 60_000);
      const [created, updated] = [created_at, updated_at].map(
        (time) => time.toISOString().slice(0, 19) + 'Z',
      );
      return runOf(1000 + index, { created_at: created!, updated_at: updated! });
    });
    const hub = hubOf(this);
    hub.runs.unshift(...runs);
    for (const { id } of runs) hub.words[id] = [[FAILURE, 'AUTH']];
  },
);
Then(
  'it looked into {int} runs, in fewer than {int} calls',
  function (this: ArchitectWorld, runs: number, calls: number) {
    const swept = sweptOf(this);
    assert.equal(swept.calls.filter((call) => /runs\/[0-9]+\/jobs/.test(call)).length, runs);
    assert.ok(swept.calls.length < calls, `${swept.calls.length} calls`);
  },
);

const addRunsLikeTheFirst = (hub: Hub, count: number) => {
  for (let id = 42; id < 42 + count; id++) {
    // GitHub gives a time to the second, and a repository does not start 1,000 runs in one.
    const created = new Date(Date.parse(hub.runs[0]!.created_at) + (id - 41) * 1000);
    hub.runs.push({ ...hub.runs[0]!, id, created_at: created.toISOString().slice(0, 19) + 'Z' });
    hub.words[id] = hub.words['41']!;
  }
};
Given(
  '{int} other runs like it, the first of which GitHub refuses',
  function (this: ArchitectWorld, count: number) {
    const hub = hubOf(this);
    addRunsLikeTheFirst(hub, count);
    hub.refused = [41];
  },
);
Given(
  /^(\d+) other runs like it, the first of which ended at (null|".+")$/,
  function (this: ArchitectWorld, count: number, ended: string) {
    const hub = hubOf(this);
    addRunsLikeTheFirst(hub, count);
    hub.runs[0]!.updated_at = JSON.parse(ended) as string;
  },
);
Given(
  '{int} other runs like it, the first of which has a job whose {word} is null',
  function (this: ArchitectWorld, count: number, field: string) {
    const hub = hubOf(this);
    addRunsLikeTheFirst(hub, count);
    hub.words['41'] = [[FAILURE, 'RATE_LIMIT', { [field]: null }]];
  },
);
Then(
  'it runs {int} again and names the one it could not: {string}',
  function (this: ArchitectWorld, count: number, error: string) {
    const { reran, lines } = sweptOf(this);
    assert.equal(reran.length, count);
    assert.deepEqual(
      lines.filter(([done]) => !done),
      [[false, `::error title=Job retry::run 41: ${error}`]],
    );
  },
);
