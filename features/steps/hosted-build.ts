import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, Then } from './helpers.js';

Then(
  'hosted Build admission for {string} yields {string} with {string}',
  (trial: string, result: string, calls: string) => {
    const temp = realpathSync(mkdtempSync(join(tmpdir(), 'build-admission-')));
    try {
      const run = spawnSync(
        process.execPath,
        [
          '--experimental-test-module-mocks',
          '--disable-warning=ExperimentalWarning',
          '--import',
          'tsx',
          'features/fixtures/hosted-build.mjs',
          trial,
        ],
        {
          cwd: ROOT,
          env: { ...process.env, RUNNER_TEMP: temp, GITHUB_TOKEN: 'fixture-only' },
          encoding: 'utf8',
        },
      );
      assert.ifError(run.error);
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(JSON.parse(run.stdout), { result, calls: calls === 'none' ? [] : calls.split(', ') });
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  },
);
