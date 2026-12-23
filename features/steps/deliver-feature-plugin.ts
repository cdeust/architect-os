import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mock } from 'node:test';
import childProcess, { type SpawnOptions } from 'node:child_process';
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
import { specPlanningConfig } from '@architect-os/contracts';
import { main as runDelivery } from '../../plugins/architect-os/lib/deliver.mjs';
import { parseStepPolicy } from '@architect-os/sandbox';
import { writeStubAos } from '../support/stub-aos.js';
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

After(async function () {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function createWorkspace(mode = 'default'): DeliverWorkspace {
  // The physical path: the staging directory is where the operator's private files live, reached through no link.
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'aos-deliver-test-'));
  cleanupDirs.push(root);
  const launcher = join(root, 'launcher');
  const symlinkLauncher = join(root, 'symlink-launcher');
  const worktree = join(root, 'worktree');
  const runtimeRoot = join(root, 'runtime');
  const staging = join(root, 'staging');
  const stepFolder = join(staging, 'add-widget');
  const logFile = join(root, 'invocations.jsonl');

  mkdirSync(join(launcher, 'tools', 'plan'), { recursive: true });
  mkdirSync(symlinkLauncher, { recursive: true });
  mkdirSync(worktree, { recursive: true });
  mkdirSync(join(runtimeRoot, 'state', 'steps'), { recursive: true });
  mkdirSync(join(launcher, 'tools', 'define'), { recursive: true });
  mkdirSync(stepFolder, { recursive: true });
  chmodSync(staging, 0o700);

  copyFileSync(join(ROOT, 'tools/plan/models.json'), join(launcher, 'tools/plan/models.json'));
  writeFileSync(
    join(launcher, 'tools/define/producer.json'),
    JSON.stringify({ files: { 'mcp-server/index.js': { sha256: PINNED_BUNDLE_SHA256 } } }),
  );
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

/** A program that ends at once with `status`, without ever starting. */
function endedProcess(status: number): EventEmitter {
  const child = new EventEmitter();
  setImmediate(() => child.emit('close', status, null));
  return child;
}

async function runDeliverBin(args: readonly string[], runtimeRoot: string): Promise<DeliverRunResult> {
  const previous = process.env['ARCHITECT_OS_RUNTIME_ROOT'];
  process.env['ARCHITECT_OS_RUNTIME_ROOT'] = runtimeRoot;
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
    const status = await runDelivery(args);
    return { status, stdout, stderr };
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
  assert.match(text, /raw JSON/i, 'skill must forbid showing raw JSON to the human');
  assert.match(text, /SHA-256/i, 'skill must forbid showing SHA-256 digests to the human');
  assert.match(text, /no decision file/i, 'skill must say there is no decision file to show, write or pass');
  assert.doesNotMatch(text, /decision\.json/, 'skill must not name a decision file');
  assert.match(text, /specimens\.json/, 'skill must mention hiding specimens.json');
  assert.match(text, /ARCHITECT_OS_STEP_EVIDENCE/, 'skill must mention hiding ARCHITECT_OS_STEP_EVIDENCE');
  assert.match(text, /type `approve` themselves/, 'skill must leave the approval to the human');
  assert.match(text, /never hash/i, 'skill must forbid self-hashing the Spec bundle');
  assert.doesNotMatch(text, /--[a-z]/, 'skill must use the tools, never the options of a command line');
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
  function (cmd: string, code: string) {
    assert.equal(cmd, 'admit auto');
    assert.equal(code, 'ADMIT_SPECIMENS_DISAGREE');
    this.state['deliverWs'] = createWorkspace('admit-auto-refuse');
  },
);

Given('a stubbed Architect OS deliver workspace where pass 1 is refused and pass 2 passes', function () {
  this.state['deliverWs'] = createWorkspace('relaunch-pass-2');
});

Given('a stubbed Architect OS deliver workspace where the pass 12 is the first that passes', function () {
  this.state['deliverWs'] = createWorkspace('relaunch-pass-12');
});

Given(
  'a stubbed Architect OS deliver workspace where step:next refuses with {string}',
  function (code: string) {
    this.state['deliverWs'] = createWorkspace(`relaunch-${code}`);
  },
);

Given('a stubbed Architect OS deliver workspace where record.json carries a traversal kept.run', function () {
  this.state['deliverWs'] = createWorkspace('unsafe-kept-run');
});

Given('a stubbed Architect OS deliver workspace where step refuses with code 2', function () {
  this.state['deliverWs'] = createWorkspace('step-refuse-2');
});

When('architect-os-deliver runs {string} with a relative launcher path', async function (subcommand: string) {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  this.state['deliverResult'] = await runDeliverBin(
    [
      subcommand,
      '--launcher',
      './relative/launcher',
      '--step',
      'add-widget',
      '--feature',
      'Add widget',
      '--request-out',
      ws.requestOut,
      '--policy-out',
      ws.policyOut,
    ],
    ws.runtimeRoot,
  );
});

When(
  'architect-os-deliver runs {string} against the symlinked launcher',
  async function (subcommand: string) {
    const ws = stored<DeliverWorkspace>(this, 'deliverWs');
    this.state['deliverResult'] = await runDeliverBin(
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
  },
);

function requestWith(
  ws: DeliverWorkspace,
  subcommand: string,
  more: readonly string[] = [],
): Promise<DeliverRunResult> {
  return runDeliverBin(
    [
      subcommand,
      '--launcher',
      ws.launcher,
      '--step',
      'add-widget',
      '--feature',
      'Add widget support',
      ...more,
      '--request-out',
      ws.requestOut,
      '--policy-out',
      ws.policyOut,
    ],
    ws.runtimeRoot,
  );
}

When(
  'the operator passes {string} the retired option {string}',
  async function (subcommand: string, option: string) {
    const ws = stored<DeliverWorkspace>(this, 'deliverWs');
    this.state['deliverResult'] = await requestWith(ws, subcommand, [option, 'chosen']);
  },
);

Given('the Spec pin of the launcher is {string}', function (state: string) {
  const file = join(stored<DeliverWorkspace>(this, 'deliverWs').launcher, 'tools/define/producer.json');
  const contents: Record<string, string> = { 'not JSON': '{', 'without the server': '{"files":{}}' };
  if (state === 'missing') rmSync(file);
  else writeFileSync(file, contents[state]!);
});

When('architect-os-deliver runs {string} with default models', async function (subcommand: string) {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  this.state['deliverResult'] = await requestWith(ws, subcommand);
});

When('architect-os-deliver runs {string} with {string}', async function (subcommand: string, flag: string) {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  this.state['deliverResult'] = await runDeliverBin(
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
      flag,
    ],
    ws.runtimeRoot,
  );
});

When(
  'architect-os-deliver runs {string} with a non-Anthropic model preset',
  async function (subcommand: string) {
    const ws = stored<DeliverWorkspace>(this, 'deliverWs');
    const badPreset = join(ws.staging, 'bad-models.json');
    writeFileSync(
      badPreset,
      JSON.stringify({
        version: 1,
        planning: {
          drafter: { provider: 'openai', model: 'gpt-6.2-astra' },
          reviewer: { provider: 'anthropic', model: 'claude-opus-5-5' },
          panel_reviewer: { provider: 'anthropic', model: 'claude-sonnet-5-5' },
        },
        execution: {
          build: { provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'medium' },
          build_fast: { provider: 'anthropic', model: 'claude-haiku-5-5', effort: 'medium' },
          review: { provider: 'anthropic', model: 'claude-opus-5-5', effort: 'medium' },
        },
      }),
      'utf8',
    );
    this.state['deliverResult'] = await runDeliverBin(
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
        '--model-preset',
        badPreset,
      ],
      ws.runtimeRoot,
    );
  },
);

When('architect-os-deliver runs the planning and delivery wrappers', async function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const answerFile = join(ws.staging, 'answer.json');
  writeFileSync(answerFile, '{}', 'utf8');
  const runs = [
    await runDeliverBin(
      [
        'plan-start',
        '--launcher',
        ws.launcher,
        '--worktree',
        ws.worktree,
        '--session',
        'sess-1',
        '--request',
        ws.defineFile,
      ],
      ws.runtimeRoot,
    ),
    await runDeliverBin(
      [
        'plan-resume',
        '--launcher',
        ws.launcher,
        '--worktree',
        ws.worktree,
        '--session',
        'sess-1',
        '--request',
        ws.defineFile,
        '--answer',
        answerFile,
      ],
      ws.runtimeRoot,
    ),
    await runDeliverBin(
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
    await runDeliverBin(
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
    await runDeliverBin(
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
    await runDeliverBin(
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

When('architect-os-deliver runs {string}', async function (subcommand: string) {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  if (subcommand === 'admit') {
    this.state['deliverResult'] = await runDeliverBin(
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
    this.state['deliverResult'] = await runDeliverBin(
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
  'the generated request JSON matches the default Anthropic planning models and the Spec pin of the launcher',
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
    const authority = { account: 'operator' };
    assert.deepEqual(JSON.parse(call.args.at(-1)), {
      input: {
        bundle_sha256: ws.bundleSha256,
        feature_description: 'Add widget support',
        plan_step: 'add-widget',
        prd_context: 'feature',
        session_limit_seconds: 21_600,
        drafter: authority,
        reviewer: authority,
      },
      buildLimit: 21_600,
      reviewLimit: 21_600,
    });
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
    // The Spec server the launcher installed, never a directory the caller names.
    const producer = join(ws.launcher, '.spec-producer');
    const planned = ['plan:spec', '--', 'start', 'sess-1', producer, ws.defineFile];
    assert.deepEqual(lines[0]!.args.slice(6), planned);
    planned[2] = 'resume';
    assert.deepEqual(lines[1]!.args.slice(6), [...planned, join(ws.staging, 'answer.json')]);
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
    const payload = JSON.parse(result.stdout) as { status: string; passes_run: number; costUsd: number };
    assert.equal(payload.status, expectedStatus);
    assert.equal(payload.passes_run, expectedPasses);
    const last = `add-widget-p${expectedPasses}`;
    assert.deepEqual(
      { ...payload, costUsd: 0, durationSeconds: 0 },
      {
        status: 'passed',
        step: last,
        passes_run: expectedPasses,
        record: `steps/${last}/record.json`,
        commit: '2'.repeat(40),
        costUsd: 0,
        durationSeconds: 0,
      },
    );
    // 0.12 for each refused pass, 0.34 for the one that passed.
    assert.equal(payload.costUsd.toFixed(2), (0.12 * (expectedPasses - 1) + 0.34).toFixed(2));
    assert.ok(
      'durationSeconds' in payload &&
        typeof payload.durationSeconds === 'number' &&
        payload.durationSeconds > 0,
    );
    const lines = readFileSync(ws.logFile, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { args: string[]; receipt: string | null });
    // The first pass, then step:next, admit next and step for each pass after it.
    assert.equal(lines.length, 1 + 3 * (expectedPasses - 1));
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
    assert.deepEqual(
      { ...payload, durationSeconds: 0 },
      {
        status: expectedStatus,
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

When('the operator supplies explicit feature preparation settings', async function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const preset = join(ws.staging, 'chosen-models.json');
  copyFileSync(join(ROOT, 'tools/plan/models.json'), preset);
  this.state['deliverResult'] = await runDeliverBin(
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
      '--request-out',
      ws.requestOut,
      '--policy-out',
      ws.policyOut,
      '--model-preset',
      preset,
      '--prd-context',
      'bug',
      '--request-size',
      'tiny',
      '--account',
      ' design-account ',
      '--quota',
      '3',
      '--session-limit',
      '15',
      '--verdict-cap',
      '4',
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
    input: {
      bundle_sha256: ws.bundleSha256,
      feature_description: 'Add a navigation shortcut',
      plan_step: 'add-widget',
      prd_context: 'bug',
      request_size: 'tiny',
      session_limit_seconds: 15,
      verdict_cap: 4,
      drafter: authority,
      reviewer: authority,
    },
    buildLimit: 30,
    reviewLimit: 20,
  });
});

When(
  'the adapter hands off the approval prompt with terminal input {string} and output {string}',
  async function (input: string, output: string) {
    const ws = stored<DeliverWorkspace>(this, 'deliverWs');
    // Model terminal availability, not input: the fixture never reads an answer or writes a decision.
    const inputDescriptor = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    const outputDescriptor = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
    Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: input === 'terminal' });
    Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: output === 'terminal' });
    try {
      this.state['deliverResult'] = await runDeliverBin(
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

When('the operator names an occupied specimens output', async function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  const occupied = join(ws.staging, 'specimens.json');
  writeFileSync(occupied, 'operator notes', { mode: 0o600 });
  this.state['deliverResult'] = await runDeliverBin(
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

Then(
  'every subcommand refuses a selection of operator summaries by name and launches nothing',
  async function () {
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
    const launch = mock.method(childProcess, 'spawn', () => endedProcess(2));
    try {
      syncBuiltinESMExports();
      for (const subcommand of ['admit', 'run-step', 'plan-summary', 'deliver'])
        for (const selection of [
          ['--share-documents', ws.staging],
          ['--share-condition', request],
          ['--share-documents', ws.staging, '--share-condition', request],
        ])
          assert.deepEqual(await runDeliverBin([subcommand, ...common, ...selection], ws.runtimeRoot), {
            status: 2,
            stdout: '',
            stderr: 'architect-os-deliver: ADMIT_PUBLICATION_ARGUMENT\n',
          });
      assert.equal(launch.mock.callCount(), 0);
    } finally {
      launch.mock.restore();
      syncBuiltinESMExports();
    }
  },
);

function admitWithSpecimens(ws: DeliverWorkspace, specimens: string): Promise<DeliverRunResult> {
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

When('the operator names a new specimens output in the private staging directory', async function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  this.state['specimensOut'] = join(ws.staging, 'specimens.json');
  this.state['deliverResult'] = await admitWithSpecimens(ws, join(ws.staging, 'specimens.json'));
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

When('the operator names an empty specimens output', async function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  this.state['specimensOut'] = join(ws.staging, 'specimens.json');
  this.state['deliverResult'] = await admitWithSpecimens(ws, '');
});

When('the operator names a relative specimens output', async function () {
  const ws = stored<DeliverWorkspace>(this, 'deliverWs');
  // The name is read against the working directory: this case gives itself an empty one, so that it neither depends
  // on what the caller holds nor leaves a file there.
  const cwd = process.cwd();
  const own = mkdtempSync(join(realpathSync(tmpdir()), 'relative-output-'));
  this.state['specimensOut'] = join(own, 'specimens.json');
  process.chdir(own);
  try {
    this.state['deliverResult'] = await admitWithSpecimens(ws, './specimens.json');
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

When(
  'architect-os-deliver is given the path of a decision file for {string}',
  async function (subcommand: string) {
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
    this.state['deliverResult'] = await runDeliverBin(
      [subcommand, '--launcher', ws.launcher, ...sources, ...args[subcommand]!],
      ws.runtimeRoot,
    );
  },
);

Then('the plugin skill helps capture an intent without deciding it', function () {
  const text = stored<string>(this, 'pluginSkillText');
  assert.match(
    text,
    /\$\{CLAUDE_PLUGIN_ROOT\}\/templates\/intent\.md/,
    'skill must start from the shipped template',
  );
  assert.match(text, /AskUserQuestion/, 'skill must ask the originator, not answer for them');
  assert.match(text, /0700/, 'skill must keep the draft in a private directory');
  assert.match(text, /`request` tool as `intent`/, 'skill must hand the file to the host');
  assert.match(text, /refus/i, 'skill must leave the decision to the host refusal');
  assert.match(text, /never commit/i, 'skill must not publish the draft');
});

When('architect-os-deliver runs "request" with intent flags {string}', async function (shape: string) {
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
  this.state['deliverResult'] = await runDeliverBin(
    [
      'request',
      '--launcher',
      ws.launcher,
      '--step',
      'add-widget',
      ...flags[shape]!,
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
  async function (mode: string, input: string, output: string, expected: string) {
    const ws = stored<DeliverWorkspace>(this, 'deliverWs');
    // Observe the launcher's descriptor contract without ever starting a real operator session.
    const launch = mock.method(childProcess, 'spawn', () => endedProcess(0));
    const streams = [process.stdin, process.stderr] as const;
    const original = streams.map((s) => Object.getOwnPropertyDescriptor(s, 'isTTY'));
    try {
      syncBuiltinESMExports();
      streams.forEach((s, i) =>
        Object.defineProperty(s, 'isTTY', { configurable: true, value: [input, output][i] === 'terminal' }),
      );
      const result = await runDeliverBin(
        [
          'plan-' + mode,
          '--launcher',
          ws.launcher,
          '--worktree',
          ws.worktree,
          '--session',
          'sess-1',
          '--request',
          ws.defineFile,
        ],
        ws.runtimeRoot,
      );
      assert.equal(result.status, 0, result.stderr);
      assert.equal(launch.mock.callCount(), 1);
      const opts = launch.mock.calls[0]!.arguments[2] as SpawnOptions;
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
