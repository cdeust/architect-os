import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A stand-in for the `aos` of an engine, for the plugin alone: it logs how it was called and answers each command as
 * the engine does, or as `mode` says it goes wrong. It starts no model and decides nothing.
 */
export function writeStubAos(launcherDir: string, logFile: string, mode: string): void {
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
  if (mode === 'plan-intent' && subArgs[0] === 'start') {
    process.stderr.write('architect-os plan:spec: SPEC_INTENT_TERMINAL_REQUIRED\\n');
    process.exit(2);
  }
  if (mode === 'plan-question' && subArgs[4] === undefined) {
    process.stdout.write(JSON.stringify({ status: 'question', run_id: 'run_1', action_sha256: 'd'.repeat(64) }) + '\\n');
    process.stderr.write('architect-os plan:spec: this command 0.10 USD\\n');
    process.exit(1);
  }
  process.stdout.write(JSON.stringify({ status: 'reviewed', define: '/tmp/d.json', reviewed_plan: '/tmp/p.json' }) + '\\n');
  process.exit(0);
}
if (scriptName === 'plan') {
  if (subArgs[0] === 'feature-request') {
    const [, mode, request, policy, presetPath, descriptor] = subArgs;
    if (presetPath && path.basename(presetPath) === 'bad-models.json') {
      process.stderr.write('architect-os plan feature-request: MODEL_PRESET_INVALID\\n');
      process.exit(2);
    }
    if (mode === 'fast') {
      process.stderr.write('architect-os plan feature-request: ADMIT_SPECIMENS_NOT_HELD\\n');
      process.exit(2);
    }
    const { input, buildLimit, reviewLimit } = JSON.parse(descriptor);
    const models = JSON.parse(fs.readFileSync(presetPath || path.join(process.cwd(), 'tools/plan/models.json'), 'utf8'));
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
  if (mode === 'step-slow') {
    // A session of the engine: a process of its own, which outlives this one unless the whole group is ended.
    const { spawn } = require('node:child_process');
    const session = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    fs.writeFileSync(path.join(process.cwd(), 'session.pid'), String(session.pid));
    process.stderr.write('session started\\n');
    return;
  }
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
  if ((mode.startsWith('relaunch-pass-2') && !stepName.endsWith('-p2')) || (mode === 'relaunch-pass-12' && !stepName.endsWith('-p12'))) {
    fs.writeFileSync(recordAbs, JSON.stringify({ outcome: 'refused', kept: { run: runId, files: {} } }));
    process.stdout.write(JSON.stringify({
      outcome: 'refused',
      record: recordRel,
      commit: '1'.repeat(40),
      costUsd: mode === 'relaunch-pass-2-unknown' ? null : 0.12,
    }) + '\\n');
    process.exit(1);
  }
  if (mode.startsWith('relaunch-STEP_NEXT_')) {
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
  if (mode.startsWith('relaunch-STEP_NEXT_')) {
    process.stderr.write('architect-os step:next: ' + mode.slice('relaunch-'.length) + '\\n');
    process.exit(2);
  }
  if (mode === 'relaunch-pass-2-null-prepared') { process.stdout.write('null\\n'); process.exit(0); }
  const nextFolder = subArgs[2];
  fs.mkdirSync(nextFolder, { recursive: true });
  process.stdout.write(JSON.stringify({
    status: mode === 'relaunch-pass-2-not-written' ? 'unknown' : 'written',
    step: path.basename(nextFolder),
    pass: mode === 'relaunch-pass-2-wrong-pass' ? 3 : Number(path.basename(nextFolder).split('-p')[1]),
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
