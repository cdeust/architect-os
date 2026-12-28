import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, Then } from './helpers.js';

Then('the direct OpenAI host passes the {string} contract', (trial: string) => {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'openai-host-')));
  try {
    const run = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'features/fixtures/openai-host.mjs', trial, temp],
      {
        cwd: ROOT,
        encoding: 'utf8',
      },
    );
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, trial + '\n');
    assert.equal(run.stderr, '');
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
