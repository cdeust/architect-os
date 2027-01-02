import { spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

const STEP_NAME_RE = /^[a-z][a-z0-9-]*$/;
const RUN_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
// Ship the reviewed producer from tools/define/producer.json and keep the interactive pin.
// Only an explicit request resolves a revision. The installed bundle never supplies its own pin.
const SPEC_BUNDLES = new Map([
  [
    'd83e584117aab795e7fb2fb858d68d4647d1e390',
    'ea460bd453c8eb1bfe02da53bf27cacfde076408ce2018b606d99debd3c48fc9',
  ],
  [
    '2ef5006e3575d58d1e522b448583ac000561327d',
    '9593d12890b6a87b1f4d7412d30acbd2cfd1e23000bf9db698d39379cd84905c',
  ],
]);

function fail(message, code = 2) {
  process.stderr.write(`architect-os-deliver: ${message}\n`);
  return code;
}

function parseFlags(argv) {
  const flags = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      return { ok: false, error: `unexpected positional argument: ${token}` };
    }
    const name = token.slice(2);
    const next = argv[i + 1];
    if (flags.has(name)) {
      if (name === 'bundle-sha256' || name === 'spec-revision')
        return { ok: false, error: 'SPEC_PIN_CONFLICT' };
      if (name !== 'prd-context' || flags.get(name) !== next)
        return { ok: false, error: `duplicate option: --${name}` };
    }
    if (name === 'fast' || name === 'draft' || name === 'resume-reviewed') {
      flags.set(name, undefined);
      continue;
    }
    if (next === undefined || next.startsWith('--')) {
      return { ok: false, error: `missing value for --${name}` };
    }
    flags.set(name, next);
    i += 1;
  }
  return { ok: true, flags };
}

function requireAbsolutePath(value, label) {
  if (!value || !isAbsolute(value)) {
    throw new Error(`${label} must be absolute.`);
  }
  return value;
}

function requireRuntimeRoot() {
  const root = process.env['ARCHITECT_OS_RUNTIME_ROOT'];
  if (!root || !isAbsolute(root))
    throw new Error('ARCHITECT_OS_RUNTIME_ROOT must be set to an absolute path.');
  return root;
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
  const digest = SPEC_BUNDLES.get(flags.get('spec-revision'));
  if (!digest) throw new Error('SPEC_REVISION_UNKNOWN');
  return requireBundleSha256(digest);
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
    stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', options.progress ? 'inherit' : 'pipe'],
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

function handleRequest(flags) {
  const launcher = verifyLauncher(flags.get('launcher'));
  const step = flags.get('step');
  if (!step || !STEP_NAME_RE.test(step)) {
    throw new Error('Step name must match ^[a-z][a-z0-9-]*$.');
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
  const account = (flags.get('account') ?? 'operator').trim();
  if (!account) throw new Error('Account must be non-empty.');
  const provider = flags.get('provider');
  if (provider === 'openai') {
    if (!intent) throw new Error('OPENAI_INTENT_REQUIRED');
    if (account !== 'openai-subscription') throw new Error('OPENAI_SUBSCRIPTION_REQUIRED');
    requireAbsolutePath(flags.get('model-preset'), 'OpenAI model preset path');
  } else if (provider !== undefined && provider !== 'anthropic') {
    throw new Error('FEATURE_PROVIDER_UNAVAILABLE');
  }
  // The operator may count the turns. Without a count, the largest the contract admits stops no run.
  const quota = requirePositiveInt(flags.get('quota'), '--quota', Number.MAX_SAFE_INTEGER);
  const buildLimit = requirePositiveInt(flags.get('build-limit'), '--build-limit', 900);
  const reviewLimit = requirePositiveInt(flags.get('review-limit'), '--review-limit', 600);

  // No billing: the host names it from its Claude mode (ARCHITECT_OS_CLAUDE_AUTH), and refuses a descriptor that does.
  const authority = { account, quota };
  // The descriptor is sent as JSON: a key whose value is undefined (`intent` without --intent, `request_size` without
  // --request-size) is left out of it by JSON.stringify.
  const descriptor = {
    intent,
    provider,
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
      drafter: authority,
      reviewer: authority,
    },
    buildLimit,
    reviewLimit,
  };
  const result = runAos(launcher, launcher.launcherDir, 'plan', [
    'feature-request',
    flags.has('fast') ? 'fast' : 'normal',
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
  const grounded = mode === 'grounded';
  const args = grounded
    ? [
        session,
        specRoot,
        requestFile,
        requireAbsolutePath(flags.get('codebase'), 'Codebase binary path'),
        requireAbsolutePath(flags.get('policy'), 'Policy file path'),
      ]
    : [mode, session, specRoot, requestFile];
  const answerFile = flags.get('answer');
  if (answerFile !== undefined) {
    args.push(requireAbsolutePath(answerFile, 'Answer file path'));
  }
  // The host (not the model) confirms a private intent before its first Define. A non-terminal
  // caller still gets the named refusal; legacy text and resume require no confirmation.
  const result = runAos(launcher, worktree, grounded ? 'plan:grounded' : 'plan:spec', args, {
    inherit: mode !== 'resume' && process.stdin.isTTY && process.stderr.isTTY,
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

function handleRunStep(flags, passed) {
  const launcher = verifyLauncher(flags.get('launcher'));
  const worktree = requireAbsolutePath(flags.get('worktree'), 'Worktree path');
  const initialFolder = requireAbsolutePath(flags.get('step-folder'), 'Step folder path');
  const initialReceipt = requireAbsolutePath(flags.get('receipt'), 'Admission receipt path');
  const stagingDir = flags.get('staging-dir')
    ? requireAbsolutePath(flags.get('staging-dir'), 'Staging directory path')
    : dirname(initialFolder);

  const runtimeRoot = requireRuntimeRoot();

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
      if (passed) return passed(currentStep);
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
    throw new Error('Step name must match ^[a-z][a-z0-9-]*$.');
  }
  const args = [step];
  const until = flags.get('until');
  if (flags.has('draft')) {
    if (until !== undefined) throw new Error('--draft cannot be combined with --until.');
    args.push('--draft');
  }
  if (until !== undefined) {
    if (until !== 'ci') throw new Error('--until only accepts "ci".');
    args.push('--until', 'ci');
  }
  const result = runAos(launcher, worktree, 'deliver', args);
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return result.status;
}

// One host invocation, with stdin closed throughout. Only the host can approve planning or issue a Step.
function handleOpenAIDelivery(flags) {
  const launcher = verifyLauncher(flags.get('launcher'));
  const absolute = (name) => requireAbsolutePath(flags.get(name), name);
  const worktree = absolute('worktree');
  const staging = absolute('staging-dir');
  const session = flags.get('session');
  if (!session || !RUN_ID_RE.test(session)) return fail('SPEC_SESSION_INVALID');
  // A corrective pass needs the retained Step state. Check its root before any planning or review.
  requireRuntimeRoot();
  const planning = runAos(
    launcher,
    worktree,
    'plan:grounded',
    [
      session,
      absolute('spec-root'),
      absolute('request'),
      absolute('codebase'),
      absolute('policy'),
      '--review-pulls',
      ...(flags.has('resume-reviewed') ? ['--resume-reviewed'] : []),
    ],
    { progress: true },
  );
  if (planning.status !== 0) return planning.status;
  const approved = parseJsonLine(planning.stdout);
  if (
    approved?.status !== 'approved' ||
    typeof approved.step !== 'string' ||
    !STEP_NAME_RE.test(approved.step)
  )
    return fail('PLAN_NOT_APPROVED');
  const sources = [approved.define, approved.reviewed_plan, approved.policy].map((path) =>
    requireAbsolutePath(path, 'Reviewed source'),
  );
  const folder = join(staging, approved.step);
  const target = join(launcher.launcherDir, 'tools/deliver/targets/architect-os.json');
  const materialized = runAos(launcher, launcher.launcherDir, 'plan', ['materialize', ...sources, folder]);
  if (materialized.status !== 0) return fail(extractRefusalCode(materialized.stderr), materialized.status);
  const inputs = parseJsonLine(materialized.stdout);
  if (inputs?.status !== 'materialized' || inputs.folder !== folder) return fail('PLAN_PUBLISH_REFUSED');
  const admission = runAos(launcher, launcher.launcherDir, 'admit', [
    'auto',
    ...sources,
    folder,
    worktree,
    target,
  ]);
  if (admission.status !== 0) return fail(extractRefusalCode(admission.stderr), admission.status);
  const issued = parseJsonLine(admission.stdout);
  if (
    issued?.status !== 'issued' ||
    issued.step !== approved.step ||
    typeof issued.path !== 'string' ||
    !isAbsolute(issued.path)
  )
    return fail('ADMIT_RECEIPT_MISSING');
  return handleRunStep(new Map(flags).set('step-folder', folder).set('receipt', issued.path), (step) =>
    handleDeliver(new Map(flags).set('step', step).set('draft', undefined)),
  );
}

export function main(argv) {
  const [subcommand, ...rest] = argv;
  if (!subcommand) {
    return fail(
      'usage: architect-os-deliver <request|openai-delivery|plan-start|plan-resume|plan-grounded|plan-summary|plan-approve|plan-materialize|admit|run-step|deliver> [options]',
    );
  }
  const parsed = parseFlags(rest);
  if (!parsed.ok) return fail(parsed.error, 2);
  // The operator's summaries were retired (journal §282): an old command line that still selects them is refused by
  // name, never read, on every subcommand.
  if (parsed.flags.has('share-documents') || parsed.flags.has('share-condition'))
    return fail('ADMIT_PUBLICATION_ARGUMENT');
  if (subcommand !== 'request' && (parsed.flags.has('spec-revision') || parsed.flags.has('bundle-sha256'))) {
    return fail('SPEC_PIN_REQUEST_ONLY');
  }

  // Never ignore an option that changes the provider, grounding or publication mode.
  const options = (accepted) => {
    const names = new Set(accepted.split(' '));
    for (const name of parsed.flags.keys())
      if (!names.has(name)) throw new Error(`unexpected option for ${subcommand}: --${name}`);
    return parsed.flags;
  };
  try {
    switch (subcommand) {
      case 'request':
        return handleRequest(
          options(
            'launcher step feature intent target worktree spec-revision bundle-sha256 request-out policy-out prd-context request-size provider account quota build-limit review-limit model-preset fast',
          ),
        );
      case 'openai-delivery':
        return handleOpenAIDelivery(
          options('launcher worktree session spec-root request codebase policy staging-dir resume-reviewed'),
        );
      case 'plan-start':
        return handlePlanSpec('start', options('launcher worktree session spec-root request answer'));
      case 'plan-resume':
        return handlePlanSpec('resume', options('launcher worktree session spec-root request answer'));
      case 'plan-grounded':
        return handlePlanSpec(
          'grounded',
          options('launcher worktree session spec-root request codebase policy'),
        );
      case 'plan-summary':
        return handlePlan('summary', options('launcher define plan policy decision decision-out'));
      case 'plan-approve':
        return handlePlan('approve', options('launcher define plan policy decision decision-out'));
      case 'plan-materialize':
        return handlePlan(
          'materialize',
          options('launcher define plan policy decision decision-out step-folder'),
        );
      case 'admit':
        return handleAdmit(
          options(
            'launcher define plan policy decision decision-out step-folder worktree target specimens-out',
          ),
        );
      case 'run-step':
        return handleRunStep(options('launcher worktree step-folder receipt staging-dir'));
      case 'deliver':
        return handleDeliver(options('launcher worktree step until draft'));
      default:
        return fail(`unknown subcommand: ${subcommand}`, 2);
    }
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error), 2);
  }
}
