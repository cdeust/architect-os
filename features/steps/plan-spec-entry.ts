import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, stored, Then, When } from './helpers.js';

/**
 * The entry of plan:spec (tools/define/src/plan-spec-cli.ts) as a process. It is started here because a component
 * starts none, its steps included (.dependency-cruiser.cjs, `child-process-only-in-sandbox`).
 */
const DEFINE = join(ROOT, 'tools/define');

When(
  'the operator launches the entry of plan:spec "start" for the session {string}',
  { timeout: 30_000 },
  function (session: string) {
    const root = mkdtempSync(join(tmpdir(), 'plan-spec-entry-'));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'mcp-server'));
    const bundle = join(root, 'mcp-server/index.js');
    copyFileSync(join(DEFINE, 'features/fixtures/planning-server.cjs'), bundle);
    const account = (provider: string, model: string) => ({
      route: { provider, model },
      account: provider,
      billing: 'subscription',
      quota: 1,
    });
    const requestFile = join(root, 'request.json');
    writeFileSync(
      requestFile,
      JSON.stringify({
        bundle_sha256: createHash('sha256').update(readFileSync(bundle)).digest('hex'),
        feature_description: 'Test a planning run',
        plan_step: 'delivery',
        session_limit_seconds: 600,
        verdict_cap: 30,
        drafter: account('openai', 'fixture-author'),
        reviewer: account('google', 'fixture-reviewer'),
      }),
    );
    this.state['plan:spec entry'] = spawnSync(
      process.execPath,
      [
        '--import',
        import.meta.resolve('tsx'),
        join(DEFINE, 'src/plan-spec-cli.ts'),
        'start',
        session,
        root,
        requestFile,
      ],
      { encoding: 'utf8' },
    );
  },
);

Then('the entry of plan:spec refuses with {string} alone', function (code: string) {
  const { status, stdout, stderr } = stored<SpawnSyncReturns<string>>(this, 'plan:spec entry');
  assert.deepEqual(
    { status, stdout, stderr },
    { status: 2, stdout: '', stderr: `architect-os plan:spec: ${code}\n` },
  );
});
