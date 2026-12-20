import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { ROOT, Then } from './helpers.js';

Then('the isolated Build gate checks the following handoffs', (table: DataTable) => {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'gate-transfer-')));
  try {
    const rows = table.hashes();
    const run = spawnSync(
      process.execPath,
      [
        '--experimental-test-module-mocks',
        '--import',
        'tsx',
        'features/fixtures/gate-hosted-build.mjs',
        temp,
      ],
      { cwd: ROOT, encoding: 'utf8', input: JSON.stringify(rows.map((row) => row['case'])) },
    );
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), rows);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
