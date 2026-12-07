import assert from 'node:assert/strict';
import { mock } from 'node:test';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { After } from '@cucumber/cucumber';
import { parse } from 'yaml';
import { z } from 'zod';
import { specPlanningConfig } from '@architect-os/contracts';
import { main as runDelivery } from '../../plugins/architect-os/lib/deliver.mjs';
import { parseStepPolicy } from '@architect-os/sandbox';
import { Given, ROOT, Then, When, stored } from './helpers.js';

const PINNED_BUNDLE_SHA256 = 'c'.repeat(64);

const PluginSkillSchema = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9-]*$/),
  description: z.string().min(1),
  'disable-model-invocation': z.literal(true),
  'argument-hint': z.string().min(1).optional(),
});

function parsePluginSkillFrontmatter(text: string): z.infer<typeof PluginSkillSchema> {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  assert.ok(match !== null && (match[2] ?? '').trim().length > 0, 'skill must have frontmatter and body');
  return PluginSkillSchema.parse(parse(match[1] ?? ''));
}

interface DeliverRunResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface DeliverWorkspace {
  readonly root: string;
  readonly launcher: string;
  readonly symlinkLauncher: string;
  readonly worktree: string;
  readonly runtimeRoot: string;
  readonly specRoot: string;
  readonly staging: string;
  readonly target: string;
  readonly defineFile: string;
  readonly planFile: string;
  readonly policyFile: string;
  readonly decisionFile: string;
  readonly requestOut: string;
  readonly policyOut: string;
  readonly stepFolder: string;
  readonly receiptFile: string;
  readonly logFile: string;
  readonly bundleSha256: string;
}

const cleanupDirs: string[] = [];

After(function () {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function writeStubAos(launcherDir: string, logFile: string, mode: string): void {
  const script = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const logFile = ${JSON.stringify(logFile)};
const mode = ${JSON.stringify(mode)};
fs.appendFileSync(logFile, JSON.stringify({
  cwd: process.cwd(),
  args,
  receipt: process.env.ARCHITECT_OS_STEP_EVIDENCE ?? null,
}) + '\\n');

// Expected form: -- npm --prefix <launcher> run --silent <script> -- <rest...>
const dashIdx = args.indexOf('--');
const afterDash = dashIdx >= 0 ? args.slice(dashIdx + 1) : args;
const runIdx = afterDash.indexOf('run');
const afterRun = runIdx >= 0 ? afterDash.slice(runIdx + 1) : afterDash;
const filtered = afterRun[0] === '--silent' ? afterRun.slice(1) : afterRun;
const scriptName = filtered[0];
const subDash = filtered.indexOf('--');
const subArgs = subDash >= 0 ? filtered.slice(subDash + 1) : [];

if (scriptName === 'plan:spec') {
  process.stdout.write(JSON.stringify({ status: 'reviewed', define: '/tmp/d.json', reviewed_plan: '/tmp/p.json' }) + '\\n');
  process.exit(0);
}
if (scriptName === 'plan') {
  if (subArgs[0] === 'feature-request') {
    const [, mode, request, policy, presetPath, descriptor] = subArgs;
    if (presetPath) {
      process.stderr.write('architect-os plan feature-request: MODEL_PRESET_INVALID\\n');
      process.exit(2);
    }
    if (mode === 'fast') {
      process.stderr.write('architect-os plan feature-request: ADMIT_SPECIMENS_NOT_HELD\\n');
      process.exit(2);
    }
    const { input, buildLimit, reviewLimit } = JSON.parse(descriptor);
    const models = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tools/plan/models.json'), 'utf8'));
    fs.writeFileSync(request, JSON.stringify({
      ...input, drafter: {...input.drafter, route: models.planning.drafter},
      reviewer: {...input.reviewer, route: models.planning.reviewer},
    }));
    fs.writeFileSync(policy, JSON.stringify({step: {
      build: {...models.execution.build, limitSeconds: buildLimit},
      reviews: [{name:'correctness', ...models.execution.review, limitSeconds: reviewLimit}],
    }, scout_questions: {}}));
    process.stdout.write(JSON.stringify({status:'prepared', request, policy}) + '\\n');
    process.exit(0);
  }
  if (subArgs[0] === 'summary') {
    process.stdout.write('# Plan Summary\\n\\nHuman readable summary.\\n');
    process.exit(0);
  }
  if (subArgs[0] === 'approve') {
    process.stderr.write('Approved: decision saved.\\n');
    process.exit(0);
  }
  if (subArgs[0] === 'materialize') {
    process.stdout.write(JSON.stringify({ status: 'materialized', folder: subArgs[5] }) + '\\n');
    process.exit(0);
  }
}
if (scriptName === 'admit') {
  if (subArgs[0] === 'proof') {
    if (mode === 'admit-proof-refuse') {
      process.stderr.write('architect-os admit: ADMIT_SPECIMENS_DISAGREE\\n');
      process.exit(2);
    }
    process.stdout.write(JSON.stringify({ version: 1, specimens: { build: 'ok' } }) + '\\n');
    process.exit(0);
  }
  if (subArgs[0] === 'next') {
    const nextFolder = subArgs[4];
    const nextStep = path.basename(nextFolder);
    const nextReceipt = path.join(path.dirname(subArgs[1]), nextStep + '.receipt.json');
    fs.writeFileSync(nextReceipt, JSON.stringify({ step: nextStep }));
    process.stdout.write(JSON.stringify({
      status: 'issued',
      step: nextStep,
      path: nextReceipt,
      approved_sha256: 'b'.repeat(64),
    }) + '\\n');
    process.exit(0);
  }
  // Normal admit: verify specimens file exists and is valid JSON
  const specimensPath = subArgs[4];
  const parsed = JSON.parse(fs.readFileSync(specimensPath, 'utf8'));
  if (!parsed || parsed.version !== 1) {
    process.stderr.write('architect-os admit: ADMIT_SPECIMENS_REQUIRED\\n');
    process.exit(2);
  }
  process.stdout.write(JSON.stringify({
    status: 'issued',
    step: path.basename(subArgs[5]),
    path: '/tmp/issued-receipt.json',
    approved_sha256: 'a'.repeat(64),
  }) + '\\n');
  process.exit(0);
}
if (scriptName === 'step') {
  if (mode === 'step-refuse-2') {
    process.stderr.write('architect-os step: STEP_ADMISSION_INVALID\\n');
    process.exit(2);
  }
  const folder = subArgs[0];
  const stepName = path.basename(folder);
  const recordRel = 'steps/' + stepName + '/record.json';
  const recordAbs = path.join(process.cwd(), recordRel);
  fs.mkdirSync(path.dirname(recordAbs), { recursive: true });
  const runId = mode === 'unsafe-kept-run' ? '../escape' : 'run-stub-01';
  if (mode === 'unsafe-kept-run') {
    fs.writeFileSync(recordAbs, JSON.stringify({ outcome: 'refused', kept: { run: runId, files: {} } }));
    process.stdout.write(JSON.stringify({
      outcome: 'refused',
      record: recordRel,
      commit: '1'.repeat(40),
      costUsd: 0.12,
    }) + '\\n');
    process.exit(1);
  }
  const retainedDir = path.join(process.env.ARCHITECT_OS_RUNTIME_ROOT, 'state', 'steps', runId, stepName);
  fs.mkdirSync(retainedDir, { recursive: true });
  if (mode.startsWith('relaunch-pass-2') && !stepName.endsWith('-p2')) {
    fs.writeFileSync(recordAbs, JSON.stringify({ outcome: 'refused', kept: { run: runId, files: {} } }));
    process.stdout.write(JSON.stringify({
      outcome: 'refused',
      record: recordRel,
      commit: '1'.repeat(40),
      costUsd: mode === 'relaunch-pass-2-unknown' ? null : 0.12,
    }) + '\\n');
    process.exit(1);
  }
  if (mode === 'relaunch-exhausted') {
    fs.writeFileSync(recordAbs, JSON.stringify({ outcome: 'refused', kept: { run: runId, files: {} } }));
    process.stdout.write(JSON.stringify({
      outcome: 'refused',
      record: recordRel,
      commit: '1'.repeat(40),
      costUsd: 0.25,
    }) + '\\n');
    process.exit(1);
  }
  fs.writeFileSync(recordAbs, JSON.stringify({ outcome: 'passed', kept: { run: runId, files: {} } }));
  process.stdout.write(JSON.stringify({
    outcome: mode === 'step-unexpected' ? 'unknown' : 'passed',
    record: mode === 'step-wrong-record' ? 'steps/other/record.json' : recordRel,
    commit: mode === 'step-wrong-commit' ? 'present' : '2'.repeat(40),
    costUsd: mode === 'step-zero' ? 0 : mode === 'step-unknown-cost' ? null : mode === 'step-negative-cost' ? -1 : 0.34,
  }) + '\\n');
  process.exit(0);
}
if (scriptName === 'step:next') {
  if (mode === 'relaunch-exhausted') {
    process.stderr.write('architect-os step:next: STEP_NEXT_PASSES_EXHAUSTED\\n');
    process.exit(2);
  }
  const nextFolder = subArgs[2];
  fs.mkdirSync(nextFolder, { recursive: true });
  process.stdout.write(JSON.stringify({
    status: 'written',
    step: path.basename(nextFolder),
    pass: mode === 'relaunch-pass-2-wrong-pass' ? 3 : 2,
    after: path.basename(subArgs[0]),
    folder: mode === 'relaunch-pass-2-wrong-folder' ? '/tmp/other' : nextFolder,
  }) + '\\n');
  process.exit(0);
}
if (scriptName === 'deliver') {
  process.stdout.write(JSON.stringify({ status: 'delivered', step: subArgs[0], pr_url: 'https://github.com/example/repo/pull/42' }) + '\\n');
  process.exit(0);
}
process.stderr.write('unknown script: ' + scriptName + '\\n');
process.exit(2);
`;
  const aosPath = join(launcherDir, 'aos');
  writeFileSync(aosPath, script, 'utf8');
  chmodSync(aosPath, 0o755);
}

function createWorkspace(mode = 'default'): DeliverWorkspace {
  const root = mkdtempSync(join(tmpdir(), 'aos-deliver-test-'));
  cleanupDirs.push(root);
  const launcher = join(root, 'launcher');
  const symlinkLauncher = join(root, 'symlink-launcher');
  const worktree = join(root, 'worktree');
  const runtimeRoot = join(root, 'runtime');
  const specRoot = join(root, 'prd-gen');
  const staging = join(root, 'staging');
  const stepFolder = join(staging, 'add-widget');
  const logFile = join(root, 'invocations.jsonl');

  mkdirSync(join(launcher, 'tools', 'plan'), { recursive: true });
  mkdirSync(symlinkLauncher, { recursive: true });
  mkdirSync(worktree, { recursive: true });
  mkdirSync(join(runtimeRoot, 'state', 'steps'), { recursive: true });
  mkdirSync(join(specRoot, 'mcp-server'), { recursive: true });
  mkdirSync(stepFolder, { recursive: true });

  copyFileSync(join(ROOT, 'tools/plan/models.json'), join(launcher, 'tools/plan/models.json'));
  writeStubAos(launcher, logFile, mode);
  symlinkSync(join(launcher, 'aos'), join(symlinkLauncher, 'aos'));

  const defineFile = join(staging, 'define.json');
  const planFile = join(staging, 'reviewed-plan.json');
  const policyFile = join(staging, 'policy.json');
  const decisionFile = join(staging, 'decision.json');
  const target = join(staging, 'target.json');
  const receiptFile = join(staging, 'add-widget.receipt.json');

  for (const file of [defineFile, planFile, policyFile, decisionFile, target, receiptFile]) {
    writeFileSync(file, '{}', 'utf8');
  }

  return {
    root,
    launcher,
    symlinkLauncher,
    worktree,
    runtimeRoot,
    specRoot,
    staging,
    target,
    defineFile,
    planFile,
    policyFile,
    decisionFile,
    requestOut: join(staging, 'request.json'),
    policyOut: join(staging, 'generated-policy.json'),
    stepFolder,
    receiptFile,
    logFile,
    bundleSha256: PINNED_BUNDLE_SHA256,
  };
}

function runDeliverBin(args: readonly string[], runtimeRoot: string): DeliverRunResult {
  const previous = process.env['ARCHITECT_OS_RUNTIME_ROOT'];
  process.env['ARCHITECT_OS_RUNTIME_ROOT'] = runtimeRoot;
  let stdout = '';
  let stderr = '';
  const out = mock.method(process.stdout, 'write', (chunk: unknown) => {
    stdout += String(chunk);
    return true;
  });
  const err = mock.method(process.stderr, 'write', (chunk: unknown) => {
    stderr += String(chunk);
    return true;
  });
  try {
    return { status: runDelivery(args), stdout, stderr };
  } finally {
    out.mock.restore();
    err.mock.restore();
    if (previous === undefined) delete process.env['ARCHITECT_OS_RUNTIME_ROOT'];
    else process.env['ARCHITECT_OS_RUNTIME_ROOT'] = previous;
  }
}

Given('the committed plugin skill {string}', function (path: string) {
  this.state['pluginSkillText'] = readFileSync(join(ROOT, path), 'utf8');
});

Then(
  'the plugin skill has valid frontmatter named {string} with manual invocation',
  function (expectedName: string) {
    const text = stored<string>(this, 'pluginSkillText');
    const parsed = parsePluginSkillFrontmatter(text);
    assert.equal(parsed.name, expectedName);
  },
);

Then('the plugin skill enforces the human-first delivery contract', function () {
  const text = stored<string>(this, 'pluginSkillText');
  assert.match(text, /architect-os-deliver/, 'skill must direct the agent to architect-os-deliver');
  assert.match(text, /raw JSON/i, 'skill must forbid showing raw JSON to the human');
  assert.match(text, /SHA-256/i, 'skill must forbid showing SHA-256 digests to the human');
  assert.match(text, /decision\.json/, 'skill must mention hiding decision.json');
  assert.match(text, /specimens\.json/, 'skill must mention hiding specimens.json');
  assert.match(text, /ARCHITECT_OS_STEP_EVIDENCE/, 'skill must mention hiding ARCHITECT_OS_STEP_EVIDENCE');
  assert.match(text, /plan-summary/, 'skill must use plan-summary for human review');
  assert.match(text, /Approve|approve/, 'skill must ask for plain human approval');
  assert.match(text, /never hash/i, 'skill must forbid self-hashing the Spec bundle');
});

Then(
  'a plugin skill copy with missing manual invocation or unknown frontmatter field is rejected',
  function () {
    const missingManual = '---\nname: deliver-feature\ndescription: Deliver a feature.\n---\n\nBody.\n';
    assert.throws(() => parsePluginSkillFrontmatter(missingManual));
    const unknownField =
      '---\nname: deliver-feature\ndescription: Deliver a feature.\ndisable-model-invocation: true\nextra_flag: 1\n---\n\nBody.\n';
    assert.throws(() => parsePluginSkillFrontmatter(unknownField));
  },
);

Given('a stubbed Architect OS deliver workspace', function () {
  this.state['deliverWs'] = createWorkspace('default');
});

Given('a stubbed Architect OS deliver workspace with a symlinked aos launcher', function () {
  this.state['deliverWs'] = createWorkspace('default');
});

Given(
  'a stubbed Architect OS deliver workspace where {string} refuses with {string}',
  function (cmd: string, _code: string) {
    assert.equal(cmd, 'admit proof');
    this.state['deliverWs'] = createWorkspace('admit-proof-refuse');
  },
);

Given('a stubbed Architect OS deliver workspace where pass 1 is refused and pass 2 passes', function () {
  this.state['deliverWs'] = createWorkspace('relaunch-pass-2');
});

Given(
  'a stubbed Architect OS deliver workspace where step:next refuses with {string}',
  function (code: string) {
    assert.equal(code, 'STEP_NEXT_PASSES_EXHAUSTED');
    this.state['deliverWs'] = createWorkspace('relaunch-exhausted');
  },
);

Given('a stubbed Architect OS deliver workspace where record.json carries a traversal kept.run', function () {
  this.state['deliverWs'] = createWorkspace('unsafe-kept-run');
});

Given('a stubbed Architect OS deliver workspace where step refuses with code 2', function () {
  this.state['deliverWs'] = createWorkspace('step-refuse-2');
});

When('architect-os-deliver runs {string} with a relative launcher path', function (subcommand: string) {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  this.state['deliverResult'] = runDeliverBin(
    [
      subcommand,
      '--launcher',
      './relative/launcher',
      '--step',
      'add-widget',
      '--feature',
      'Add widget',
      '--bundle-sha256',
      ws.bundleSha256,
      '--request-out',
      ws.requestOut,
      '--policy-out',
      ws.policyOut,
    ],
    ws.runtimeRoot,
  );
});

When('architect-os-deliver runs {string} against the symlinked launcher', function (subcommand: string) {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  this.state['deliverResult'] = runDeliverBin(
    [
      subcommand,
      '--launcher',
      ws.symlinkLauncher,
      '--define',
      ws.defineFile,
      '--plan',
      ws.planFile,
      '--policy',
      ws.policyFile,
    ],
    ws.runtimeRoot,
  );
});

When('architect-os-deliver runs {string} with default models', function (subcommand: string) {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  this.state['deliverResult'] = runDeliverBin(
    [
      subcommand,
      '--launcher',
      ws.launcher,
      '--step',
      'add-widget',
      '--feature',
      'Add widget support',
      '--bundle-sha256',
      ws.bundleSha256,
      '--request-out',
      ws.requestOut,
      '--policy-out',
      ws.policyOut,
    ],
    ws.runtimeRoot,
  );
});

When(
  'architect-os-deliver runs {string} without {string}',
  function (subcommand: string, omittedFlag: string) {
    assert.equal(omittedFlag, '--bundle-sha256');
    const ws = stored<DeliverWorkspace>(this, 'deliverWs');
    this.state['deliverResult'] = runDeliverBin(
      [
        subcommand,
        '--launcher',
        ws.launcher,
        '--step',
        'add-widget',
        '--feature',
        'Add widget support',
        '--request-out',
        ws.requestOut,
        '--policy-out',
        ws.policyOut,
      ],
      ws.runtimeRoot,
    );
  },
);

When('architect-os-deliver runs {string} with {string}', function (subcommand: string, flag: string) {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  this.state['deliverResult'] = runDeliverBin(
    [
      subcommand,
      '--launcher',
      ws.launcher,
      '--step',
      'add-widget',
      '--feature',
      'Add widget support',
      '--bundle-sha256',
      ws.bundleSha256,
      '--request-out',
      ws.requestOut,
      '--policy-out',
      ws.policyOut,
      flag,
    ],
    ws.runtimeRoot,
  );
});

When('architect-os-deliver runs {string} with a non-Anthropic model preset', function (subcommand: string) {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const badPreset = join(ws.staging, 'bad-models.json');
  writeFileSync(
    badPreset,
    JSON.stringify({
      version: 1,
      planning: {
        drafter: { provider: 'openai', model: 'gpt-6.2-astra' },
        reviewer: { provider: 'anthropic', model: 'claude-opus-5-5' },
      },
      execution: {
        build: { provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'medium' },
        build_fast: { provider: 'anthropic', model: 'claude-haiku-5-5', effort: 'medium' },
        review: { provider: 'anthropic', model: 'claude-opus-5-5', effort: 'medium' },
      },
    }),
    'utf8',
  );
  this.state['deliverResult'] = runDeliverBin(
    [
      subcommand,
      '--launcher',
      ws.launcher,
      '--step',
      'add-widget',
      '--feature',
      'Add widget support',
      '--bundle-sha256',
      ws.bundleSha256,
      '--request-out',
      ws.requestOut,
      '--policy-out',
      ws.policyOut,
      '--model-preset',
      badPreset,
    ],
    ws.runtimeRoot,
  );
});

When('architect-os-deliver runs the planning and delivery wrappers', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const answerFile = join(ws.staging, 'answer.json');
  writeFileSync(answerFile, '{}', 'utf8');
  const runs = [
    runDeliverBin(
      [
        'plan-start',
        '--launcher',
        ws.launcher,
        '--worktree',
        ws.worktree,
        '--session',
        'sess-1',
        '--spec-root',
        ws.specRoot,
        '--request',
        ws.defineFile,
      ],
      ws.runtimeRoot,
    ),
    runDeliverBin(
      [
        'plan-resume',
        '--launcher',
        ws.launcher,
        '--worktree',
        ws.worktree,
        '--session',
        'sess-1',
        '--spec-root',
        ws.specRoot,
        '--request',
        ws.defineFile,
        '--answer',
        answerFile,
      ],
      ws.runtimeRoot,
    ),
    runDeliverBin(
      [
        'plan-summary',
        '--launcher',
        ws.launcher,
        '--define',
        ws.defineFile,
        '--plan',
        ws.planFile,
        '--policy',
        ws.policyFile,
      ],
      ws.runtimeRoot,
    ),
    runDeliverBin(
      [
        'plan-approve',
        '--launcher',
        ws.launcher,
        '--define',
        ws.defineFile,
        '--plan',
        ws.planFile,
        '--policy',
        ws.policyFile,
        '--decision-out',
        ws.decisionFile,
      ],
      ws.runtimeRoot,
    ),
    runDeliverBin(
      [
        'plan-materialize',
        '--launcher',
        ws.launcher,
        '--define',
        ws.defineFile,
        '--plan',
        ws.planFile,
        '--policy',
        ws.policyFile,
        '--decision',
        ws.decisionFile,
        '--step-folder',
        ws.stepFolder,
      ],
      ws.runtimeRoot,
    ),
    runDeliverBin(
      [
        'deliver',
        '--launcher',
        ws.launcher,
        '--worktree',
        ws.worktree,
        '--step',
        'add-widget',
        '--until',
        'ci',
      ],
      ws.runtimeRoot,
    ),
  ];
  this.state['wrapperRuns'] = runs;
});

When('architect-os-deliver runs {string}', function (subcommand: string) {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  if (subcommand === 'admit') {
    this.state['deliverResult'] = runDeliverBin(
      [
        'admit',
        '--launcher',
        ws.launcher,
        '--define',
        ws.defineFile,
        '--plan',
        ws.planFile,
        '--policy',
        ws.policyFile,
        '--decision',
        ws.decisionFile,
        '--step-folder',
        ws.stepFolder,
        '--worktree',
        ws.worktree,
        '--target',
        ws.target,
      ],
      ws.runtimeRoot,
    );
    return;
  }
  if (subcommand === 'run-step') {
    this.state['deliverResult'] = runDeliverBin(
      [
        'run-step',
        '--launcher',
        ws.launcher,
        '--worktree',
        ws.worktree,
        '--step-folder',
        ws.stepFolder,
        '--receipt',
        ws.receiptFile,
        '--staging-dir',
        ws.staging,
      ],
      ws.runtimeRoot,
    );
    return;
  }
  throw new Error(`unsupported subcommand in step: ${subcommand}`);
});

Then('the deliver tool exits with code {int}', function (expectedCode: number) {
  const result = stored<DeliverRunResult>(this, 'deliverResult');
  assert.equal(result.status, expectedCode, `stderr: ${result.stderr}\nstdout: ${result.stdout}`);
});

Then(
  'the deliver tool exits with code {int} and stderr containing {string}',
  function (expectedCode: number, expectedText: string) {
    const result = stored<DeliverRunResult>(this, 'deliverResult');
    assert.equal(result.status, expectedCode, `stderr: ${result.stderr}\nstdout: ${result.stdout}`);
    assert.ok(
      result.stderr.includes(expectedText),
      `expected stderr to include "${expectedText}", got: ${result.stderr}`,
    );
  },
);

Then(
  'the generated request JSON matches the default Anthropic planning models and pinned bundle SHA-256',
  function () {
    const ws = stored<DeliverWorkspace>(this, 'deliverWs');
    const parsed = specPlanningConfig.parse(JSON.parse(readFileSync(ws.requestOut, 'utf8')));
    assert.equal(parsed.bundle_sha256, ws.bundleSha256);
    assert.equal(parsed.plan_step, 'add-widget');
    assert.equal(parsed.drafter.route.provider, 'anthropic');
    assert.equal(parsed.drafter.route.model, 'claude-fable-5-2');
    assert.equal(parsed.reviewer.route.provider, 'anthropic');
    assert.equal(parsed.reviewer.route.model, 'claude-opus-5-5');
  },
);

Then(
  'the generated policy JSON uses build model {string} and review model {string}',
  function (buildModel: string, reviewModel: string) {
    const ws = stored<DeliverWorkspace>(this, 'deliverWs');
    const raw = JSON.parse(readFileSync(ws.policyOut, 'utf8')) as {
      step: unknown;
      scout_questions: Record<string, string>;
    };
    const step = parseStepPolicy(raw.step);
    assert.equal(step.build.model, buildModel);
    assert.equal(step.reviews.length, 1);
    assert.equal(step.reviews[0]?.model, reviewModel);
    assert.equal(step.reviews[0]?.name, 'correctness');
    assert.equal(step.reviews[0]?.dimension, undefined);
    assert.deepEqual(raw.scout_questions, {});
  },
);

Then(
  'every planning and delivery wrapper delegates to the launcher with the expected arguments',
  function () {
    const ws = stored<DeliverWorkspace>(this, 'deliverWs');
    const runs = stored<DeliverRunResult[]>(this, 'wrapperRuns');
    for (const [index, run] of runs.entries()) {
      assert.equal(run.status, index === 3 ? 2 : 0, `wrapper failed: ${run.stderr}`);
    }
    assert.match(runs[3]!.stderr, /PLAN_APPROVAL_TERMINAL_REQUIRED/);
    const lines = readFileSync(ws.logFile, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { args: string[]; cwd: string });
    assert.equal(lines.length, 5);
    assert.ok(lines[0]!.args.includes('plan:spec') && lines[0]!.args.includes('start'));
    assert.ok(lines[1]!.args.includes('plan:spec') && lines[1]!.args.includes('resume'));
    assert.ok(lines[2]!.args.includes('plan') && lines[2]!.args.includes('summary'));
    assert.ok(lines[3]!.args.includes('plan') && lines[3]!.args.includes('materialize'));
    assert.ok(
      lines[4]!.args.includes('deliver') &&
        lines[4]!.args.includes('--until') &&
        lines[4]!.args.includes('ci'),
    );
  },
);

Then('the admit command ran proof before issuing the receipt', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const result = stored<DeliverRunResult>(this, 'deliverResult');
  const payload = JSON.parse(result.stdout) as { status: string; path: string };
  assert.equal(payload.status, 'issued');
  assert.equal(payload.path, '/tmp/issued-receipt.json');
  const lines = readFileSync(ws.logFile, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { args: string[] });
  assert.equal(lines.length, 2);
  assert.ok(lines[0]!.args.includes('proof'), 'first call must be admit proof');
  assert.ok(!lines[1]!.args.includes('proof'), 'second call must be admit');
});

Then(
  'the run-step output reports status {string} after {int} passes with automatic relaunch',
  function (expectedStatus: string, expectedPasses: number) {
    const ws = stored<DeliverWorkspace>(this, 'deliverWs');
    const result = stored<DeliverRunResult>(this, 'deliverResult');
    const payload = JSON.parse(result.stdout) as { status: string; passes_run: number; step: string };
    assert.equal(payload.status, expectedStatus);
    assert.equal(payload.passes_run, expectedPasses);
    assert.equal(payload.step, 'add-widget-p2');
    const lines = readFileSync(ws.logFile, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { args: string[]; receipt: string | null });
    assert.equal(lines.length, 4);
    assert.ok(lines[0]!.args.includes('step') && lines[0]!.receipt === ws.receiptFile);
    assert.ok(lines[1]!.args.includes('step:next'));
    assert.ok(lines[2]!.args.includes('admit') && lines[2]!.args.includes('next'));
    assert.ok(
      lines[3]!.args.includes('step') &&
        lines[3]!.receipt !== null &&
        lines[3]!.receipt.endsWith('add-widget-p2.receipt.json'),
    );
  },
);

Then(
  'the run-step output reports status {string} with reason {string}',
  function (expectedStatus: string, expectedReason: string) {
    const result = stored<DeliverRunResult>(this, 'deliverResult');
    const payload = JSON.parse(result.stdout) as { status: string; reason: string };
    assert.equal(payload.status, expectedStatus);
    assert.equal(payload.reason, expectedReason);
  },
);

Given('the delivery adapter is wired to the host fixture {string}', function (mode: string) {
  this.state['deliverWs'] = createWorkspace(mode);
});

Then('no planning inputs were published by the delivery adapter', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  assert.equal(existsSync(ws.requestOut), false);
  assert.equal(existsSync(ws.policyOut), false);
});

Then(
  'the delivery adapter reports Step cost {string} and a positive elapsed duration',
  function (value: string) {
    const result = stored<DeliverRunResult>(this, 'deliverResult');
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.costUsd, JSON.parse(value));
    assert.equal(typeof payload.durationSeconds, 'number');
    assert.ok(payload.durationSeconds > 0);
  },
);
