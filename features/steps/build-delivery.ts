import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { ROOT, Then } from './helpers.js';

Then(
  'Build artifact metadata with {string} gives {string} after {int} requests',
  async (trial: string, expected: string, requests: number) => {
    const { checkBuildArtifact } = await import(
      new URL('../../scripts/check-build-artifact.mjs', import.meta.url).href
    );
    const env = {
      ARTIFACT_ID: '123',
      GITHUB_TOKEN: 'read-only',
      STEP: 'example',
      EXECUTION_SHA: 'b'.repeat(40),
      GITHUB_SHA: 'a'.repeat(40),
      GITHUB_RUN_ID: '45',
    };
    if (trial === 'extra path') env.ARTIFACT_ID = '123/files';
    if (trial === 'missing token') env.GITHUB_TOKEN = '';
    if (trial === 'bad step') env.STEP = '../example';
    if (trial === 'unpinned execution') env.EXECUTION_SHA = 'step/example';
    if (trial === 'unpinned launcher') env.GITHUB_SHA = 'main';
    if (trial === 'missing run') env.GITHUB_RUN_ID = '';
    let calls = 0;
    const invoke = () =>
      checkBuildArtifact(env, async (url: string, options: RequestInit) => {
        calls++;
        assert.equal(url, 'https://api.github.com/repos/cdeust/architect-os/actions/artifacts/123');
        assert.deepEqual(options, { headers: { authorization: 'Bearer read-only' }, redirect: 'error' });
        if (trial === 'redirect') return Response.redirect('https://example.invalid');
        if (trial === 'missing') return new Response('private response', { status: 404 });
        const step = trial === 'wrong step' ? 'other' : 'example';
        const sha = trial === 'wrong execution' ? 'c'.repeat(40) : env.EXECUTION_SHA;
        return Response.json({
          id: trial === 'another artifact' ? 124 : trial === 'string artifact ID' ? '123' : 123,
          expired: trial === 'ambiguous expiry' ? undefined : trial === 'expired',
          name: 'build-' + step + '-' + sha,
          workflow_run:
            trial === 'no run'
              ? null
              : {
                  id: trial === 'another run' ? 46 : trial === 'string run ID' ? '45' : 45,
                  head_branch: trial === 'outside main' ? 'step/example' : 'main',
                  head_sha: trial === 'different launcher' ? env.EXECUTION_SHA : env.GITHUB_SHA,
                },
        });
      });
    if (expected === 'verified') assert.equal(await invoke(), undefined);
    else await assert.rejects(invoke, { message: expected });
    assert.equal(calls, requests);
  },
);

Then('the Build publisher separates restoration from the delivery credential', () => {
  const run = spawnSync(
    process.execPath,
    ['--experimental-test-module-mocks', '--import', 'tsx', 'features/fixtures/build-delivery.mjs'],
    { encoding: 'utf8', cwd: ROOT },
  );
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, '');
  assert.doesNotMatch(run.stderr, /private-app-token|read-token/);
  // The command of the job, in a process of its own: it writes what its entry says, and ends with its status.
  const job = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/publish-hosted-build.mjs'], {
    encoding: 'utf8',
    cwd: ROOT,
    env: { ...process.env, APP_SLUG: 'other', GH_TOKEN: 'private-app-token' },
  });
  assert.deepEqual([job.status, job.stdout, job.stderr], [1, '', 'BUILD_PUBLICATION_FAILED\n']);
});
