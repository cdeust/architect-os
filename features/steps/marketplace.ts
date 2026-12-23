import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { delimiter, dirname, join } from 'node:path';
import { ROOT, Then, When, stored } from './helpers.js';
import { binary } from './review-restriction.js';

When(
  'the plugin of this commit is installed from its marketplace and played against this checkout',
  function () {
    const result = spawnSync('/bin/sh', [join(ROOT, 'scripts/test-claude-marketplace'), ROOT], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${dirname(binary())}${delimiter}${process.env['PATH'] ?? ''}` },
    });
    this.state['marketplace'] = { status: result.status, stdout: result.stdout, stderr: result.stderr };
  },
);

Then('the smoke test of the marketplace exits with status {int}', function (status: number) {
  const played = stored<{ status: number | null; stdout: string; stderr: string }>(this, 'marketplace');
  assert.equal(played.status, status, `${played.stdout}\n${played.stderr}`);
});

Then('it found the four skills and the server of the plugin', function () {
  const { stdout } = stored<{ stdout: string }>(this, 'marketplace');
  assert.match(stdout, /capture-intent, deliver-feature, plan-preview, verify/);
  assert.match(stdout, /MCP servers.*architect-os/);
});
