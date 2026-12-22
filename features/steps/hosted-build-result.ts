import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { ROOT, Then } from './helpers.js';
import { withInput } from '@architect-os/sandbox/child-input';

Then('the hosted Build selects only the verified commit in these cases', (table: DataTable) => {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'build-result-')));
  try {
    const rows = table.hashes();
    const run = withInput(JSON.stringify(rows.map((row) => row['case'])), (stdin) =>
      spawnSync(
        process.execPath,
        [
          '--experimental-test-module-mocks',
          '--import',
          'tsx',
          'features/fixtures/hosted-build-result.mjs',
          temp,
        ],
        { cwd: ROOT, encoding: 'utf8', stdio: [stdin] },
      ),
    );
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), rows);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
