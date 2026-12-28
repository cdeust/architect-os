import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, Then, When, stored } from './helpers.js';

interface Entry {
  status: number | null;
  output: string;
  target: string;
  request: string;
  policy: string;
}

When('plan feature-request runs from its entry on the committed target of this checkout', function () {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-launcher-entry-')));
  this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'worktree'));
  const target = realpathSync(join(ROOT, 'tools', 'deliver', 'targets', 'architect-os.json'));
  const account = { account: 'fixture', quota: 1 };
  const descriptor = {
    input: {
      bundle_sha256: 'f'.repeat(64),
      feature_description: 'Render the heading readably.',
      plan_step: 'check-heading',
      prd_context: 'bug',
      request_size: 'tiny',
      verdict_cap: 20,
      session_limit_seconds: 30,
      drafter: account,
      reviewer: account,
    },
    buildLimit: 31,
    reviewLimit: 32,
    target,
    worktree: join(dir, 'worktree'),
  };
  const request = join(dir, 'request.json');
  const policy = join(dir, 'policy.json');
  // The host's Claude mode is left out: the billing it gives is not what this scenario is about. So is the tsconfig of
  // the suite (cucumber.mjs), whose `paths` map `@architect-os/sandbox` to its sources: the operator's entry resolves it
  // through node_modules to its build, `dist/src`, which is where the package root once came out wrong (§286).
  const env = { ...process.env };
  delete env['ARCHITECT_OS_CLAUDE_AUTH'];
  delete env['TSX_TSCONFIG_PATH'];
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      join(ROOT, 'tools', 'plan', 'src', 'cli.ts'),
      'feature-request',
      'normal',
      request,
      policy,
      '',
      JSON.stringify(descriptor),
    ],
    { cwd: ROOT, env, encoding: 'utf8', timeout: 120_000 },
  );
  this.state['launcherEntry'] = {
    status: result.status,
    output: `${result.stdout}${result.stderr}${result.error?.message ?? ''}`,
    target,
    request,
    policy,
  } satisfies Entry;
});

Then(
  'plan feature-request from its entry writes a policy with the checks of that target, in its order',
  function () {
    const entry = stored<Entry>(this, 'launcherEntry');
    assert.equal(entry.status, 0, entry.output);
    const { checks } = JSON.parse(readFileSync(entry.target, 'utf8')).requires.step;
    assert.notEqual(checks.length, 0);
    assert.deepEqual(JSON.parse(readFileSync(entry.policy, 'utf8')).step.checks, checks);
    assert.equal(JSON.parse(readFileSync(entry.request, 'utf8')).policy_source.path, entry.target);
  },
);
