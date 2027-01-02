import assert from 'node:assert/strict';
import { mock } from 'node:test';
import childProcess, { type SpawnSyncOptions } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { After } from '@cucumber/cucumber';
import { parse } from 'yaml';
import { z } from 'zod';
import { codexModels, parseModelPreset, specPlanningConfig } from '@architect-os/contracts';
import { main as runDelivery } from '../../plugins/architect-os/lib/deliver.mjs';
import { parseStepPolicy } from '@architect-os/sandbox';
import { Given, ROOT, Then, When, stored } from './helpers.js';

const [ASTRA, SOL] = codexModels;

const PINNED_BUNDLE_SHA256 = 'c'.repeat(64);
const LEGACY_BUNDLE = '9593d12890b6a87b1f4d7412d30acbd2cfd1e23000bf9db698d39379cd84905c';
const producer = JSON.parse(readFileSync(join(ROOT, 'tools/define/producer.json'), 'utf8'));
const REVIEWED_REVISION: string = producer.commit;
const REVIEWED_BUNDLE: string = producer.files['mcp-server/index.js'].sha256;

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
  readonly runtimeRoot: string | undefined;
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
if (scriptName === 'plan:grounded' && subArgs[5] === '--review-pulls') {
  process.stdout.write(JSON.stringify({
    status: mode === 'missing-approval' ? 'reviewed' : 'approved',
    step: 'add-widget', define: '/private/d.json', reviewed_plan: '/private/p.json', policy: '/private/grounded-policy.json'
  }) + '\\n');
  process.exit(0);
}
if (scriptName === 'plan') {
  if (subArgs[0] === 'feature-request') {
    const [, mode, request, policy, presetPath, descriptor] = subArgs;
    const models = JSON.parse(fs.readFileSync(presetPath || path.join(process.cwd(), 'tools/plan/models.json'), 'utf8'));
    if (!models.planning || !models.execution) {
      process.stderr.write('architect-os plan feature-request: MODEL_PRESET_INVALID\\n');
      process.exit(2);
    }
    if (mode === 'fast') {
      process.stderr.write('architect-os plan feature-request: ADMIT_SPECIMENS_NOT_HELD\\n');
      process.exit(2);
    }
    const { input, buildLimit, reviewLimit } = JSON.parse(descriptor);
    // As the real command: the billing of every account is the host's Claude mode, never the descriptor's.
    if (input.drafter.billing !== undefined || input.reviewer.billing !== undefined) {
      process.stderr.write('architect-os plan feature-request: FEATURE_REQUEST_INVALID\\n');
      process.exit(2);
    }
    const billing = process.env.ARCHITECT_OS_CLAUDE_AUTH === 'api-key' ? 'api-key' : 'subscription';
    fs.writeFileSync(request, JSON.stringify({
      ...input, drafter: {...input.drafter, billing, route: models.planning.drafter},
      reviewer: {...input.reviewer, billing, route: models.planning.reviewer},
      panel_reviewer: {...input.reviewer, billing, route: models.planning.panel_reviewer},
    }));
    fs.writeFileSync(policy, JSON.stringify({step: {
      build: {...models.execution.build, limitSeconds: buildLimit},
      reviews: [{name:'acceptance', ...models.execution.review, limitSeconds: reviewLimit}],
    }, scout_questions: {}}));
    process.stdout.write(JSON.stringify({status:'prepared', request, policy, billing}) + '\\n');
    process.exit(0);
  }
  if (subArgs[0] === 'summary') {
    process.stdout.write('# Plan Summary\\n\\nHuman readable summary.\\n');
    process.exit(0);
  }
  if (subArgs[0] === 'approve') {
    // Observe the delegation only. This stub supplies no approval and writes no decision.
    process.exit(7);
  }
  if (subArgs[0] === 'materialize') {
    process.stdout.write(JSON.stringify({ status: 'materialized', folder: subArgs[4] }) + '\\n');
    process.exit(0);
  }
}
if (scriptName === 'admit') {
  if (subArgs[0] === 'auto' && mode === 'admit-auto-refuse') {
    process.stderr.write('architect-os admit: ADMIT_SPECIMENS_DISAGREE\\n');
    process.exit(2);
  }
  if (subArgs[0] === 'proof') {
    const line = JSON.stringify({ version: 1, specimens: { build: 'ok' } }) + '\\n';
    // The host keeps the proof in the file named after its marker, new and private (the policy has its own scenarios in
    // tools/plan).
    try {
      if (subArgs[7] === '--out') fs.writeFileSync(subArgs[8], line, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      process.stderr.write('architect-os admit: ADMIT_SPECIMENS_OUTPUT_REFUSED\\n');
      process.exit(2);
    }
    process.stdout.write(line);
    process.exit(0);
  }
  if (subArgs[0] === 'next') {
    if (mode === 'relaunch-pass-2-null-receipt') { process.stdout.write('null\\n'); process.exit(0); }
    const nextFolder = subArgs[4];
    const nextStep = path.basename(nextFolder);
    const nextReceipt = path.join(path.dirname(subArgs[1]), nextStep + '.receipt.json');
    if (mode === 'relaunch-pass-2-admit-refuses') {
      process.stderr.write('architect-os admit: ADMIT_SPECIMENS_NOT_HELD\\n');
      process.exit(2);
    }
    fs.writeFileSync(nextReceipt, JSON.stringify({ step: nextStep }));
    process.stdout.write(JSON.stringify({
      status: mode === 'relaunch-pass-2-wrong-receipt-status' ? 'unknown' : 'issued',
      step: mode === 'relaunch-pass-2-wrong-receipt-step' ? 'other' : nextStep,
      path: mode === 'relaunch-pass-2-relative-receipt' ? 'relative-receipt.json' :
        mode === 'relaunch-pass-2-missing-receipt' ? null : nextReceipt,
      approved_sha256: 'b'.repeat(64),
    }) + '\\n');
    process.exit(0);
  }
  // The explicit export is handed back to the issuer. Auto has no specimens path.
  if (subArgs[0] !== 'auto') {
    const specimensPath = subArgs[3];
    if ((fs.statSync(specimensPath).mode & 0o777) !== 0o600) {
      process.stderr.write('test fixture: expected private specimens file\\n');
      process.exit(2);
    }
    const parsed = JSON.parse(fs.readFileSync(specimensPath, 'utf8'));
    if (!parsed || parsed.version !== 1) {
      process.stderr.write('architect-os admit: ADMIT_SPECIMENS_REQUIRED\\n');
      process.exit(2);
    }
  }
  process.stdout.write(JSON.stringify({
    status: 'issued',
    step: path.basename(subArgs[4]),
    path: '/tmp/issued-receipt.json',
    approved_sha256: 'a'.repeat(64),
  }) + '\\n');
  process.exit(0);
}
if (scriptName === 'step') {
  if (mode === 'step-json-null') { process.stdout.write('null\\n'); process.exit(0); }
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
    outcome: mode === 'step-unexpected' ? 'unknown' : mode === 'step-refused-but-zero' ? 'refused' : 'passed',
    record: mode === 'step-wrong-record' ? 'steps/other/record.json' : recordRel,
    commit: mode === 'step-wrong-commit' ? 'present' : mode === 'step-number-commit' ? 42 :
      mode === 'step-array-commit' ? ['a'.repeat(40)] :
      mode === 'step-commit-long-prefix' ? 'x' + '2'.repeat(40) :
      mode === 'step-commit-long-suffix' ? '2'.repeat(40) + 'x' : '2'.repeat(40),
    costUsd: mode === 'step-zero' ? 0 : mode === 'step-unknown-cost' ? null : mode === 'step-negative-cost' ? -1 : 0.34,
  }) + '\\n');
  process.exit(0);
}
if (scriptName === 'step:next') {
  if (mode === 'relaunch-exhausted') {
    process.stderr.write('architect-os step:next: STEP_NEXT_PASSES_EXHAUSTED\\n');
    process.exit(2);
  }
  if (mode === 'relaunch-pass-2-null-prepared') { process.stdout.write('null\\n'); process.exit(0); }
  const nextFolder = subArgs[2];
  fs.mkdirSync(nextFolder, { recursive: true });
  process.stdout.write(JSON.stringify({
    status: mode === 'relaunch-pass-2-not-written' ? 'unknown' : 'written',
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
  // The physical path: the staging directory is where the operator's private files live, reached through no link.
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'aos-deliver-test-'));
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
  chmodSync(staging, 0o700);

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

function runDeliverBin(args: readonly string[], runtimeRoot: string | undefined): DeliverRunResult {
  const previous = process.env['ARCHITECT_OS_RUNTIME_ROOT'];
  if (runtimeRoot === undefined) delete process.env['ARCHITECT_OS_RUNTIME_ROOT'];
  else process.env['ARCHITECT_OS_RUNTIME_ROOT'] = runtimeRoot;
  let stdout = '';
  let stderr = '';
  let timestamp = 1500;
  const clock = mock.method(performance, 'now', () => (timestamp += 1000));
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
    clock.mock.restore();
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
  assert.match(text, /no decision file/i, 'skill must say there is no decision file to show, write or pass');
  assert.doesNotMatch(text, /decision\.json/, 'skill must not name a decision file');
  assert.match(text, /specimens\.json/, 'skill must mention hiding specimens.json');
  assert.match(text, /ARCHITECT_OS_STEP_EVIDENCE/, 'skill must mention hiding ARCHITECT_OS_STEP_EVIDENCE');
  assert.match(text, /plan-summary/, 'skill must use plan-summary for human review');
  assert.match(text, /Approve|approve/, 'skill must ask for plain human approval');
  assert.match(text, /never hash/i, 'skill must forbid self-hashing the Spec bundle');
  const guide = readFileSync(join(ROOT, 'docs/define.md'), 'utf8').split('\n');
  assert.ok(text.includes(`--spec-revision ${REVIEWED_REVISION}`));
  assert.ok(text.includes('--provider openai --account openai-subscription'));
  assert.ok(text.includes('plan-grounded'));
  assert.ok(text.includes('--policy <original-policy>'));
  assert.ok(text.includes('grounded-policy.json'));
  assert.ok(text.includes('deliver --draft'));
  assert.ok(guide.includes(`SPEC_REVISION=${REVIEWED_REVISION}`));
  assert.ok(guide.includes(`SPEC_SHA256=${REVIEWED_BUNDLE}`));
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

Given('a stubbed delivery workspace with a {string} runtime root', function (root: string) {
  this.state['deliverWs'] = { ...createWorkspace(), runtimeRoot: root === 'missing' ? undefined : 'runtime' };
});

Then('the delivery adapter includes plan-grounded in its usage', function () {
  const result = runDeliverBin([], tmpdir());
  assert.equal(result.status, 2);
  assert.match(result.stderr, /plan-grounded/);
});

/** The flags a request or a delivery of the Step `step` always takes. */
const stepFields = (ws: DeliverWorkspace, command: 'request' | 'deliver', step: string): string[] =>
  command === 'request'
    ? [
        '--step',
        step,
        '--request-out',
        ws.requestOut,
        '--policy-out',
        ws.policyOut,
        '--bundle-sha256',
        ws.bundleSha256,
      ]
    : ['--worktree', ws.worktree, '--step', step];

When(
  /^the delivery adapter takes "(request|deliver)" for the Step "(.*)"$/,
  function (command: 'request' | 'deliver', step: string) {
    const ws = stored<DeliverWorkspace>(this, 'deliverWs');
    const feature = command === 'request' ? ['--feature', 'Widget'] : [];
    this.state['deliverResult'] = runDeliverBin(
      [command, '--launcher', ws.launcher, ...stepFields(ws, command, step), ...feature],
      ws.runtimeRoot,
    );
  },
);

When(
  'the delivery adapter takes {string} with options {string}',
  function (command: string, options: string) {
    const ws = stored<DeliverWorkspace>(this, 'deliverWs');
    const fields =
      command === 'request' || command === 'deliver'
        ? stepFields(ws, command, 'add-widget')
        : [
            '--worktree',
            ws.worktree,
            '--session',
            'sess-1',
            '--spec-root',
            ws.specRoot,
            '--request',
            ws.requestOut,
          ];
    this.state['deliverResult'] = runDeliverBin(
      [command, '--launcher', ws.launcher, ...fields, ...options.split(' ')],
      ws.runtimeRoot,
    );
  },
);

Then('the host receives a single draft delivery for the selected step', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const call = JSON.parse(readFileSync(ws.logFile, 'utf8').trim());
  assert.equal(call.cwd, ws.worktree);
  assert.deepEqual(call.args.slice(6), ['deliver', '--', 'add-widget', '--draft']);
});

function runOpenAICycle(ws: DeliverWorkspace, mode: string) {
  return runDeliverBin(
    [
      'openai-delivery',
      '--launcher',
      ws.launcher,
      '--worktree',
      ws.worktree,
      ...(mode === 'absent session' ? [] : ['--session', mode === 'invalid session' ? '../run' : 'fixture']),
      '--spec-root',
      ws.specRoot,
      '--request',
      ws.requestOut,
      '--codebase',
      join(ws.launcher, 'codebase'),
      '--policy',
      ws.policyOut,
      '--staging-dir',
      ws.staging,
      ...(mode === 'resume-reviewed' ? ['--resume-reviewed'] : []),
    ],
    ws.runtimeRoot,
  );
}

Then('the OpenAI review cycle with {string} stops after {string}', function (mode: string, expected: string) {
  const ws = createWorkspace(mode);
  const result = runOpenAICycle(ws, mode);
  const calls = readFileSync(ws.logFile, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line).args.slice(6));
  assert.deepEqual(
    calls.map((args) => args[0]),
    expected.split(' '),
  );
  assert.deepEqual(
    calls[0].slice(7),
    mode === 'resume-reviewed' ? ['--review-pulls', '--resume-reviewed'] : ['--review-pulls'],
  );
  if (calls.length > 1)
    assert.deepEqual(calls[1].slice(2), [
      'materialize',
      '/private/d.json',
      '/private/p.json',
      '/private/grounded-policy.json',
      ws.stepFolder,
    ]);
  if (expected.endsWith('deliver')) {
    assert.equal(result.status, 0);
    assert.deepEqual(calls.at(-1), [
      'deliver',
      '--',
      mode === 'relaunch-pass-2' ? 'add-widget-p2' : 'add-widget',
      '--draft',
    ]);
    assert.equal(JSON.parse(result.stdout).status, 'delivered');
  } else assert.notEqual(result.status, 0);
});

Then(
  'the OpenAI handoff refuses {string} after {int} calls with exit {int} and {string}',
  function (fault: string, count: number, status: number, reason: string) {
    const ws = createWorkspace();
    const sources = ['/private/define.json', '/private/plan.json', '/private/policy.json'];
    const replies = [
      {
        status: 'approved',
        step: 'add-widget',
        define: sources[0],
        reviewed_plan: sources[1],
        policy: sources[2],
      },
      { status: 'materialized', folder: ws.stepFolder },
      { status: 'issued', step: 'add-widget', path: '/private/receipt.json' },
    ];
    const edits: Record<string, object | null> = {
      'null decision': null,
      'no approval': { status: 'reviewed' },
      'non-text step': { step: ['add-widget'] },
      'invalid step': { step: '../widget' },
      'relative define': { define: 'define.json' },
      'relative plan': { reviewed_plan: 'plan.json' },
      'relative policy': { policy: 'policy.json' },
      'null materialization': null,
      'unpublished inputs': { status: 'prepared' },
      'another folder': { folder: ws.staging },
      'null receipt': null,
      'unissued receipt': { status: 'refused' },
      'another step': { step: 'other' },
      'non-text receipt': { path: null },
      'relative receipt': { path: 'receipt.json' },
    };
    let calls = 0;
    const launch = mock.method(childProcess, 'spawnSync', () => {
      const index = calls++;
      const edit = count === index + 1 ? edits[fault] : undefined;
      const output = edit === null ? null : { ...replies[index], ...edit };
      return {
        status: index + 1 === count && fault.endsWith('failed') ? status : 0,
        stderr: 'architect-os plan: PLAN_NOT_APPROVED\n',
        stdout: JSON.stringify(output),
      };
    });
    try {
      syncBuiltinESMExports();
      const result = runOpenAICycle(ws, fault);
      assert.deepEqual(result, {
        status,
        stdout: '',
        stderr: reason === '' ? '' : 'architect-os-deliver: ' + reason + '\n',
      });
      assert.equal(launch.mock.callCount(), count);
      const expected = [
        [
          'plan:grounded',
          '--',
          'fixture',
          ws.specRoot,
          ws.requestOut,
          join(ws.launcher, 'codebase'),
          ws.policyOut,
          '--review-pulls',
        ],
        ['plan', '--', 'materialize', ...sources, ws.stepFolder],
        [
          'admit',
          '--',
          'auto',
          ...sources,
          ws.stepFolder,
          ws.worktree,
          join(ws.launcher, 'tools/deliver/targets/architect-os.json'),
        ],
      ];
      for (const [index, call] of launch.mock.calls.entries()) {
        const args = call.arguments[1] as readonly string[];
        const options = call.arguments[2] as SpawnSyncOptions;
        assert.deepEqual(args.slice(6), expected[index]);
        assert.equal(options.cwd, index === 0 ? ws.worktree : ws.launcher);
        assert.deepEqual(options.stdio, ['ignore', 'pipe', index === 0 ? 'inherit' : 'pipe']);
      }
    } finally {
      launch.mock.restore();
      syncBuiltinESMExports();
    }
  },
);

When('the operator requests the OpenAI subscription with a private preset', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const preset = join(ws.staging, 'openai.json');
  const intent = join(ws.staging, 'intent.md');
  const drafter = { provider: 'openai', model: ASTRA };
  const reviewer = { provider: 'openai', model: SOL };
  // The host checks real catalogue membership separately. The third role here is a fixture.
  const models = parseModelPreset({
    version: 1,
    planning: { drafter, reviewer, panel_reviewer: { provider: 'openai', model: 'fixture-panel' } },
    execution: {
      build: { ...drafter, effort: 'medium' },
      build_fast: { ...drafter, effort: 'low' },
      review: { ...reviewer, effort: 'medium' },
    },
  });
  writeFileSync(preset, JSON.stringify(models), { mode: 0o600 });
  this.state['deliverResult'] = runDeliverBin(
    [
      'request',
      '--launcher',
      ws.launcher,
      '--step',
      'add-widget',
      '--intent',
      intent,
      '--target',
      ws.target,
      '--worktree',
      ws.worktree,
      '--spec-revision',
      REVIEWED_REVISION,
      '--request-out',
      ws.requestOut,
      '--policy-out',
      ws.policyOut,
      '--request-size',
      'tiny',
      '--model-preset',
      preset,
      '--provider',
      'openai',
      '--account',
      'openai-subscription',
    ],
    ws.runtimeRoot,
  );
});

Then('the launcher receives the exact OpenAI account, preset, intent and current producer pin', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const call = JSON.parse(readFileSync(ws.logFile, 'utf8').trim());
  const preset = join(ws.staging, 'openai.json');
  assert.equal(call.args.at(-2), preset);
  const descriptor = JSON.parse(call.args.at(-1));
  assert.equal(descriptor.provider, 'openai');
  assert.equal(descriptor.intent, join(ws.staging, 'intent.md'));
  assert.equal(descriptor.input.bundle_sha256, REVIEWED_BUNDLE);
  assert.equal(descriptor.input.drafter.account, 'openai-subscription');
  assert.deepEqual(descriptor.input.drafter, descriptor.input.reviewer);
  assert.ok(!Object.hasOwn(descriptor.input.drafter, 'billing'));
  const request = JSON.parse(readFileSync(ws.requestOut, 'utf8'));
  const models = parseModelPreset(JSON.parse(readFileSync(preset, 'utf8')));
  for (const [role, route] of Object.entries(models.planning)) {
    assert.deepEqual(request[role].route, route);
    assert.equal(request[role].billing, 'subscription');
    assert.equal(request[role].account, 'openai-subscription');
  }
});

Given('a stubbed Architect OS deliver workspace with a symlinked aos launcher', function () {
  this.state['deliverWs'] = createWorkspace('default');
});

Given(
  'a stubbed Architect OS deliver workspace where {string} refuses with {string}',
  function (cmd: string, code: string) {
    assert.equal(cmd, 'admit auto');
    assert.equal(code, 'ADMIT_SPECIMENS_DISAGREE');
    this.state['deliverWs'] = createWorkspace('admit-auto-refuse');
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

function requestWithPins(
  ws: DeliverWorkspace,
  subcommand: string,
  pins: readonly string[],
): DeliverRunResult {
  return runDeliverBin(
    [
      subcommand,
      '--launcher',
      ws.launcher,
      '--step',
      'add-widget',
      '--feature',
      'Add widget support',
      ...pins,
      '--request-out',
      ws.requestOut,
      '--policy-out',
      ws.policyOut,
    ],
    ws.runtimeRoot,
  );
}

When('the operator repeats the same PRD context with one manual pin', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  this.state['deliverResult'] = requestWithPins(ws, 'request', [
    '--bundle-sha256',
    ws.bundleSha256,
    '--prd-context',
    'feature',
    '--prd-context',
    'feature',
  ]);
});

When('the operator passes {string} the Spec pins {string}', function (subcommand: string, pins: string) {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  this.state['deliverWs'] = { ...ws, bundleSha256: LEGACY_BUNDLE };
  this.state['deliverResult'] = requestWithPins(
    ws,
    subcommand,
    pins.split(' ').map((part) => (part === 'manual' ? REVIEWED_BUNDLE : part)),
  );
});

When('architect-os-deliver runs {string} with default models', function (subcommand: string) {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  this.state['deliverResult'] = requestWithPins(ws, subcommand, ['--bundle-sha256', ws.bundleSha256]);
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

When('architect-os-deliver runs {string} with an incomplete model preset', function (subcommand: string) {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const badPreset = join(ws.staging, 'bad-models.json');
  const incomplete = { version: 1 };
  assert.throws(() => parseModelPreset(incomplete));
  writeFileSync(badPreset, JSON.stringify(incomplete), 'utf8');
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
  if (subcommand === 'openai-delivery' || subcommand === 'openai-delivery --resume-reviewed') {
    this.state['deliverResult'] = runOpenAICycle(
      ws,
      subcommand === 'openai-delivery' ? 'default' : 'resume-reviewed',
    );
    return;
  }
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
    const result = stored<DeliverRunResult>(this, 'deliverResult');
    assert.deepEqual(JSON.parse(result.stdout), {
      status: 'prepared',
      request: ws.requestOut,
      policy: ws.policyOut,
      // The host's Claude mode is unset in these scenarios: the subscription pays.
      billing: 'subscription',
    });
    assert.equal(result.stderr, '');
    const lines = readFileSync(ws.logFile, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.equal(lines.length, 1);
    const call = lines[0];
    assert.deepEqual(call.args.slice(0, -1), [
      '--',
      'npm',
      '--prefix',
      realpathSync(ws.launcher),
      'run',
      '--silent',
      'plan',
      '--',
      'feature-request',
      'normal',
      ws.requestOut,
      ws.policyOut,
      '',
    ]);
    const authority = { account: 'operator', quota: Number.MAX_SAFE_INTEGER };
    assert.deepEqual(JSON.parse(call.args.at(-1)), {
      input: {
        bundle_sha256: ws.bundleSha256,
        feature_description: 'Add widget support',
        plan_step: 'add-widget',
        prd_context: 'feature',
        drafter: authority,
        reviewer: authority,
      },
      buildLimit: 900,
      reviewLimit: 600,
    });
    const parsed = specPlanningConfig.parse(JSON.parse(readFileSync(ws.requestOut, 'utf8')));
    assert.equal(parsed.bundle_sha256, ws.bundleSha256);
    assert.equal(parsed.plan_step, 'add-widget');
    assert.equal(parsed.drafter.route.provider, 'anthropic');
    assert.equal(parsed.drafter.route.model, 'claude-fable-5-2');
    assert.equal(parsed.reviewer.route.provider, 'anthropic');
    assert.equal(parsed.reviewer.route.model, 'claude-opus-5-6');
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
    assert.equal(step.reviews[0]?.name, 'acceptance');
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

Then('the host received one automatic admission and the adapter printed only the receipt', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const result = stored<DeliverRunResult>(this, 'deliverResult');
  assert.equal(result.stderr, '');
  assert.deepEqual(JSON.parse(result.stdout), {
    status: 'issued',
    step: 'add-widget',
    path: '/tmp/issued-receipt.json',
    approved_sha256: 'a'.repeat(64),
  });
  const call = JSON.parse(readFileSync(ws.logFile, 'utf8').trim());
  assert.equal(call.cwd, ws.launcher);
  assert.deepEqual(call.args.slice(6), [
    'admit',
    '--',
    'auto',
    ws.defineFile,
    ws.planFile,
    ws.policyFile,
    ws.stepFolder,
    ws.worktree,
    ws.target,
  ]);
  assert.equal(existsSync(join(ws.staging, 'specimens.json')), false);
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
    assert.deepEqual(
      { ...payload, durationSeconds: 0 },
      {
        status: 'passed',
        step: 'add-widget-p2',
        passes_run: 2,
        record: 'steps/add-widget-p2/record.json',
        commit: '2'.repeat(40),
        costUsd: 0.46,
        durationSeconds: 0,
      },
    );
    assert.ok(
      'durationSeconds' in payload &&
        typeof payload.durationSeconds === 'number' &&
        payload.durationSeconds > 0,
    );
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
    assert.deepEqual(
      { ...payload, durationSeconds: 0 },
      {
        status: 'exhausted',
        reason: expectedReason,
        step: 'add-widget',
        passes_run: 1,
        record: 'steps/add-widget/record.json',
        commit: '1'.repeat(40),
        costUsd: 0.25,
        durationSeconds: 0,
      },
    );
    assert.ok(
      'durationSeconds' in payload &&
        typeof payload.durationSeconds === 'number' &&
        payload.durationSeconds > 0,
    );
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
    assert.equal(payload.durationSeconds, 1);
  },
);

Then('the delivery adapter has called Step exactly once', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const calls = readFileSync(ws.logFile, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { args: string[] });
  assert.equal(calls.filter(({ args }) => args.at(6) === 'step').length, 1);
});

When('the operator supplies explicit feature preparation settings', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const preset = join(ws.staging, 'chosen-models.json');
  copyFileSync(join(ROOT, 'tools/plan/models.json'), preset);
  this.state['deliverResult'] = runDeliverBin(
    [
      'request',
      '--launcher',
      ws.launcher,
      '--step',
      'add-widget',
      '--feature',
      ' Add a navigation shortcut ',
      '--target',
      ws.target,
      '--worktree',
      ws.worktree,
      '--bundle-sha256',
      ws.bundleSha256,
      '--request-out',
      ws.requestOut,
      '--policy-out',
      ws.policyOut,
      '--model-preset',
      preset,
      '--provider',
      'anthropic',
      '--prd-context',
      'bug',
      '--request-size',
      'tiny',
      '--account',
      ' design-account ',
      '--quota',
      '3',
      '--build-limit',
      '30',
      '--review-limit',
      '20',
    ],
    ws.runtimeRoot,
  );
});

Then('the launcher receives the exact feature, policy settings, and preset path', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const call = JSON.parse(readFileSync(ws.logFile, 'utf8').trim());
  assert.equal(call.args.at(-2), join(ws.staging, 'chosen-models.json'));
  const authority = { account: 'design-account', quota: 3 };
  assert.deepEqual(JSON.parse(call.args.at(-1)), {
    target: ws.target,
    worktree: ws.worktree,
    provider: 'anthropic',
    input: {
      bundle_sha256: ws.bundleSha256,
      feature_description: 'Add a navigation shortcut',
      plan_step: 'add-widget',
      prd_context: 'bug',
      request_size: 'tiny',
      drafter: authority,
      reviewer: authority,
    },
    buildLimit: 30,
    reviewLimit: 20,
  });
});

When(
  'the adapter hands off the approval prompt with terminal input {string} and output {string}',
  function (input: string, output: string) {
    const ws = stored<DeliverWorkspace>(this, 'deliverWs');
    // Model terminal availability, not input: the fixture never reads an answer or writes a decision.
    const inputDescriptor = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    const outputDescriptor = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
    Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: input === 'terminal' });
    Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: output === 'terminal' });
    try {
      this.state['deliverResult'] = runDeliverBin(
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
        ],
        ws.runtimeRoot,
      );
    } finally {
      if (inputDescriptor) Object.defineProperty(process.stdin, 'isTTY', inputDescriptor);
      else Reflect.deleteProperty(process.stdin, 'isTTY');
      if (outputDescriptor) Object.defineProperty(process.stdout, 'isTTY', outputDescriptor);
      else Reflect.deleteProperty(process.stdout, 'isTTY');
    }
  },
);

Then('the approval prompt is delegated {string}', function (expected: string) {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const result = stored<DeliverRunResult>(this, 'deliverResult');
  assert.equal(readFileSync(ws.decisionFile, 'utf8'), '{}');
  if (expected === 'once') {
    assert.equal(result.status, 7);
    const call = JSON.parse(readFileSync(ws.logFile, 'utf8').trim());
    // No decision path: the issuer records the approval in the host authority directory (journal, §172).
    assert.deepEqual(call.args.slice(6), [
      'plan',
      '--',
      'approve',
      ws.defineFile,
      ws.planFile,
      ws.policyFile,
    ]);
  } else {
    assert.equal(result.status, 2);
    assert.match(result.stderr, /PLAN_APPROVAL_TERMINAL_REQUIRED/);
    assert.equal(existsSync(ws.logFile), false);
  }
});

When('the operator names an occupied specimens output', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const occupied = join(ws.staging, 'specimens.json');
  writeFileSync(occupied, 'operator notes', { mode: 0o600 });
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
      '--step-folder',
      ws.stepFolder,
      '--worktree',
      ws.worktree,
      '--target',
      ws.target,
      '--specimens-out',
      occupied,
    ],
    ws.runtimeRoot,
  );
});

Then('every subcommand refuses a selection of operator summaries by name and launches nothing', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const common = [
    '--launcher',
    ws.launcher,
    '--define',
    ws.defineFile,
    '--plan',
    ws.planFile,
    '--policy',
    ws.policyFile,
    '--step-folder',
    ws.stepFolder,
    '--worktree',
    ws.worktree,
    '--target',
    ws.target,
  ];
  const request = '457:private:aos/delivery:-';
  const launch = mock.method(childProcess, 'spawnSync', () => ({ status: 2 }));
  try {
    syncBuiltinESMExports();
    for (const subcommand of ['admit', 'run-step', 'plan-summary', 'deliver'])
      for (const selection of [
        ['--share-documents', ws.staging],
        ['--share-condition', request],
        ['--share-documents', ws.staging, '--share-condition', request],
      ])
        assert.deepEqual(runDeliverBin([subcommand, ...common, ...selection], ws.runtimeRoot), {
          status: 2,
          stdout: '',
          stderr: 'architect-os-deliver: ADMIT_PUBLICATION_ARGUMENT\n',
        });
    assert.equal(launch.mock.callCount(), 0);
  } finally {
    launch.mock.restore();
    syncBuiltinESMExports();
  }
});

function admitWithSpecimens(ws: DeliverWorkspace, specimens: string): DeliverRunResult {
  return runDeliverBin(
    [
      'admit',
      ...['--launcher', ws.launcher, '--define', ws.defineFile, '--plan', ws.planFile],
      ...['--policy', ws.policyFile, '--step-folder', ws.stepFolder],
      ...['--worktree', ws.worktree, '--target', ws.target, '--specimens-out', specimens],
    ],
    ws.runtimeRoot,
  );
}

When('the operator names a new specimens output in the private staging directory', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  this.state['specimensOut'] = join(ws.staging, 'specimens.json');
  this.state['deliverResult'] = admitWithSpecimens(ws, join(ws.staging, 'specimens.json'));
});

Then('the named specimens output holds the proof, mode 0600, and the receipt was issued on it', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const specimens = stored<string>(this, 'specimensOut');
  assert.equal(
    readFileSync(specimens, 'utf8'),
    `${JSON.stringify({ version: 1, specimens: { build: 'ok' } })}\n`,
  );
  assert.equal(statSync(specimens).mode & 0o7777, 0o600);
  const calls = readFileSync(ws.logFile, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { args: string[] });
  assert.equal(calls.length, 2);
  const sources = [ws.defineFile, ws.planFile, ws.policyFile];
  const step = [ws.stepFolder, ws.worktree, ws.target];
  assert.deepEqual(calls[0]!.args.slice(6), [
    'admit',
    '--',
    'proof',
    ...sources,
    ...step,
    '--out',
    specimens,
  ]);
  assert.deepEqual(calls[1]!.args.slice(6), ['admit', '--', ...sources, specimens, ...step]);
});

When('the operator names an empty specimens output', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  this.state['specimensOut'] = join(ws.staging, 'specimens.json');
  this.state['deliverResult'] = admitWithSpecimens(ws, '');
});

When('the operator names a relative specimens output', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  // The name is read against the working directory: this case gives itself an empty one, so that it neither depends
  // on what the caller holds nor leaves a file there.
  const cwd = process.cwd();
  const own = mkdtempSync(join(realpathSync(tmpdir()), 'relative-output-'));
  this.state['specimensOut'] = join(own, 'specimens.json');
  process.chdir(own);
  try {
    this.state['deliverResult'] = admitWithSpecimens(ws, './specimens.json');
  } finally {
    process.chdir(cwd);
  }
  rmSync(own, { recursive: true, force: true });
});

Then('no specimens file was created and the launcher was never called', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  assert.equal(existsSync(stored<string>(this, 'specimensOut')), false);
  assert.equal(existsSync(ws.logFile), false);
});

Then('automatic admission stopped at the first refusal without output', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const call = JSON.parse(readFileSync(ws.logFile, 'utf8').trim());
  assert.deepEqual(call.args.slice(6, 9), ['admit', '--', 'auto']);
  assert.equal(stored<DeliverRunResult>(this, 'deliverResult').stdout, '');
});

Then('the operator notes remain unchanged and no receipt is issued', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  assert.equal(readFileSync(join(ws.staging, 'specimens.json'), 'utf8'), 'operator notes');
  const call = JSON.parse(readFileSync(ws.logFile, 'utf8').trim());
  assert.deepEqual(call.args.slice(6, 9), ['admit', '--', 'proof']);
});

When('architect-os-deliver is given the path of a decision file for {string}', function (subcommand: string) {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const sources = ['--define', ws.defineFile, '--plan', ws.planFile, '--policy', ws.policyFile];
  const args: Record<string, string[]> = {
    'plan-approve': ['--decision-out', ws.decisionFile],
    'plan-materialize': ['--decision', ws.decisionFile, '--step-folder', ws.stepFolder],
    admit: [
      '--decision',
      ws.decisionFile,
      '--step-folder',
      ws.stepFolder,
      '--worktree',
      ws.worktree,
      '--target',
      ws.target,
    ],
  };
  this.state['deliverResult'] = runDeliverBin(
    [subcommand, '--launcher', ws.launcher, ...sources, ...args[subcommand]!],
    ws.runtimeRoot,
  );
});

Then('the plugin skill helps capture an intent without deciding it', function () {
  const text = stored<string>(this, 'pluginSkillText');
  assert.match(
    text,
    /\$\{CLAUDE_PLUGIN_ROOT\}\/templates\/intent\.md/,
    'skill must start from the shipped template',
  );
  assert.match(text, /AskUserQuestion/, 'skill must ask the originator, not answer for them');
  assert.match(text, /Provider:/, 'skill must preserve the chosen provider in the Intent');
  assert.match(text, /0700/, 'skill must keep the draft in a private directory');
  assert.match(text, /--intent/, 'skill must hand the file to the host');
  assert.match(text, /refus/i, 'skill must leave the decision to the host refusal');
  assert.match(text, /never commit/i, 'skill must not publish the draft');
});

When('architect-os-deliver runs "request" with intent flags {string}', function (shape: string) {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const intent = join(ws.staging, 'intent.md');
  const flags: Record<string, string[]> = {
    'intent only': ['--intent', intent],
    'target only': ['--intent', intent, '--target', ws.target],
    'worktree only': ['--intent', intent, '--worktree', ws.worktree],
    'intent and feature': ['--intent', intent, '--feature', 'Add widget'],
    'relative intent': ['--intent', 'intent.md'],
    neither: [],
  };
  this.state['deliverResult'] = runDeliverBin(
    [
      'request',
      '--launcher',
      ws.launcher,
      '--step',
      'add-widget',
      ...flags[shape]!,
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

Then('nothing was delegated to the launcher and the decision file is as it was', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  assert.equal(existsSync(ws.logFile), false);
  assert.equal(readFileSync(ws.decisionFile, 'utf8'), '{}');
});

Then('the launcher receives the intent path and no feature description', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const call = JSON.parse(readFileSync(ws.logFile, 'utf8').trim());
  const descriptor = JSON.parse(call.args.at(-1));
  assert.equal(descriptor.intent, join(ws.staging, 'intent.md'));
  assert.ok(!Object.hasOwn(descriptor, 'target'));
  assert.ok(!Object.hasOwn(descriptor, 'worktree'));
  assert.equal(Object.hasOwn(descriptor.input, 'feature_description'), false);
  assert.equal(descriptor.input.plan_step, 'add-widget');
});

Then('the delivery adapter called no launcher', function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  assert.equal(existsSync(ws.logFile) ? readFileSync(ws.logFile, 'utf8') : '', '');
});

Then(
  'planning {string} with {string} input and {string} error stream uses {string} stdio',
  function (mode: string, input: string, output: string, expected: string) {
    const ws = stored<DeliverWorkspace>(this, 'deliverWs');
    // Observe the launcher's descriptor contract without ever starting a real operator session.
    const launch = mock.method(childProcess, 'spawnSync', () => ({ status: 0 }));
    const binary = join(ws.root, 'codebase');
    const streams = [process.stdin, process.stderr] as const;
    const original = streams.map((s) => Object.getOwnPropertyDescriptor(s, 'isTTY'));
    try {
      syncBuiltinESMExports();
      streams.forEach((s, i) =>
        Object.defineProperty(s, 'isTTY', { configurable: true, value: [input, output][i] === 'terminal' }),
      );
      const result = runDeliverBin(
        [
          'plan-' + mode,
          '--launcher',
          ws.launcher,
          '--worktree',
          ws.worktree,
          '--session',
          'sess-1',
          '--spec-root',
          ws.specRoot,
          '--request',
          ws.requestOut,
          ...(mode === 'grounded' ? ['--codebase', binary, '--policy', ws.policyOut] : []),
        ],
        ws.runtimeRoot,
      );
      assert.equal(result.status, 0, result.stderr);
      assert.equal(launch.mock.callCount(), 1);
      const opts = launch.mock.calls[0]!.arguments[2] as SpawnSyncOptions;
      const args = launch.mock.calls[0]!.arguments[1] as readonly string[];
      assert.equal(opts.cwd, ws.worktree);
      assert.deepEqual(
        args.slice(6),
        mode === 'grounded'
          ? ['plan:grounded', '--', 'sess-1', ws.specRoot, ws.requestOut, binary, ws.policyOut]
          : ['plan:spec', '--', mode, 'sess-1', ws.specRoot, ws.requestOut],
      );
      assert.deepEqual(opts.stdio, expected === 'inherit' ? 'inherit' : ['ignore', 'pipe', 'pipe']);
    } finally {
      launch.mock.restore();
      syncBuiltinESMExports();
      streams.forEach((s, i) => {
        if (original[i]) Object.defineProperty(s, 'isTTY', original[i]!);
        else Reflect.deleteProperty(s, 'isTTY');
      });
    }
  },
);
