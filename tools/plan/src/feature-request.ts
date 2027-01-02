import { createHash } from 'node:crypto';
import { unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { specPlanningConfig, type IntentForm } from '@architect-os/contracts';
import { hostBilling, parseStepPolicy, readPlanningTarget, requireLocalDocker } from '@architect-os/sandbox';
import { provedIn } from '@architect-os/sandbox/proved-decisions';
import { preflightStepPolicy } from './infrastructure/admission.js';
import { loadModelPreset } from './infrastructure/model-preset.js';
import { IntentFileRefusal, loadIntentForm, readIntentFile } from './infrastructure/forms.js';
import { OutputRefusal, requirePrivateOutputs } from './infrastructure/private-output.js';
import { canonicalIntent, intentProvider, parseIntent } from '@architect-os/contracts';

interface RequestProcess {
  readonly argv: readonly string[];
  /** The host's environment: its Claude mode (`ARCHITECT_OS_CLAUDE_AUTH`) gives the billing of every account. */
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly stdout: { write(s: string): unknown };
  readonly stderr: { write(s: string): unknown };
}

const serialize = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

// The caller chooses two new files in one existing private host directory, never in the target checkout.
// Exclusive writes refuse an occupied path. If the second publication fails, remove only the first created here.
function publish(requestPath: string, policyPath: string, request: unknown, policy: unknown): void {
  requirePrivateOutputs('FEATURE_OUTPUT', [requestPath, policyPath]);
  const options = { mode: 0o600, flag: 'wx' } as const;
  writeFileSync(requestPath, serialize(request), options);
  try {
    writeFileSync(policyPath, serialize(policy), options);
  } catch (error) {
    unlinkSync(requestPath);
    throw error;
  }
}

type FeatureStep = Parameters<typeof preflightStepPolicy>[0];

/** Every local OpenAI role needs a usable Docker host before the launcher checks its evidence. */
export function preflightFeature(
  step: FeatureStep,
  runtime: string,
  verify: (step: FeatureStep) => void = preflightStepPolicy,
  docker: (root: string) => void = requireLocalDocker,
) {
  if ([step.build, ...step.reviews].some((role) => role.provider === 'openai')) docker(runtime);
  verify(step);
}

/**
 * Host-side preparation for the installed delivery client. No model session and no admission receipt. The feature is
 * either a description (`input.feature_description`) or an intent file (`intent`, absolute), never both: the host reads
 * the intent in the form of `tools/plan/intent-form.json`, refuses by name what it lacks, and gives Spec its canonical
 * text as the description (journal, §191). The committed target of the launcher is that of this checkout unless a
 * scenario names a launcher checkout of its own (`launcherTarget`, `readPlanningTarget`).
 */
export function runFeatureRequest(
  proc: RequestProcess,
  check: (step: FeatureStep, runtime: string) => void = preflightFeature,
  readForm: () => IntentForm = loadIntentForm,
  launcherTarget?: Parameters<typeof readPlanningTarget>[2],
): number {
  const [mode, requestPath, policyPath, presetPath, descriptor, ...extra] = proc.argv.slice(3);
  const fail = (reason: string): number => {
    proc.stderr.write(`architect-os plan feature-request: ${reason}\n`);
    return 2;
  };
  if (
    (mode !== 'normal' && mode !== 'fast') ||
    !requestPath ||
    !policyPath ||
    presetPath === undefined ||
    !descriptor ||
    extra.length !== 0 ||
    (presetPath !== '' && !isAbsolute(presetPath))
  )
    return fail('FEATURE_REQUEST_USAGE');
  let billing: ReturnType<typeof hostBilling>;
  try {
    billing = hostBilling(proc.env);
  } catch {
    return fail('FEATURE_CLAUDE_AUTH_INVALID');
  }
  let preset: ReturnType<typeof loadModelPreset>;
  try {
    preset = loadModelPreset(presetPath === '' ? undefined : presetPath);
  } catch {
    return fail('MODEL_PRESET_INVALID');
  }
  const selected = mode === 'fast' ? preset.execution.build_fast : preset.execution.build;
  // The descriptor is checked below, field by field and by `specPlanningConfig`.
  let parsed: ReturnType<typeof JSON.parse>;
  try {
    parsed = JSON.parse(descriptor);
    // Only the canonical reader below may derive the source pointer, never the descriptor; only the host's Claude mode
    // gives the billing of an account, never the descriptor (journal 283).
    if (
      parsed.input.intent_source !== undefined ||
      parsed.input.policy_source !== undefined ||
      parsed.input.drafter?.billing !== undefined ||
      parsed.input.reviewer?.billing !== undefined
    )
      return fail('FEATURE_REQUEST_INVALID');
  } catch {
    return fail('FEATURE_REQUEST_INVALID');
  }
  // The size of the change is the operator's choice, never a default: Spec's default, standard, drafts an eleven-section
  // PRD whose own review refuses it past 50 000 characters, and a tiny change asks four questions instead of eight
  // (docs/design/journal/280.md, from §278). The contract keeps it optional so that a request written before still
  // resumes; only a new request must name it.
  if (parsed.input.request_size === undefined) return fail('FEATURE_REQUEST_SIZE_REQUIRED');
  const requested: unknown = parsed.provider;
  if (requested !== undefined && requested !== 'anthropic' && requested !== 'openai')
    return fail('FEATURE_PROVIDER_UNAVAILABLE');
  const roles = [...Object.values(preset.planning), selected, preset.execution.review];
  const usesOpenAI = requested === 'openai' || roles.some((role) => role.provider === 'openai');
  if (usesOpenAI && parsed.intent === undefined) return fail('OPENAI_INTENT_REQUIRED');
  const matches = (provider: string) => roles.every((role) => role.provider === provider);
  if (requested !== undefined && !matches(requested)) return fail('FEATURE_INTENT_PROVIDER_MISMATCH');
  let described:
    Pick<ReturnType<typeof specPlanningConfig.parse>, 'feature_description' | 'intent_source'> | undefined;
  if (parsed.intent !== undefined) {
    const { intent } = parsed;
    if (typeof intent !== 'string' || !isAbsolute(intent) || parsed.input.feature_description !== undefined)
      return fail('FEATURE_REQUEST_INVALID');
    let form: IntentForm;
    try {
      form = readForm();
    } catch {
      return fail('INTENT_FORM_INVALID');
    }
    let text: string;
    try {
      text = readIntentFile(intent);
    } catch (error) {
      return fail(error instanceof IntentFileRefusal ? error.message : 'INTENT_FILE_REFUSED');
    }
    try {
      const approved = parseIntent(form, text);
      const provider = intentProvider(approved);
      const routeMatches = provider === undefined ? !usesOpenAI : matches(provider);
      if (
        provedIn('planning_route')('selection', { configured: true, billingMatches: true, routeMatches }) !==
        'selected'
      )
        return fail('FEATURE_INTENT_PROVIDER_MISMATCH');
      if (
        provider === 'openai' &&
        (billing !== 'subscription' ||
          parsed.input.drafter?.account !== 'openai-subscription' ||
          parsed.input.reviewer?.account !== 'openai-subscription')
      )
        return fail('OPENAI_SUBSCRIPTION_REQUIRED');
      described = {
        feature_description: canonicalIntent(form, approved),
        intent_source: { path: intent, source_sha256: createHash('sha256').update(text).digest('hex') },
      };
    } catch (error) {
      // parseIntent throws only its named refusals (packages/contracts/src/intent.ts).
      return fail((error as Error).message);
    }
  }
  // Admission binds the Step to a target, so the request reads it first: what the target requires is known before any
  // model runs, never after the approval (docs/design/journal/280.md).
  if (parsed.target === undefined && parsed.worktree === undefined) return fail('FEATURE_TARGET_REQUIRED');
  let policy_source: ReturnType<typeof specPlanningConfig.parse>['policy_source'];
  let current: ReturnType<typeof readPlanningTarget>;
  {
    const { target, worktree } = parsed;
    try {
      current = readPlanningTarget(target, worktree, launcherTarget);
      policy_source = { path: target, worktree, proof: current.policy.proof };
    } catch (error) {
      return fail(
        error instanceof Error && error.message === 'SPEC_POLICY_TOO_LARGE'
          ? error.message
          : 'FEATURE_POLICY_INVALID',
      );
    }
  }
  // A check the target requires by its name alone has no command the policy could hold: the requester declares it in
  // the target, the one source of that command.
  const { declared, undeclared } = current.checks;
  if (undeclared.length > 0) return fail(`FEATURE_TARGET_CHECK_UNDECLARED: ${undeclared.join(', ')}`);
  // Nothing would judge the change before delivery: no check of the Step, and no gate (journal §280).
  if (declared.length === 0 && !current.gated) return fail('FEATURE_TARGET_CHECKS_REQUIRED');
  let request: ReturnType<typeof specPlanningConfig.parse>;
  let step: ReturnType<typeof parseStepPolicy>;
  try {
    const { input, buildLimit, reviewLimit } = parsed;
    request = specPlanningConfig.parse({
      ...input,
      ...described,
      ...(policy_source && { policy_source }),
      drafter: { ...input.drafter, billing, route: preset.planning.drafter },
      reviewer: { ...input.reviewer, billing, route: preset.planning.reviewer },
      // The panel judges under the reviewer's account, so that one account keeps one quota for every role.
      panel_reviewer: { ...input.reviewer, billing, route: preset.planning.panel_reviewer },
    });
    step = parseStepPolicy({
      build: { ...selected, limitSeconds: buildLimit },
      // `acceptance` applies the general review; Step reserves correctness labels for cross-provider review.
      reviews: [{ name: 'acceptance', ...preset.execution.review, limitSeconds: reviewLimit }],
      // The checks the target declares, as it writes them: admission compares the Step's to these.
      checks: declared,
    });
  } catch {
    return fail('FEATURE_REQUEST_INVALID');
  }
  try {
    check(step, proc.env.ARCHITECT_OS_RUNTIME_ROOT!);
  } catch (error) {
    if (error instanceof Error && /^ADMIT_[A-Z_]+$/.test(error.message)) return fail(error.message);
    return fail('FEATURE_ROUTE_UNVERIFIED');
  }
  try {
    publish(requestPath, policyPath, request, { step, scout_questions: {} });
  } catch (error) {
    return fail(error instanceof OutputRefusal ? error.message : 'FEATURE_OUTPUT_REFUSED');
  }
  proc.stdout.write(
    `${JSON.stringify({
      status: 'prepared',
      request: requestPath,
      policy: policyPath,
      // Who pays the planning turns, as the operator's Claude mode says, before any session (journal 283).
      billing,
      models: {
        drafter: request.drafter.route.model,
        plan_reviewer: request.reviewer.route.model,
        plan_panel_reviewer: preset.planning.panel_reviewer.model,
        build: selected.model,
        review: preset.execution.review.model,
      },
    })}\n`,
  );
  return 0;
}
