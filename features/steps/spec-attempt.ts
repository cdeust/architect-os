import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { admittedEnvironment } from '../support/admitted-environment.js';
import { ROOT, Then } from './helpers.js';

const PYGMENTS = 'plugins/architect-os/templates/target/.aos/target.json';
const sha = 'a'.repeat(40);
const other = 'b'.repeat(40);
const repository = 'cdeust/architect-os';
const api = 'https://api.github.com/repos/' + repository;
const name = 'loop / Spec attempt';
const env = {
  STAGE: 'spec',
  STEP: 'abcdefghijklmnopqrstuvwxyzabcde',
  BASE_SHA: other,
  GITHUB_SHA: other,
  GITHUB_REPOSITORY: repository,
  GITHUB_TOKEN: 'offline-only',
  GITHUB_RUN_ID: '177',
  GITHUB_RUN_ATTEMPT: '2',
  EXECUTION_SHA: sha,
  DEFINE_GROUNDING_SHA256: 'c'.repeat(64),
  INTENT_FEATURE_SHA256: 'd'.repeat(64),
  AOS_STAGE_PROVIDER: 'anthropic',
};

async function guard() {
  return (await import(new URL('../../scripts/spec-attempt.mjs', import.meta.url).href))
    .assertFreshSpecAttempt as (settings: typeof env, transport: typeof fetch) => Promise<string>;
}

Then('a Build against a different or unnamed destination stops before reservation', async () => {
  const reserve = await guard();
  let requests = 0;
  for (const [BASE_SHA, GITHUB_SHA] of [
    [other, sha],
    ['main', 'main'],
    ['', ''],
  ] as const) {
    await assert.rejects(
      reserve({ ...env, STAGE: 'build', BASE_SHA, GITHUB_SHA }, async () => {
        requests++;
        throw Error();
      }),
      { message: 'BUILD_DESTINATION_NOT_INTEGRATED' },
    );
  }
  assert.equal(requests, 0);
});

Then('only a new execution commit can reserve Spec after a lost reservation response', async () => {
  const reserve = await guard();
  const created: string[] = [];
  const transport: typeof fetch = async (input, init) => {
    if (init?.method === 'GET') {
      const checks = created.filter((commit) => String(input).includes('/commits/' + commit + '/'));
      return Response.json({ total_count: checks.length, check_runs: checks.map(() => ({ id: 1 })) });
    }
    const body = JSON.parse(String(init?.body));
    created.push(body.head_sha);
    if (created.length === 1) throw Error('response lost after acceptance');
    return Response.json({ ...body, id: 2 }, { status: 201 });
  };
  await assert.rejects(reserve(env, transport), { message: 'SPEC_ATTEMPT_HISTORY_INVALID' });
  for (const change of [{ GITHUB_RUN_ATTEMPT: '3' }, { GITHUB_RUN_ID: '178' }])
    await assert.rejects(reserve({ ...env, ...change }, transport), {
      message: 'SPEC_ATTEMPT_ALREADY_STARTED',
    });
  assert.equal(await reserve({ ...env, EXECUTION_SHA: other }, transport), '2');
  assert.deepEqual(created, [sha, other]);
});

Then(
  'a Spec reservation with {string} makes {string} and returns {string}',
  async (trial: string, requests: string, result: string) => {
    const reserve = await guard();
    const settings = { ...env };
    if (trial === 'plan' || trial === 'build') settings.STAGE = trial;
    if (trial === 'undeliverable name') settings.STEP = 'Change';
    if (trial === 'long name') settings.STEP = 'change-' + 'a'.repeat(25);
    if (trial === 'name too long') settings.STEP = 'change-' + 'a'.repeat(26);
    if (trial === 'openai without runner') settings.AOS_STAGE_PROVIDER = 'openai';
    if (trial === 'google without runner') settings.AOS_STAGE_PROVIDER = 'google';
    if (trial === 'unknown stage') settings.STAGE = 'other';
    const label = trial === 'plan' ? 'Plan' : trial === 'build' ? 'Build' : 'Spec';
    if (trial === 'bad repository') settings.GITHUB_REPOSITORY = 'other/architect-os';
    if (trial === 'legacy grounding') settings.DEFINE_GROUNDING_SHA256 = 'legacy';
    if (trial === 'missing grounding') settings.DEFINE_GROUNDING_SHA256 = '';
    if (trial === 'missing token') settings.GITHUB_TOKEN = '';
    if (trial === 'invalid execution') settings.EXECUTION_SHA = 'main';
    if (trial === 'invalid run') settings.GITHUB_RUN_ID = '0';
    if (trial === 'invalid attempt') settings.GITHUB_RUN_ATTEMPT = '2\nextra=true';
    const seen: string[] = [];
    const transport: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = String(init?.method);
      const headers = new Headers(init?.headers);
      // Record before returning. An assertion in a fake transport could become an expected refusal.
      seen.push([method, url.href, init?.redirect, headers.get('authorization'), init?.body].join(' '));
      if (method === 'GET') {
        if (trial === 'read failed') throw Error('upstream detail');
        if (trial === 'malformed read') return new Response('private');
        if (trial === 'redirected read') return new Response(null, { status: 302 });
        if (trial === 'pagination')
          return Response.json(
            { total_count: 0, check_runs: [] },
            { headers: { link: '<https://other.invalid/>; rel="next"' } },
          );
        if (trial === 'missing count') return Response.json({ check_runs: [] });
        if (trial === 'missing list') return Response.json({ total_count: 0 });
        if (trial === 'hidden check') return Response.json({ total_count: 1, check_runs: [] });
        if (trial === 'contradictory list') return Response.json({ total_count: 0, check_runs: [{ id: 5 }] });
        const count = trial === 'prior attempt' ? 1 : trial === 'several checks' ? 2 : 0;
        return Response.json({ total_count: count, check_runs: count ? [{ id: 5 }] : [] });
      }
      if (trial === 'malformed create') return new Response('private', { status: 201 });
      const receipt = { ...JSON.parse(String(init?.body)), id: 6 };
      if (trial === 'wrong id') receipt.id = 0;
      if (trial === 'wrong sha') receipt.head_sha = other;
      if (trial === 'wrong name') receipt.name = 'loop / decide';
      if (trial === 'wrong attempt') receipt.external_id = '177:1';
      if (trial === 'wrong run') receipt.external_id = '176:2';
      if (trial === 'wrong status') receipt.status = 'in_progress';
      if (trial === 'wrong conclusion') receipt.conclusion = 'success';
      return Response.json(receipt, { status: trial === 'refused create' ? 403 : 201 });
    };
    if (result === '2') assert.equal(await reserve(settings, transport), result);
    else await assert.rejects(reserve(settings, transport), { message: 'SPEC_' + result });
    const expected = requests ? requests.split(' ') : [];
    assert.equal(seen.length, expected.length);
    if (expected.length)
      assert.equal(
        seen[0],
        'GET ' +
          api +
          '/commits/' +
          sha +
          '/check-runs?check_name=loop+%2F+' +
          label +
          '+attempt&filter=all&per_page=1 error Bearer offline-only ',
      );
    if (expected.length === 2) {
      const prefix = 'POST ' + api + '/check-runs error Bearer offline-only ';
      assert.ok(seen[1]!.startsWith(prefix));
      const { output, ...check } = JSON.parse(seen[1]!.slice(prefix.length));
      assert.deepEqual(check, {
        name: 'loop / ' + label + ' attempt',
        head_sha: sha,
        status: 'completed',
        conclusion: 'neutral',
        external_id:
          label === 'Spec'
            ? ['177:2', settings.STEP, env.INTENT_FEATURE_SHA256, env.DEFINE_GROUNDING_SHA256].join(':')
            : '177:2',
      });
      assert.ok(output.title && output.summary);
    }
  },
);

Then(
  'the Spec reservation command with {string} writes {string} and reports {string}',
  (trial: string, output: string, result: string) => {
    // Beside the temporary folder of the machine and never in it, as the folder of a job is at GitHub.
    const root = realpathSync(mkdtempSync(join(process.env['XDG_STATE_HOME']!, 'spec-check-')));
    try {
      const path = join(root, 'output');
      writeFileSync(path, '');
      // A complete description: only the rule on the provider can refuse the job of a target.
      copyFileSync(join(ROOT, PYGMENTS), join(root, 'target.json'));
      const grant =
        /^(granted|unproven|paid|expired|wrong-idp|wrong-svc|missing-idp|missing-svc) (spec|plan|build)( in a target)?$/.exec(
          trial,
        );
      const cli = spawnSync(
        process.execPath,
        [
          '--experimental-test-module-mocks',
          '--disable-warning=ExperimentalWarning',
          '--import',
          'tsx',
          '--import',
          './features/fixtures/spec-attempt.mjs',
          'scripts/spec-attempt.mjs',
        ],
        {
          cwd: ROOT,
          encoding: 'utf8',
          env: {
            ...admittedEnvironment(),
            ...env,
            ...(grant && { GRANT_CASE: grant[1], STAGE: grant[2], AOS_STAGE_PROVIDER: 'openai' }),
            ...(grant?.[3] && { GITHUB_REPOSITORY: 'cdeust/pygments', RUNNER_TEMP: root }),
            TRIAL: trial,
            GITHUB_OUTPUT: trial === 'missing output' ? '' : path,
          },
        },
      );
      assert.equal(cli.status, result === 'success' ? 0 : 1, cli.stderr);
      const checked =
        grant && !grant[3] && ['granted', 'unproven'].includes(grant[1]!) ? 'checked policy\n' : '';
      assert.equal(cli.stdout, checked + (grant && result === 'success' ? 'GET\nPOST\n' : ''));
      assert.equal(cli.stderr, result === 'success' ? '' : result + '\n');
      assert.equal(readFileSync(path, 'utf8'), output ? output + '\n' : '');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
