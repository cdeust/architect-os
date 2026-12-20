import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, Then } from './helpers.js';

function exercise(command: string, trial: string, output: string, expected: string) {
  const work = mkdtempSync(join(tmpdir(), 'spec-job-'));
  const producer = join(work, '.spec-producer');
  try {
    if (trial === 'occupied folder') mkdirSync(producer);
    // The test transport has no network fallback. Count every request, including attempted exchanges.
    const run = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'features/fixtures/hosted-spec.mjs', command, trial, work],
      {
        encoding: 'utf8',
        cwd: ROOT,
        env: {
          ...process.env,
          GITHUB_TOKEN: 'fixture-only',
          GITHUB_RUN_ATTEMPT: '2',
          STAGE: command === 'provision' ? 'spec' : command,
          STAGE_ATTEMPT: trial === 'a partial rerun' ? '1' : '2',
          STEP: 'demo',
          EXECUTION_SHA: trial === 'a moving reference' ? 'main' : 'a'.repeat(40),
          RUNNER_TEMP: work,
        },
      },
    );
    assert.ifError(run.error);
    assert.equal(run.status, 1, run.stderr);
    assert.equal(run.stdout.trim(), output);
    assert.equal(run.stderr.trim(), expected);
    assert.ok(!existsSync(join(producer, 'mcp-server', 'index.js')));
    assert.ok(!existsSync(join(work, 'reviewed-spec')));
    assert.ok(!existsSync(join(work, 'reviewed-plan')));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

Then('the hosted producer refuses {string} without writing a bundle', (trial: string) => {
  exercise('provision', trial, trial === 'occupied folder' ? '' : 'bundle', 'SPEC_PROVISION_FAILED');
});

Then(
  'the hosted {string} job with {string} reports {string} before inference',
  (stage: string, trial: string, expected: string) => {
    exercise(
      stage,
      trial,
      stage === 'build' || trial === 'a moving reference' || trial === 'a partial rerun' ? '' : 'proposal',
      expected,
    );
  },
);
