import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { parse } from 'yaml';
import { ROOT, Then, When, list, stored } from './helpers.js';

/** Steps of job-time-limits.feature: every file of .github/workflows, as committed. */
interface Job {
  'timeout-minutes'?: unknown;
  steps?: Record<string, unknown>[];
}
interface Read {
  workflow: string;
  job: string;
  limit: unknown;
  steps: Record<string, unknown>[];
}
/** A job runs a session when it receives the token of the subscription, whoever starts the session with it. */
const runsSession = ({ steps }: Read): boolean =>
  JSON.stringify(steps).includes('secrets.CLAUDE_CODE_OAUTH_TOKEN');

When('the jobs of every workflow file are read', function () {
  const at = join(ROOT, '.github/workflows');
  this.state['jobs read'] = readdirSync(at)
    .sort()
    .flatMap((file) => {
      const { jobs } = parse(readFileSync(join(at, file), 'utf8')) as { jobs: Record<string, Job> };
      return Object.entries(jobs).map(([job, held]): Read => ({
        workflow: file.replace(/\.yml$/, ''),
        job,
        limit: held['timeout-minutes'],
        steps: held.steps ?? [],
      }));
    });
});
Then('these run a session of Claude: {string}', function (names: string) {
  const sessions = stored<Read[]>(this, 'jobs read').filter(runsSession);
  assert.deepEqual(sessions.map(({ workflow, job }) => `${workflow} ${job}`).sort(), list(names));
});
Then('none of them has a time limit of its own, nor a step with one', function () {
  for (const { workflow, job, limit, steps } of stored<Read[]>(this, 'jobs read').filter(runsSession)) {
    assert.equal(limit, undefined, `${workflow} ${job}`);
    assert.ok(!steps.some((step) => 'timeout-minutes' in step), `a step of ${workflow} ${job}`);
  }
});
Then(
  'the limits of the jobs outside the gate and the loop, in minutes, hold these durations ten times:',
  function (table: DataTable) {
    const limited = stored<Read[]>(this, 'jobs read').filter(
      ({ workflow, limit }) => limit !== undefined && !/^gate|^loop-stage$/.test(workflow),
    );
    const rows = table.hashes();
    assert.deepEqual(
      limited.map(({ workflow, job }) => `${workflow} ${job}`).sort(),
      rows.map(({ workflow, job }) => `${workflow} ${job}`),
    );
    for (const { workflow, job, 'longest measured': longest } of rows) {
      const limit = limited.find((held) => held.workflow === workflow && held.job === job)?.limit;
      const least = longest === 'none yet' ? 1 : 10 * Number(longest);
      assert.ok(Number(limit) >= least, `${workflow} ${job}: ${String(limit)} minutes, not ${least}`);
    }
  },
);
