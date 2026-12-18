import { spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

const STEP_NAME_RE = /^[a-z][a-z0-9-]{0,31}$/;
const RUN_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
// The reviewed source pin ships inside this plugin. Neither the worktree nor the
// installed producer supplies it. Only a request resolves it, never a resume.
const SPEC_REVISION = '7df94ea4253baf047260dcd6299187a891b7b033';
const SPEC_BUNDLE_SHA256 = 'be72832de0f7f352b12d3b7e10e46ee9ba6294de0215d0856666bcbabe725035';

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
    if ((name === 'bundle-sha256' || name === 'spec-revision') && flags.has(name)) {
      return { ok: false, error: 'SPEC_PIN_CONFLICT' };
    }
    if ((name === 'share-documents' || name === 'share-condition') && flags.has(name))
      return { ok: false, error: 'ADMIT_PUBLICATION_ARGUMENT' };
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

function requestBundleSha256(flags) {
  if (!flags.has('spec-revision')) return requireBundleSha256(flags.get('bundle-sha256'));
  if (flags.has('bundle-sha256')) throw new Error('SPEC_PIN_CONFLICT');
  if (flags.get('spec-revision') !== SPEC_REVISION) throw new Error('SPEC_REVISION_UNKNOWN');
  return requireBundleSha256(SPEC_BUNDLE_SHA256);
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
  const bundleSha256 = requestBundleSha256(flags);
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

  // No billing: the host names it from its Claude mode (ARCHITECT_OS_CLAUDE_AUTH), and refuses a descriptor that does.
  const authority = { account, quota };
  // The descriptor is sent as JSON: a key whose value is undefined (`intent` without --intent, `request_size` without
  // --request-size) is left out of it by JSON.stringify.
  const descriptor = {
    intent,
    ...(flags.has('target') || flags.has('worktree')
      ? {
          target: requireAbsolutePath(flags.get('target'), 'Delivery target path'),
          worktree: requireAbsolutePath(flags.get('worktree'), 'Worktree path'),
        }
      : {}),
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
  // The host (not the model) confirms a private intent before its first Define. A non-terminal
  // caller still gets the named refusal; legacy text and resume require no confirmation.
  const result = runAos(launcher, worktree, 'plan:spec', args, {
    inherit: mode === 'start' && process.stdin.isTTY && process.stderr.isTTY,
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return result.status;
}

// The approval of a Plan is recorded by the host issuer in its authority directory and read there (journal, §172): a
// decision path is never taken, and an old command line that still passes one is refused by name, not ignored.
function decisionArgument(flags) {
  return flags.has('decision') || flags.has('decision-out');
}

function handlePlan(action, flags) {
  if (decisionArgument(flags)) return fail('PLAN_DECISION_ARGUMENT_REFUSED');
  const launcher = verifyLauncher(flags.get('launcher'));
  const defineFile = requireAbsolutePath(flags.get('define'), 'Define file path');
  const planFile = requireAbsolutePath(flags.get('plan'), 'Plan file path');
  const policyFile = requireAbsolutePath(flags.get('policy'), 'Policy file path');
  const args = [action, defineFile, planFile, policyFile];

  if (action === 'approve') {
    if (!process.stdin.isTTY || !process.stdout.isTTY) return fail('PLAN_APPROVAL_TERMINAL_REQUIRED');
    const result = runAos(launcher, launcher.launcherDir, 'plan', args, { inherit: true });
    return result.status;
  }
  if (action === 'materialize') {
    args.push(requireAbsolutePath(flags.get('step-folder'), 'Step folder path'));
  }
  const result = runAos(launcher, launcher.launcherDir, 'plan', args);
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return result.status;
}

function handleAdmit(flags) {
  if (decisionArgument(flags)) return fail('ADMIT_DECISION_ARGUMENT_REFUSED');
  const launcher = verifyLauncher(flags.get('launcher'));
  const defineFile = requireAbsolutePath(flags.get('define'), 'Define file path');
  const planFile = requireAbsolutePath(flags.get('plan'), 'Plan file path');
  const policyFile = requireAbsolutePath(flags.get('policy'), 'Policy file path');
  const stepFolder = requireAbsolutePath(flags.get('step-folder'), 'Step folder path');
  const worktree = requireAbsolutePath(flags.get('worktree'), 'Worktree path');
  const targetFile = requireAbsolutePath(flags.get('target'), 'Delivery target path');
  const explicitSpecimens = flags.get('specimens-out');
  const sharing = flags.has('share-documents') || flags.has('share-condition');
  if (sharing && explicitSpecimens !== undefined) return fail('ADMIT_PUBLICATION_ARGUMENT');

  const sources = [defineFile, planFile, policyFile];
  const step = [stepFolder, worktree, targetFile];
  // By default the host derives and compares the proof in memory. Only an explicit export
  // requires a second call: the host writes the file and checks that very file at issuance.
  let args = ['auto', ...sources, ...step];
  if (explicitSpecimens !== undefined) {
    const path = requireAbsolutePath(explicitSpecimens, 'Specimens output path');
    const proof = runAos(launcher, launcher.launcherDir, 'admit', [
      'proof',
      ...sources,
      ...step,
      '--out',
      path,
    ]);
    if (proof.status !== 0) {
      process.stderr.write(proof.stderr);
      return proof.status;
    }
    args = [...sources, path, ...step];
  }
  if (sharing) {
    const condition = flags.get('share-condition');
    if (!condition) return fail('ADMIT_PUBLICATION_ARGUMENT');
    const directory = requireAbsolutePath(flags.get('share-documents'), 'Public extracts folder');
    return runAos(
      launcher,
      launcher.launcherDir,
      'admit',
      [...args, '--share-documents', condition, directory],
      { inherit: true },
    ).status;
  }
  const issued = runAos(launcher, launcher.launcherDir, 'admit', args);
  process.stdout.write(issued.stdout);
  process.stderr.write(issued.stderr);
  return issued.status;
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
  if (subcommand !== 'admit' && (parsed.flags.has('share-documents') || parsed.flags.has('share-condition')))
    return fail('ADMIT_PUBLICATION_ARGUMENT');
  if (subcommand !== 'request' && (parsed.flags.has('spec-revision') || parsed.flags.has('bundle-sha256'))) {
    return fail('SPEC_PIN_REQUEST_ONLY');
  }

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
