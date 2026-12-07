import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { After, Then, When } from '@cucumber/cucumber';
import { specPlanningConfig } from '@architect-os/contracts';
import type { parseStepPolicy } from '@architect-os/sandbox';
import { runPlanCommand } from '../../src/draft.js';
import { runFeatureRequest } from '../../src/feature-request.js';
import { loadModelPreset } from '../../src/infrastructure/model-preset.js';

interface Evidence {
  root: string;
  request: string;
  policy: string;
  result: number;
  stdout: string;
  stderr: string;
  observed?: ReturnType<typeof parseStepPolicy>;
  occupied?: string;
}
const intake = new WeakMap<object, Evidence>();
const result = new WeakMap<object, { code: number; err: string }>();
const feature = 'Render Unicode accents: épreuve';
const account = { account: 'fixture', billing: 'subscription', quota: 17 };
const pin = 'f'.repeat(64);

After(function () {
  const evidence = intake.get(this);
  if (evidence) rmSync(evidence.root, { recursive: true, force: true });
});

When('Plan feature intake is invoked with {string}', function (variant: string) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'aos-intake-'));
  const request = join(root, 'request.json');
  const policy = join(root, 'policy.json');
  const descriptor = {
    input: {
      bundle_sha256: pin,
      feature_description: feature,
      plan_step: 'check-heading',
      prd_context: variant === 'invalid context' ? 'unknown' : 'bug',
      request_size: 'tiny',
      verdict_cap: 20,
      session_limit_seconds: 30,
      drafter: account,
      reviewer: account,
    },
    buildLimit: 31,
    reviewLimit: variant === 'invalid limits' ? 10000 : 32,
  };
  const args = [
    'node',
    'plan',
    'feature-request',
    variant === 'fast' ? 'fast' : 'normal',
    request,
    policy,
    '',
    JSON.stringify(descriptor),
  ];
  const state: Evidence = { root, request, policy, result: -1, stdout: '', stderr: '' };
  intake.set(this, state);
  switch (variant) {
    case 'extra argument':
      args.push('extra');
      break;
    case 'missing request':
      args[4] = '';
      break;
    case 'missing policy':
      args[5] = '';
      break;
    case 'missing preset':
      delete args[6];
      break;
    case 'empty description':
      args[7] = '';
      break;
    case 'invalid mode':
      args[3] = 'nonsense';
      break;
    case 'invalid JSON':
      args[7] = '{not JSON';
      break;
    case 'relative request':
      args[4] = './request.json';
      break;
    case 'relative policy':
      args[5] = './policy.json';
      break;
    case 'dirty request path':
      args[4] = `${root}/./request.json`;
      break;
    case 'dirty policy path':
      args[5] = `${root}/./policy.json`;
      break;
    case 'different parents':
      mkdirSync(join(root, 'other'));
      args[5] = join(root, 'other/policy.json');
      break;
    case 'checkout directory':
      mkdirSync(join(root, '.git'));
      break;
    case 'public directory':
      chmodSync(root, 0o755);
      break;
    case 'linked directory': {
      mkdirSync(join(root, 'real'), { mode: 0o700 });
      symlinkSync(join(root, 'real'), join(root, 'link'));
      args[4] = join(root, 'link/request.json');
      args[5] = join(root, 'link/policy.json');
      break;
    }
    case 'identical paths':
      args[5] = request;
      break;
    case 'occupied request':
      state.occupied = request;
      break;
    case 'occupied policy':
      state.occupied = policy;
      break;
    case 'relative preset':
      args[6] = 'models.json';
      break;
    case 'no preset file':
      args[6] = join(root, 'absent.json');
      break;
    case 'custom normal':
    case 'uppercase preset':
    case 'extra preset key': {
      const preset = loadModelPreset();
      args[6] = join(root, 'models.json');
      if (variant === 'uppercase preset') preset.planning.drafter.model = 'Uppercase';
      if (variant === 'custom normal') preset.planning.drafter.model = 'claude-local-drafter';
      writeFileSync(
        args[6],
        JSON.stringify({ ...preset, ...(variant === 'extra preset key' ? { note: 'informational' } : {}) }),
      );
      break;
    }
  }
  if (state.occupied) writeFileSync(state.occupied, 'maintain incumbent\n');
  state.result = runFeatureRequest(
    {
      argv: args,
      stdout: { write: (s: string) => (state.stdout += s) },
      stderr: { write: (s: string) => (state.stderr += s) },
    },
    (step) => {
      state.observed = step;
      if (variant === 'fast') {
        assert.equal(step.build.model, 'claude-haiku-5-5');
        throw Error('ADMIT_SPECIMENS_NOT_HELD');
      }
      if (variant === 'route read error') throw Error('unreadable');
      if (variant === 'prefixed route error') throw Error('internal text ADMIT_SPECIMENS_NOT_HELD');
      if (variant === 'suffixed route error') throw Error('ADMIT_SPECIMENS_NOT_HELD internal text');
      if (variant === 'route value error') throw 'unreadable';
    },
  );
});

Then('Plan feature intake produces the normal binding in new private files', function () {
  const state = intake.get(this)!;
  assert.equal(state.result, 0, state.stderr);
  assert.equal(state.stderr, '');
  for (const name of [state.request, state.policy]) {
    assert.equal(lstatSync(name).mode & 0o777, 0o600);
    assert.match(readFileSync(name, 'utf8'), /^\{\n  "/u);
    assert.match(readFileSync(name, 'utf8'), /\n$/u);
  }
  const request = specPlanningConfig.parse(JSON.parse(readFileSync(state.request, 'utf8')));
  const preset = loadModelPreset(
    existsSync(join(state.root, 'models.json')) ? join(state.root, 'models.json') : undefined,
  );
  assert.deepEqual(request, {
    bundle_sha256: pin,
    feature_description: feature,
    plan_step: 'check-heading',
    prd_context: 'bug',
    request_size: 'tiny',
    verdict_cap: 20,
    session_limit_seconds: 30,
    drafter: { ...account, route: preset.planning.drafter },
    reviewer: { ...account, route: preset.planning.reviewer },
  });
  const step = {
    build: { ...preset.execution.build, limitSeconds: 31 },
    scouts: [],
    checks: [],
    reviews: [{ name: 'acceptance', ...preset.execution.review, limitSeconds: 32 }],
    parallel: 2,
  };
  assert.deepEqual(state.observed, step);
  assert.deepEqual(JSON.parse(readFileSync(state.policy, 'utf8')), { step, scout_questions: {} });
  assert.deepEqual(JSON.parse(state.stdout), {
    status: 'prepared',
    request: state.request,
    policy: state.policy,
    models: {
      drafter: preset.planning.drafter.model,
      plan_reviewer: preset.planning.reviewer.model,
      build: preset.execution.build.model,
      review: preset.execution.review.model,
    },
  });
});

Then('Plan feature intake refuses with {string} and no files of its own', function (code: string) {
  const state = intake.get(this)!;
  assert.equal(state.result, 2);
  assert.equal(state.stdout, '');
  assert.equal(state.stderr, `architect-os plan feature-request: ${code}\n`);
  for (const name of [
    state.request,
    state.policy,
    join(state.root, 'real/request.json'),
    join(state.root, 'real/policy.json'),
    join(state.root, 'other/policy.json'),
  ]) {
    if (name === state.occupied) assert.equal(readFileSync(name, 'utf8'), 'maintain incumbent\n');
    else assert.equal(existsSync(name), false);
  }
});

When('the Plan command receives feature-request without arguments', async function () {
  let err = '';
  const code = await runPlanCommand({
    argv: ['node', 'plan', 'feature-request'],
    env: {},
    stdout: { write: () => assert.fail('unexpected stdout') },
    stderr: { write: (text) => (err += text) },
  });
  result.set(this, { code, err });
});

Then('the Plan command returns a feature-request usage refusal', function () {
  assert.deepEqual(result.get(this), {
    code: 2,
    err: 'architect-os plan feature-request: FEATURE_REQUEST_USAGE\n',
  });
});

When('the Plan command receives summary without arguments', async function () {
  let err = '';
  const code = await runPlanCommand({
    argv: ['node', 'plan', 'summary'],
    env: {},
    stdout: { write: () => assert.fail('unexpected stdout') },
    stderr: { write: (text) => (err += text) },
  });
  result.set(this, { code, err });
});

Then('the Plan command returns the established summary usage refusal', function () {
  assert.equal(result.get(this)?.code, 2);
  assert.match(result.get(this)?.err ?? '', /architect-os plan: usage: plan prepare.*plan summary/u);
});
