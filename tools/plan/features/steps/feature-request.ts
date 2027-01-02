import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs, {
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
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from 'node:test';
import { After, Then, When } from '@cucumber/cucumber';
import { codexModels, specPlanningConfig } from '@architect-os/contracts';
import type { parseStepPolicy } from '@architect-os/sandbox';
import { runPlanCommand } from '../../src/draft.js';
import { preflightFeature, runFeatureRequest } from '../../src/feature-request.js';
import { scenarioLauncher } from '../../../../packages/sandbox/features/launcher-fixture.js';
import { loadModelPreset } from '../../src/infrastructure/model-preset.js';
import { loadIntentForm } from '../../src/infrastructure/forms.js';

const [ASTRA, SOL] = codexModels;

/** What an intent of more than a mebibyte ends with. */
const LONG_END = '\n' + 'x'.repeat(1024 * 1024);

interface Evidence {
  root: string;
  request: string;
  policy: string;
  result: number;
  stdout: string;
  stderr: string;
  observed?: ReturnType<typeof parseStepPolicy>;
  /** The checks the target declares, which the policy must hold as they are written. */
  checks?: unknown[];
  occupied?: string;
  intent?: boolean;
  /** The committed target of the scenario's launcher checkout, when the variant reads one. */
  launcherTarget?: string;
  /** What was done with the intent's own descriptors, when the variant watches them. */
  watched?: { opens: unknown[][]; descriptors: number[]; closed: number[]; bytes: number };
}
const intake = new WeakMap<object, Evidence>();
const result = new WeakMap<object, { code: number; err: string }>();
const feature = 'Render Unicode accents: épreuve';
/** The account the descriptor names: no billing, which the host derives from its Claude mode (journal 283). */
const account = { account: 'fixture', quota: 17 };
/** The Claude mode of the host per scenario: `ARCHITECT_OS_CLAUDE_AUTH`, as `hostBilling` reads it. */
const claudeMode = new WeakMap<object, Record<string, string>>();
const CLAUDE_MODES: Record<string, Record<string, string>> = {
  unset: {},
  oauth: { ARCHITECT_OS_CLAUDE_AUTH: 'oauth' },
  'api-key': { ARCHITECT_OS_CLAUDE_AUTH: 'api-key' },
};
const pin = 'f'.repeat(64);
/** The requester's acceptance check, declared by the target (docs/design/journal/280.md). */
const TEST_CHECK = { name: 'test', command: ['cargo', 'test', '--locked'], limitSeconds: 1200 };
/** A target description read on the host; its checks are set per variant. */
const TARGET = {
  description: 'A fixture target.',
  repository: 'example-owner/example-repository',
  remote: 'origin',
  destination: 'main',
  workPrefix: 'aos/',
  pullRequestTitle: 'Step ${name}',
  trialPrefix: 'aos-trial/',
  requires: { step: { outcome: 'passed', checks: 'none' }, gate: 'none', ci: 'none' },
  appendOnly: [],
};
const INTENT = [
  '# Intent: Readable heading',
  'Author: fixture',
  'Status: ready',
  '## Problem',
  'The heading is unreadable.',
  '## Proposed outcome',
  'The heading reads well.',
  '## Affected users and systems',
  'Readers.',
  '## Constraints',
  'No new dependency.',
].join('\n');
const CANONICAL = [
  '# Intent: Readable heading',
  '',
  'Author: fixture',
  'Status: ready',
  '',
  '## Problem',
  '',
  'The heading is unreadable.',
  '',
  '## Proposed outcome',
  '',
  'The heading reads well.',
  '',
  '## Affected users and systems',
  '',
  'Readers.',
  '',
  '## Constraints',
  '',
  'No new dependency.',
].join('\n');

After(function () {
  const evidence = intake.get(this);
  if (evidence) rmSync(evidence.root, { recursive: true, force: true });
});

When(
  'Plan feature intake is invoked with {string} under the Claude mode {string}',
  function (this: object, variant: string, mode: string) {
    const env = CLAUDE_MODES[mode];
    assert.ok(env, `unknown Claude mode: ${mode}`);
    claudeMode.set(this, env);
    return intakeWith.call(this, variant);
  },
);

Then('every account of the written request is billed {string}', function (billing: string) {
  const state = intake.get(this)!;
  assert.equal(state.result, 0, state.stderr);
  const request = JSON.parse(readFileSync(state.request, 'utf8'));
  for (const role of ['drafter', 'reviewer', 'panel_reviewer'])
    assert.equal(request[role].billing, billing, role);
});

When('Plan feature intake is invoked with {string}', intakeWith);

Then('the prepared subscription request and Step use only OpenAI', function () {
  const state = intake.get(this)!;
  assert.equal(state.result, 0, state.stderr);
  const config = specPlanningConfig.parse(JSON.parse(readFileSync(state.request, 'utf8')));
  assert.match(config.feature_description, /^Provider: openai$/m);
  for (const role of [config.drafter, config.reviewer, config.panel_reviewer!]) {
    assert.equal(role.route.provider, 'openai');
    assert.equal(role.account, 'openai-subscription');
    assert.equal(role.billing, 'subscription');
  }
  const { step } = JSON.parse(readFileSync(state.policy, 'utf8'));
  assert.ok(state.observed);
  assert.deepEqual(step, state.observed);
  assert.equal(step.build.provider, 'openai');
  assert.equal(step.build.model, ASTRA);
  assert.equal(step.reviews[0]?.provider, 'openai');
  assert.equal(step.reviews[0]?.model, SOL);
});

function intakeWith(this: object, variant: string) {
  const env =
    variant === 'unknown Claude mode' ? { ARCHITECT_OS_CLAUDE_AUTH: 'magic' } : (claudeMode.get(this) ?? {});
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'aos-intake-'));
  const request = join(root, 'request.json');
  const policy = join(root, 'policy.json');
  const descriptor: { input: Record<string, unknown>; intent?: unknown } & Record<string, unknown> = {
    input: {
      bundle_sha256: pin,
      feature_description: feature,
      plan_step: 'check-heading',
      prd_context: variant === 'invalid context' ? 'unknown' : 'bug',
      request_size: 'tiny',
      drafter: variant === 'billing in the descriptor' ? { ...account, billing: 'subscription' } : account,
      reviewer: account,
    },
    buildLimit: 31,
    reviewLimit: variant === 'invalid limits' ? 10000 : 32,
    target: join(root, 'target.json'),
    worktree: join(root, 'worktree'),
  };
  mkdirSync(join(root, 'worktree'));
  const targetChecks: Record<string, unknown> = {
    'declared check': [TEST_CHECK],
    'undeclared check': ['test'],
    'undeclared checks around a declared one': ['lint', TEST_CHECK, 'types'],
    'no check': 'none',
  };
  // The launcher's own target, committed in a launcher checkout of the scenario's own: as this repository writes it, or
  // with no check of the Step and its gate alone (journal §280). The tree the scenario runs in is no launcher checkout in
  // the copy of the mutation tool (§286).
  const launchers: Record<string, () => ReturnType<typeof scenarioLauncher>> = {
    'launcher target': () => scenarioLauncher(root),
    'gated launcher target': () =>
      scenarioLauncher(root, (target) => {
        target.requires.step.checks = 'none';
      }),
  };
  const launcher = launchers[variant]?.();
  if (launcher) descriptor.target = launcher.target;
  writeFileSync(
    join(root, 'target.json'),
    JSON.stringify({
      ...TARGET,
      requires: {
        ...TARGET.requires,
        step: { outcome: 'passed', checks: targetChecks[variant] ?? [TEST_CHECK] },
      },
    }),
  );
  const intentPath = join(root, 'intent.md');
  if (variant.includes('intent')) {
    descriptor.intent = intentPath;
    delete descriptor.input['feature_description'];
    writeFileSync(intentPath, INTENT);
  }
  switch (variant) {
    case 'no size':
      delete descriptor.input['request_size'];
      break;
    case 'no target':
      delete descriptor['target'];
      delete descriptor['worktree'];
      break;
    case 'worktree alone':
      delete descriptor['target'];
      break;
    case 'target alone':
      delete descriptor['worktree'];
      break;
    case 'invalid target':
      descriptor['target'] = join(root, 'absent.json');
      descriptor['worktree'] = root;
      break;
    case 'supplied policy':
      descriptor.input['policy_source'] = {
        path: '/private/fixture',
        worktree: '/path',
        proof: { target_sha256: pin, commit: 'a'.repeat(40), skills: [{ name: 'iso', sha256: pin }] },
      };
      break;
    case 'intent with supplied source':
      descriptor.input['intent_source'] = { path: intentPath, source_sha256: 'a'.repeat(64) };
      break;
    case 'intent without Problem':
      writeFileSync(intentPath, INTENT.replace('## Problem\nThe heading is unreadable.\n', ''));
      break;
    case 'intent and description':
      descriptor.input['feature_description'] = feature;
      break;
    case 'relative intent':
      descriptor.intent = 'intent.md';
      break;
    case 'intent without input':
      delete (descriptor as Partial<typeof descriptor>).input;
      break;
    case 'numeric intent':
      descriptor.intent = 7;
      break;
    case 'linked intent':
      symlinkSync(intentPath, join(root, 'linked.md'));
      descriptor.intent = join(root, 'linked.md');
      break;
    case 'intent directory':
      // A directory inside the private one: the parent of the named path is private, the path is no file.
      mkdirSync(join(root, 'drafts'), { mode: 0o700 });
      descriptor.intent = join(root, 'drafts');
      break;
    case 'intent in a public directory':
    case 'intent in a group-readable directory':
    case 'intent in a directory others can enter':
    case 'intent inside a checkout': {
      // The intent alone moves to its own directory; the request and the policy stay in the private one.
      const drafts = join(root, 'drafts');
      mkdirSync(drafts, { mode: 0o700 });
      const modes: Record<string, number> = {
        'intent in a public directory': 0o755,
        'intent in a group-readable directory': 0o750,
        'intent in a directory others can enter': 0o701,
        'intent inside a checkout': 0o700,
      };
      chmodSync(drafts, modes[variant]!);
      if (variant === 'intent inside a checkout') mkdirSync(join(drafts, '.git'));
      writeFileSync(join(drafts, 'intent.md'), INTENT);
      descriptor.intent = join(drafts, 'intent.md');
      break;
    }
    case 'intent in a missing directory':
      descriptor.intent = join(root, 'absent', 'intent.md');
      break;
    case 'intent in a linked directory':
      symlinkSync(root, join(root, 'drafts'));
      descriptor.intent = join(root, 'drafts', 'intent.md');
      break;
    case 'intent of a mebibyte':
      writeFileSync(intentPath, INTENT + LONG_END);
      break;
    case 'intent in ill-formed UTF-8':
      writeFileSync(intentPath, Buffer.concat([Buffer.from(INTENT), Buffer.from([0xff])]));
      break;
  }
  let presetPath = '';
  if (variant === 'explicit unknown provider') descriptor['provider'] = 'google';
  if (variant === 'openai feature') descriptor['provider'] = 'openai';
  if (variant === 'claimed Claude intent') {
    descriptor['provider'] = 'anthropic';
    writeFileSync(intentPath, INTENT.replace('Status: ready', 'Status: ready\nProvider: openai'));
  }
  if (variant.startsWith('openai intent')) {
    if (!variant.startsWith('openai intent missing provider'))
      writeFileSync(intentPath, INTENT.replace('Status: ready', 'Status: ready\nProvider: openai'));
    const subscription = { ...account, account: 'openai-subscription' };
    descriptor.input['drafter'] = variant === 'openai intent wrong account' ? account : subscription;
    descriptor.input['reviewer'] = variant === 'openai intent wrong reviewer' ? account : subscription;
    if (variant === 'openai intent no drafter') delete descriptor.input['drafter'];
    if (variant === 'openai intent no reviewer') delete descriptor.input['reviewer'];
    descriptor['provider'] = variant === 'openai intent with Claude descriptor' ? 'anthropic' : 'openai';
    if (variant.endsWith('implicit preset')) delete descriptor['provider'];
    if (variant.startsWith('openai intent absent ')) delete descriptor.intent;
    if (variant !== 'openai intent with Claude preset') {
      const original = loadModelPreset();
      const planning = (model: string) => ({ provider: 'openai', model });
      const build = { ...planning(ASTRA), effort: 'medium' };
      const review = { ...planning(SOL), effort: 'high' };
      presetPath = join(root, 'models.json');
      writeFileSync(
        presetPath,
        JSON.stringify({
          version: 1,
          planning: {
            drafter: planning('fixture-drafter'),
            reviewer: planning('fixture-reviewer'),
            panel_reviewer:
              variant === 'openai intent with mixed panel'
                ? original.planning.panel_reviewer
                : planning('fixture-panel'),
          },
          execution: {
            build: variant === 'openai intent with mixed build' ? original.execution.build : build,
            build_fast: build,
            review:
              variant === 'openai intent with mixed review' ||
              variant === 'openai intent absent mixed implicit preset'
                ? original.execution.review
                : review,
          },
        }),
      );
    }
  }
  const args = [
    'node',
    'plan',
    'feature-request',
    variant === 'fast' ? 'fast' : 'normal',
    request,
    policy,
    presetPath,
    variant === 'null descriptor' ? 'null' : JSON.stringify(descriptor),
  ];
  const state: Evidence = { root, request, policy, result: -1, stdout: '', stderr: '' };
  state.checks = [TEST_CHECK];
  state.intent = variant === 'intent';
  if (launcher) state.launcherTarget = launcher.target;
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
  const watched = variant === 'intent of a mebibyte' ? watchIntent(intentPath) : undefined;
  try {
    state.result = intakeRun();
  } finally {
    if (watched) state.watched = watched();
  }
  function intakeRun() {
    return runFeatureRequest(
      {
        argv: args,
        env,
        stdout: { write: (s: string) => (state.stdout += s) },
        stderr: { write: (s: string) => (state.stderr += s) },
      },
      variant === 'openai intent without runtime'
        ? undefined
        : (step) => {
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
      variant === 'intent with an unreadable form'
        ? () => loadIntentForm(join(root, 'absent.json'))
        : undefined,
      launcher?.launcherTarget,
    );
  }
}

Then('the local route checks the host before evidence for every OpenAI role and no other', function () {
  const { observed: step, root } = intake.get(this)!;
  assert.ok(step);
  const review = step.reviews[0]!;
  const author = { ...step.build, provider: 'openai' as const, model: ASTRA, effort: 'medium' as const };
  const reviewer = { ...review, provider: 'openai' as const, model: SOL, effort: 'medium' as const };
  for (const [build, reviews, expected] of [
    [step.build, [review], ['evidence']],
    [author, [review], ['host', 'evidence']],
    [step.build, [review, { ...reviewer, name: 'independent' }], ['host', 'evidence']],
    [author, [reviewer], ['host', 'evidence']],
  ] as const) {
    const requested = { ...step, build, reviews: [...reviews] };
    const calls: string[] = [];
    preflightFeature(
      requested,
      root,
      (given) => {
        assert.equal(given, requested);
        calls.push('evidence');
      },
      (runtime) => {
        assert.equal(runtime, root);
        calls.push('host');
      },
    );
    assert.deepEqual(calls, expected);
  }
});

/**
 * Counts what the host does with the descriptors it opens on the intent: the open flags, the bytes any read returns
 * from them (`readSync` or a whole-file `readFileSync`), and their closing. Returns the function that stops watching.
 */
function watchIntent(intentPath: string) {
  const seen = { opens: [] as unknown[][], descriptors: [] as number[], closed: [] as number[], bytes: 0 };
  const [open, read, readWhole, close] = [fs.openSync, fs.readSync, fs.readFileSync, fs.closeSync];
  // Once closed, the number of a descriptor is given to other files.
  const ours = (fd: unknown) =>
    typeof fd === 'number' && seen.descriptors.includes(fd) && !seen.closed.includes(fd);
  const methods = [
    mock.method(fs, 'openSync', (...args: Parameters<typeof fs.openSync>) => {
      const fd = open(...args);
      if (args[0] === intentPath) {
        seen.opens.push(args);
        seen.descriptors.push(fd);
      }
      return fd;
    }),
    mock.method(fs, 'readSync', (...args: Parameters<typeof fs.readSync>) => {
      const count = (read as (...a: Parameters<typeof fs.readSync>) => number)(...args);
      if (ours(args[0])) seen.bytes += count;
      return count;
    }),
    mock.method(fs, 'readFileSync', (...args: Parameters<typeof fs.readFileSync>) => {
      const value = (readWhole as (...a: Parameters<typeof fs.readFileSync>) => Buffer | string)(...args);
      if (ours(args[0])) seen.bytes += Buffer.byteLength(value);
      return value;
    }),
    mock.method(fs, 'closeSync', (fd: number) => {
      if (ours(fd)) seen.closed.push(fd);
      close(fd);
    }),
  ];
  syncBuiltinESMExports();
  return () => {
    for (const method of methods) method.mock.restore();
    syncBuiltinESMExports();
    return seen;
  };
}

Then(
  'Plan feature intake read the intent once, through one descriptor opened without following a link or waiting, then closed',
  function () {
    const { watched } = intake.get(this)!;
    assert.deepEqual(watched!.opens, [
      [
        join(intake.get(this)!.root, 'intent.md'),
        fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
      ],
    ]);
    assert.deepEqual(watched!.closed, watched!.descriptors);
    assert.equal(watched!.bytes, Buffer.byteLength(INTENT + LONG_END));
  },
);

/** The checks of the policy the intake wrote, whose request names the launcher's own target as its source. */
function launcherChecks(state: Evidence): unknown {
  assert.equal(state.result, 0, state.stderr);
  const request = specPlanningConfig.parse(JSON.parse(readFileSync(state.request, 'utf8')));
  assert.equal(request.policy_source?.path, state.launcherTarget);
  return JSON.parse(readFileSync(state.policy, 'utf8')).step.checks;
}

Then("Plan feature intake writes a policy without a check, read from the launcher's own target", function () {
  assert.deepEqual(launcherChecks(intake.get(this)!), []);
});

Then(
  "Plan feature intake writes a policy with the checks of the committed target, read from the launcher's own",
  function () {
    const state = intake.get(this)!;
    const committed = JSON.parse(readFileSync(state.launcherTarget!, 'utf8')).requires.step.checks;
    assert.notEqual(committed.length, 0);
    assert.deepEqual(launcherChecks(state), committed);
  },
);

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
  // The target is read once, before any model: its digest and its declared skills, here none.
  const target = join(state.root, 'target.json');
  assert.deepEqual(request.policy_source, {
    path: target,
    worktree: join(state.root, 'worktree'),
    proof: { target_sha256: createHash('sha256').update(readFileSync(target)).digest('hex'), skills: 'none' },
  });
  delete request.policy_source;
  if (state.intent) {
    const path = join(state.root, 'intent.md');
    assert.deepEqual(request.intent_source, {
      path,
      source_sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
    });
    delete request.intent_source;
    assert.equal(request.feature_description, CANONICAL);
    request.feature_description = feature;
  }
  const preset = loadModelPreset(
    existsSync(join(state.root, 'models.json')) ? join(state.root, 'models.json') : undefined,
  );
  assert.deepEqual(request, {
    bundle_sha256: pin,
    feature_description: feature,
    plan_step: 'check-heading',
    prd_context: 'bug',
    request_size: 'tiny',
    drafter: { ...account, billing: 'subscription', route: preset.planning.drafter },
    reviewer: { ...account, billing: 'subscription', route: preset.planning.reviewer },
    panel_reviewer: { ...account, billing: 'subscription', route: preset.planning.panel_reviewer },
  });
  const step = {
    build: { ...preset.execution.build, limitSeconds: 31 },
    scouts: [],
    checks: state.checks,
    reviews: [{ name: 'acceptance', ...preset.execution.review, limitSeconds: 32 }],
    parallel: 2,
  };
  assert.deepEqual(state.observed, step);
  assert.deepEqual(JSON.parse(readFileSync(state.policy, 'utf8')), { step, scout_questions: {} });
  assert.deepEqual(JSON.parse(state.stdout), {
    status: 'prepared',
    request: state.request,
    policy: state.policy,
    billing: 'subscription',
    models: {
      drafter: preset.planning.drafter.model,
      plan_reviewer: preset.planning.reviewer.model,
      plan_panel_reviewer: preset.planning.panel_reviewer.model,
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

Then('Plan feature intake gives Spec the whole of the intent', function () {
  const state = intake.get(this)!;
  assert.equal(state.result, 0, state.stderr);
  const request = specPlanningConfig.parse(JSON.parse(readFileSync(state.request, 'utf8')));
  assert.equal(request.feature_description, CANONICAL + LONG_END);
});
