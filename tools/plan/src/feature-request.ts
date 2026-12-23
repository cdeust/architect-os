import { createHash } from 'node:crypto';
import { unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { refusedFields, specPlanningConfig, type IntentForm } from '@architect-os/contracts';
import { hostBilling, parseStepPolicy, quoted, readPlanningTarget } from '@architect-os/sandbox';
import { preflightStepPolicy } from './infrastructure/admission.js';
import { loadModelPreset } from './infrastructure/model-preset.js';
import { IntentFileRefusal, loadIntentForm, readIntentFile } from './infrastructure/forms.js';
import { OutputRefusal, requirePrivateOutputs } from './infrastructure/private-output.js';
import { canonicalIntent, parseIntent } from '@architect-os/contracts';

interface RequestProcess {
  readonly argv: readonly string[];
  /** The host's environment: its Claude mode (`ARCHITECT_OS_CLAUDE_AUTH`) gives the billing of every account. */
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly stdout: { write(s: string): unknown };
  readonly stderr: { write(s: string): unknown };
}

/**
 * What the host alone gives a request, never its descriptor: the sources it reads itself, and for each account who pays
 * (its Claude mode, journal 283) and the route (the preset). A value there would be lost, so it is refused by its name.
 */
const HOST_FIELDS = [
  'intent_source',
  'policy_source',
  'panel_reviewer',
  'drafter.billing',
  'drafter.route',
  'reviewer.billing',
  'reviewer.route',
];

/** The value at a path of names, `undefined` when one of them is missing. */
const at = (value: unknown, path: string): unknown =>
  path.split('.').reduce((held, name) => (held as Record<string, unknown> | undefined)?.[name], value);

/** `CODE: "a.b", "c"`, naming the fields refused; the code alone when nothing says which. */
const naming = (code: string, fields: readonly string[]) =>
  [code, fields.map((field) => quoted(field)).join(', ')].filter(Boolean).join(': ');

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

/**
 * Host-side preparation for the installed delivery client. No model session and no admission receipt. The feature is
 * either a description (`input.feature_description`) or an intent file (`intent`, absolute), never both: the host reads
 * the intent in the form of `tools/plan/intent-form.json`, refuses by name what it lacks, and gives Spec its canonical
 * text as the description (journal, §191). The committed target of the launcher is that of this checkout unless a
 * scenario names a launcher checkout of its own (`launcherTarget`, `readPlanningTarget`).
 */
export function runFeatureRequest(
  proc: RequestProcess,
  check = preflightStepPolicy,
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
  } catch (error) {
    return fail(naming('MODEL_PRESET_INVALID', refusedFields(error)));
  }
  const selected = mode === 'fast' ? preset.execution.build_fast : preset.execution.build;
  // The descriptor is checked below, field by field and by `specPlanningConfig`.
  let parsed: ReturnType<typeof JSON.parse>;
  try {
    parsed = JSON.parse(descriptor);
  } catch {
    return fail('FEATURE_REQUEST_INVALID');
  }
  if (typeof parsed?.input !== 'object' || parsed.input === null)
    return fail(naming('FEATURE_REQUEST_INVALID', ['input']));
  const given = HOST_FIELDS.filter((field) => at(parsed.input, field) !== undefined);
  if (given.length > 0) return fail(naming('FEATURE_REQUEST_INVALID', given));
  // The size of the change is the operator's choice, never a default: Spec's default, standard, drafts an eleven-section
  // PRD, and a tiny change asks four questions instead of eight (docs/design/journal/280.md, from §278). The contract keeps it optional so that a request written before still
  // resumes; only a new request must name it.
  if (parsed.input.request_size === undefined) return fail('FEATURE_REQUEST_SIZE_REQUIRED');
  let described:
    Pick<ReturnType<typeof specPlanningConfig.parse>, 'feature_description' | 'intent_source'> | undefined;
  if (parsed.intent !== undefined) {
    const { intent } = parsed;
    if (typeof intent !== 'string' || !isAbsolute(intent))
      return fail(naming('FEATURE_REQUEST_INVALID', ['intent']));
    if (parsed.input.feature_description !== undefined)
      return fail(naming('FEATURE_REQUEST_INVALID', ['intent', 'feature_description']));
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
      described = {
        feature_description: canonicalIntent(form, parseIntent(form, text)),
        intent_source: { path: intent, source_sha256: createHash('sha256').update(text).digest('hex') },
      };
    } catch (error) {
      // parseIntent throws only its named refusals (packages/contracts/src/intent.ts).
      return fail((error as Error).message);
    }
  }
  // Admission binds the Step to a target, so the request reads it first: what the target requires is known before any
  // model runs, never after the approval (docs/design/journal/280.md).
  const missing = ['target', 'worktree'].filter((name) => parsed[name] === undefined);
  if (missing.length > 0) return fail(naming('FEATURE_TARGET_REQUIRED', missing));
  let policy_source: ReturnType<typeof specPlanningConfig.parse>['policy_source'];
  let current: ReturnType<typeof readPlanningTarget>;
  {
    const { target, worktree } = parsed;
    try {
      current = readPlanningTarget(target, worktree, launcherTarget);
      policy_source = { path: target, worktree, proof: current.policy.proof };
    } catch {
      return fail('FEATURE_POLICY_INVALID');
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
  } catch (error) {
    return fail(naming('FEATURE_REQUEST_INVALID', refusedFields(error)));
  }
  try {
    check(step);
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
        plan_panel_reviewer: request.panel_reviewer!.route.model,
        build: selected.model,
        review: preset.execution.review.model,
      },
    })}\n`,
  );
  return 0;
}
