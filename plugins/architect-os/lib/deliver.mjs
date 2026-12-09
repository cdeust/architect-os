import { spawnSync } from 'node:child_process';
import {
  accessSync,
  constants,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

const STEP_NAME_RE = /^[a-z][a-z0-9-]{0,31}$/;
const RUN_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
function fail(message, code = 2) {
  process.stderr.write(`architect-os-deliver: ${message}\n`);
  return code;
}

function parseFlags(argv) {
  const flags = new Map();
  const booleans = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      return { ok: false, error: `unexpected positional argument: ${token}` };
    }
    const name = token.slice(2);
    if (name === 'fast') {
      booleans.add(name);
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      return { ok: false, error: `missing value for --${name}` };
    }
    flags.set(name, next);
    i += 1;
  }
  return { ok: true, flags, booleans };
}

function requireAbsolutePath(value, label) {
  if (!value || !isAbsolute(value)) {
    throw new Error(`${label} must be absolute.`);
  }
  return value;
}

function insideCheckout(directory) {
  // A primary checkout has a directory here and a linked worktree has a file.
  if (lstatSync(join(directory, '.git'), { throwIfNoEntry: false })) return true;
  const ancestor = dirname(directory);
  return ancestor !== directory && insideCheckout(ancestor);
}

/**
 * Where this adapter itself creates a file the operator names: a new file in an existing private host directory,
 * never in a checkout a session can write. The path is absolute and written as it resolves; its directory belongs
 * to the effective user, has mode 0700, is reached through no link, and has no `.git` in it nor above it. These are
 * the conditions the host puts on the request, the policy and the decision (tools/plan, `requirePrivateOutputs`);
 * the adapter repeats them because it runs installed, outside the launcher's packages.
 */
function requirePrivateOutput(value, label, code) {
  const path = requireAbsolutePath(value, label);
  if (resolve(path) !== path) throw new Error(`${code}_CANONICAL_REQUIRED`);
  const parent = dirname(path);
  const stat = lstatSync(parent, { throwIfNoEntry: false });
  if (
    !stat?.isDirectory() ||
    stat.uid !== process.getuid() ||
    (stat.mode & 0o7777) !== 0o700 ||
    realpathSync(parent) !== parent
  )
    throw new Error(`${code}_DIRECTORY_UNSAFE`);
  if (insideCheckout(parent)) throw new Error(`${code}_INSIDE_CHECKOUT`);
  return path;
}

function requirePositiveInt(raw, label, fallback) {
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${label} must be a positive integer.`);
  }
  return parsed;
}

function verifyLauncher(launcherArg) {
  requireAbsolutePath(launcherArg, 'Architect OS launcher path');
  let launcherReal;
  try {
    launcherReal = realpathSync(launcherArg);
  } catch {
    throw new Error('Architect OS launcher directory not found.');
  }
  const aosPath = join(launcherReal, 'aos');
  let stat;
  try {
    stat = lstatSync(aosPath);
  } catch {
    throw new Error('Executable Architect OS launcher not found (symbolic links are not accepted).');
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error('Executable Architect OS launcher not found (symbolic links are not accepted).');
  }
  try {
    accessSync(aosPath, constants.X_OK);
  } catch {
    throw new Error('Executable Architect OS launcher not found (symbolic links are not accepted).');
  }
  return { launcherDir: launcherReal, aosPath };
}

function requireBundleSha256(explicitSha) {
  if (explicitSha === undefined || explicitSha === '') {
    throw new Error('BUNDLE_SHA256_REQUIRED');
  }
  if (!SHA256_RE.test(explicitSha)) {
    throw new Error('BUNDLE_SHA256_INVALID');
  }
  return explicitSha;
}

function runAos(launcher, cwd, npmScript, scriptArgs, options = {}) {
  const args = [
    '--',
    'npm',
    '--prefix',
    launcher.launcherDir,
    'run',
    '--silent',
    npmScript,
    '--',
    ...scriptArgs,
  ];
  const env = options.extraEnv ? { ...process.env, ...options.extraEnv } : process.env;
  const result = spawnSync(launcher.aosPath, args, {
    cwd,
    env,
    encoding: options.inherit ? undefined : 'utf8',
    stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  });
  if (result.error) {
    return {
      status: 3,
      stdout: '',
      stderr: `architect-os-deliver: failed to start launcher: ${result.error.message}\n`,
    };
  }
  return {
    status: result.status ?? 3,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function handleRequest(flags, booleans) {
  const launcher = verifyLauncher(flags.get('launcher'));
  const step = flags.get('step');
  if (!step || !STEP_NAME_RE.test(step)) {
    throw new Error('Step name must match ^[a-z][a-z0-9-]{0,31}$.');
  }
  // The feature is a description (--feature) or an intent file in the form of tools/plan/intent-form.json (--intent),
  // never both. The host reads the intent and refuses by name what the form requires and it lacks (journal, §191).
  const intentFlag = flags.get('intent');
  if (intentFlag !== undefined && flags.has('feature'))
    throw new Error('FEATURE_OR_INTENT: give --feature or --intent, not both.');
  const intent = intentFlag === undefined ? undefined : requireAbsolutePath(intentFlag, 'Intent file path');
  const feature = (flags.get('feature') ?? '').trim();
  if (intent === undefined && !feature) throw new Error('Feature description or intent file is required.');
  const bundleSha256 = requireBundleSha256(flags.get('bundle-sha256'));
  const requestOut = requireAbsolutePath(flags.get('request-out'), 'Request output path');
  const policyOut = requireAbsolutePath(flags.get('policy-out'), 'Policy output path');

  const prdContext = flags.get('prd-context') ?? 'feature';
  const requestSize = flags.get('request-size');
  const account = (flags.get('account') ?? 'operator-subscription').trim();
  if (!account) throw new Error('Account must be non-empty.');
  const quota = requirePositiveInt(flags.get('quota'), '--quota', 24);
  const sessionLimit = requirePositiveInt(flags.get('session-limit'), '--session-limit', 600);
  const verdictCap = requirePositiveInt(flags.get('verdict-cap'), '--verdict-cap', 60);
  const buildLimit = requirePositiveInt(flags.get('build-limit'), '--build-limit', 900);
  const reviewLimit = requirePositiveInt(flags.get('review-limit'), '--review-limit', 600);

  const authority = { account, billing: 'subscription', quota };
  const descriptor = {
    ...(intent === undefined ? {} : { intent }),
    input: {
      bundle_sha256: bundleSha256,
      ...(intent === undefined ? { feature_description: feature } : {}),
      plan_step: step,
      prd_context: prdContext,
      request_size: requestSize,
      session_limit_seconds: sessionLimit,
      verdict_cap: verdictCap,
      drafter: authority,
      reviewer: authority,
    },
    buildLimit,
    reviewLimit,
  };
  const result = runAos(launcher, launcher.launcherDir, 'plan', [
    'feature-request',
    booleans.has('fast') ? 'fast' : 'normal',
    requestOut,
    policyOut,
    flags.get('model-preset') ?? '',
    JSON.stringify(descriptor),
  ]);
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  return result.status;
}

function handlePlanSpec(mode, flags) {
  const launcher = verifyLauncher(flags.get('launcher'));
  const worktree = requireAbsolutePath(flags.get('worktree'), 'Worktree path');
  const session = flags.get('session');
  if (!session) throw new Error('--session is required.');
  const specRoot = requireAbsolutePath(flags.get('spec-root'), 'Spec plugin root');
  const requestFile = requireAbsolutePath(flags.get('request'), 'Request file path');
  const args = [mode, session, specRoot, requestFile];
  const answerFile = flags.get('answer');
  if (answerFile !== undefined) {
    args.push(requireAbsolutePath(answerFile, 'Answer file path'));
  }
  const result = runAos(launcher, worktree, 'plan:spec', args);
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return result.status;
}

function handlePlan(action, flags) {
  const launcher = verifyLauncher(flags.get('launcher'));
  const defineFile = requireAbsolutePath(flags.get('define'), 'Define file path');
  const planFile = requireAbsolutePath(flags.get('plan'), 'Plan file path');
  const policyFile = requireAbsolutePath(flags.get('policy'), 'Policy file path');
  const args = [action, defineFile, planFile, policyFile];

  if (action === 'approve') {
    args.push(requireAbsolutePath(flags.get('decision-out'), 'Decision output path'));
    if (!process.stdin.isTTY || !process.stdout.isTTY) return fail('PLAN_APPROVAL_TERMINAL_REQUIRED');
    const result = runAos(launcher, launcher.launcherDir, 'plan', args, { inherit: true });
    return result.status;
  }
  if (action === 'materialize') {
    args.push(requireAbsolutePath(flags.get('decision'), 'Decision file path'));
    args.push(requireAbsolutePath(flags.get('step-folder'), 'Step folder path'));
  }
  const result = runAos(launcher, launcher.launcherDir, 'plan', args);
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return result.status;
}

function handleAdmit(flags) {
  const launcher = verifyLauncher(flags.get('launcher'));
  const defineFile = requireAbsolutePath(flags.get('define'), 'Define file path');
  const planFile = requireAbsolutePath(flags.get('plan'), 'Plan file path');
  const policyFile = requireAbsolutePath(flags.get('policy'), 'Policy file path');
  const decisionFile = requireAbsolutePath(flags.get('decision'), 'Decision file path');
  const stepFolder = requireAbsolutePath(flags.get('step-folder'), 'Step folder path');
  const worktree = requireAbsolutePath(flags.get('worktree'), 'Worktree path');
  const targetFile = requireAbsolutePath(flags.get('target'), 'Delivery target path');
  const explicitSpecimens = flags.get('specimens-out');

  let tempDir = null;
  // The proof the issuer compares is refused where a session or another account could replace it, before any host call.
  const specimensPath = explicitSpecimens
    ? requirePrivateOutput(explicitSpecimens, 'Specimens output path', 'SPECIMENS_OUTPUT')
    : (() => {
        tempDir = mkdtempSync(join(tmpdir(), 'aos-specimens-'));
        return join(tempDir, 'specimens.json');
      })();

  try {
    const proof = runAos(launcher, launcher.launcherDir, 'admit', [
      'proof',
      defineFile,
      planFile,
      policyFile,
      decisionFile,
      stepFolder,
      worktree,
      targetFile,
    ]);
    if (proof.status !== 0) {
      if (proof.stderr) process.stderr.write(proof.stderr);
      return proof.status;
    }
    writeFileSync(specimensPath, proof.stdout, { mode: 0o600, flag: 'wx' });

    const issued = runAos(launcher, launcher.launcherDir, 'admit', [
      defineFile,
      planFile,
      policyFile,
      decisionFile,
      specimensPath,
      stepFolder,
      worktree,
      targetFile,
    ]);
    if (issued.stdout) process.stdout.write(issued.stdout);
    if (issued.stderr) process.stderr.write(issued.stderr);
    return issued.status;
  } finally {
    if (tempDir !== null) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  }
}

function nextStepName(baseStep, passNumber) {
  const suffix = `-p${passNumber}`;
  const trimmed = baseStep.slice(0, 32 - suffix.length).replace(/-+$/u, '');
  const candidate = `${trimmed}${suffix}`;
  if (!STEP_NAME_RE.test(candidate)) {
    throw new Error('STEP_NEXT_NAME_INVALID');
  }
  return candidate;
}

function parseJsonLine(text) {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const lines = trimmed.split('\n');
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      try {
        return JSON.parse(lines[i]);
      } catch {
        // continue scanning lines
      }
    }
    return null;
  }
}

function extractRefusalCode(stderr) {
  const match = /\b((?:STEP|ADMIT|PLAN|SPEC)_[A-Z0-9_]+)\b/u.exec(stderr);
  return match ? match[1] : stderr.trim() || 'UNKNOWN_REFUSAL';
}

function handleRunStep(flags) {
  const launcher = verifyLauncher(flags.get('launcher'));
  const worktree = requireAbsolutePath(flags.get('worktree'), 'Worktree path');
  const initialFolder = requireAbsolutePath(flags.get('step-folder'), 'Step folder path');
  const initialReceipt = requireAbsolutePath(flags.get('receipt'), 'Admission receipt path');
  const stagingDir = flags.get('staging-dir')
    ? requireAbsolutePath(flags.get('staging-dir'), 'Staging directory path')
    : dirname(initialFolder);

  const runtimeRoot = process.env['ARCHITECT_OS_RUNTIME_ROOT'];
  if (!runtimeRoot || !isAbsolute(runtimeRoot)) {
    return fail('ARCHITECT_OS_RUNTIME_ROOT must be set to an absolute path.', 2);
  }

  const baseStep = basename(resolve(initialFolder));
  let currentFolder = initialFolder;
  let currentReceipt = initialReceipt;
  let passNumber = 1;
  let totalCostUsd = 0;
  const started = performance.now();
  const usage = () => ({
    costUsd: totalCostUsd === null ? null : Number(totalCostUsd.toFixed(6)),
    durationSeconds: (performance.now() - started) / 1000,
  });

  for (;;) {
    const stepResult = runAos(launcher, worktree, 'step', [currentFolder], {
      extraEnv: { ARCHITECT_OS_STEP_EVIDENCE: currentReceipt },
    });

    if (stepResult.status !== 0 && stepResult.status !== 1) {
      if (stepResult.stderr) process.stderr.write(stepResult.stderr);
      return stepResult.status;
    }

    const summary = parseJsonLine(stepResult.stdout);
    if (summary?.outcome !== (stepResult.status === 0 ? 'passed' : 'refused')) {
      if (stepResult.stderr) process.stderr.write(stepResult.stderr);
      return fail('STEP_SUMMARY_UNREADABLE', 3);
    }

    totalCostUsd =
      totalCostUsd !== null && Number.isFinite(summary.costUsd) && summary.costUsd >= 0
        ? totalCostUsd + summary.costUsd
        : null;

    const currentStep = basename(resolve(currentFolder));
    const recordRel = `steps/${currentStep}/record.json`;
    if (
      summary.record !== recordRel ||
      typeof summary.commit !== 'string' ||
      !/^[0-9a-f]{40}$/.test(summary.commit)
    )
      return fail('STEP_SUMMARY_UNREADABLE', 3);
    if (stepResult.status === 0) {
      process.stdout.write(
        `${JSON.stringify({
          status: 'passed',
          step: currentStep,
          passes_run: passNumber,
          record: recordRel,
          commit: summary.commit,
          ...usage(),
        })}\n`,
      );
      return 0;
    }

    // Refused pass: derive next pass via step:next -> admit next
    const recordAbs = join(worktree, recordRel);
    let recordJson;
    try {
      recordJson = JSON.parse(readFileSync(recordAbs, 'utf8'));
    } catch {
      return fail('STEP_RECORD_UNREADABLE', 2);
    }
    const runId = recordJson?.kept?.run;
    if (typeof runId !== 'string' || !RUN_ID_RE.test(runId)) {
      return fail('STEP_RETAINED_RUN_INVALID', 2);
    }

    const publishedDir = join(worktree, 'steps', currentStep);
    const retainedDir = join(runtimeRoot, 'state', 'steps', runId, currentStep);
    const nextPass = passNumber + 1;
    const nextName = nextStepName(baseStep, nextPass);
    const nextFolder = join(stagingDir, nextName);

    const stepNext = runAos(launcher, launcher.launcherDir, 'step:next', [
      publishedDir,
      retainedDir,
      nextFolder,
    ]);
    if (stepNext.status !== 0) {
      const reason = extractRefusalCode(stepNext.stderr);
      if (reason === 'STEP_NEXT_PASSES_EXHAUSTED') {
        process.stdout.write(
          `${JSON.stringify({
            status: 'exhausted',
            step: currentStep,
            passes_run: passNumber,
            record: recordRel,
            commit: summary.commit,
            ...usage(),
            reason,
          })}\n`,
        );
        return 1;
      }
      if (stepNext.stderr) process.stderr.write(stepNext.stderr);
      return stepNext.status;
    }

    const prepared = parseJsonLine(stepNext.stdout);
    if (prepared?.status !== 'written' || prepared.pass !== nextPass || prepared.folder !== nextFolder)
      return fail('STEP_NEXT_SUMMARY_UNREADABLE', 3);

    const admitNext = runAos(launcher, launcher.launcherDir, 'admit', [
      'next',
      currentReceipt,
      publishedDir,
      retainedDir,
      nextFolder,
      worktree,
    ]);
    if (admitNext.status !== 0) {
      if (admitNext.stderr) process.stderr.write(admitNext.stderr);
      return admitNext.status;
    }
    const issuedNext = parseJsonLine(admitNext.stdout);
    if (
      issuedNext?.status !== 'issued' ||
      issuedNext.step !== nextName ||
      typeof issuedNext.path !== 'string' ||
      !isAbsolute(issuedNext.path)
    ) {
      return fail('ADMIT_NEXT_RECEIPT_MISSING', 3);
    }

    currentFolder = nextFolder;
    currentReceipt = issuedNext.path;
    passNumber = nextPass;
  }
}

function handleDeliver(flags) {
  const launcher = verifyLauncher(flags.get('launcher'));
  const worktree = requireAbsolutePath(flags.get('worktree'), 'Worktree path');
  const step = flags.get('step');
  if (!step || !STEP_NAME_RE.test(step)) {
    throw new Error('Step name must match ^[a-z][a-z0-9-]{0,31}$.');
  }
  const args = [step];
  const until = flags.get('until');
  if (until !== undefined) {
    if (until !== 'ci') throw new Error('--until only accepts "ci".');
    args.push('--until', 'ci');
  }
  const result = runAos(launcher, worktree, 'deliver', args);
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return result.status;
}

export function main(argv) {
  const [subcommand, ...rest] = argv;
  if (!subcommand) {
    return fail(
      'usage: architect-os-deliver <request|plan-start|plan-resume|plan-summary|plan-approve|plan-materialize|admit|run-step|deliver> [options]',
    );
  }
  const parsed = parseFlags(rest);
  if (!parsed.ok) return fail(parsed.error, 2);

  try {
    switch (subcommand) {
      case 'request':
        return handleRequest(parsed.flags, parsed.booleans);
      case 'plan-start':
        return handlePlanSpec('start', parsed.flags);
      case 'plan-resume':
        return handlePlanSpec('resume', parsed.flags);
      case 'plan-summary':
        return handlePlan('summary', parsed.flags);
      case 'plan-approve':
        return handlePlan('approve', parsed.flags);
      case 'plan-materialize':
        return handlePlan('materialize', parsed.flags);
      case 'admit':
        return handleAdmit(parsed.flags);
      case 'run-step':
        return handleRunStep(parsed.flags);
      case 'deliver':
        return handleDeliver(parsed.flags);
      default:
        return fail(`unknown subcommand: ${subcommand}`, 2);
    }
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error), 2);
  }
}
