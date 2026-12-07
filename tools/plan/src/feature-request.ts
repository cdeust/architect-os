import { lstatSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { specPlanningConfig } from '@architect-os/contracts';
import { insideCheckout, parseStepPolicy } from '@architect-os/sandbox';
import { checkPrivateDirectory } from '@architect-os/sandbox/state-journal';
import { preflightStepPolicy } from './infrastructure/admission.js';
import { loadModelPreset } from './infrastructure/model-preset.js';

interface RequestProcess {
  readonly argv: readonly string[];
  readonly stdout: { write(s: string): unknown };
  readonly stderr: { write(s: string): unknown };
}

const serialize = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

class OutputRefusal extends Error {}

// The caller chooses two new files in one existing private host directory, never in the target checkout.
// Exclusive writes refuse an occupied path. If the second publication fails, remove only the first created here.
function publish(requestPath: string, policyPath: string, request: unknown, policy: unknown): void {
  const parent = dirname(requestPath);
  if (!isAbsolute(requestPath) || !isAbsolute(policyPath)) {
    throw new OutputRefusal('FEATURE_OUTPUT_ABSOLUTE_REQUIRED');
  }
  if (resolve(requestPath) !== requestPath || resolve(policyPath) !== policyPath) {
    throw new OutputRefusal('FEATURE_OUTPUT_CANONICAL_REQUIRED');
  }
  if (parent !== dirname(policyPath)) throw new OutputRefusal('FEATURE_OUTPUT_PARENT_MISMATCH');
  checkPrivateDirectory(parent, lstatSync(parent, { bigint: true }).dev);
  if (insideCheckout(parent)) throw new OutputRefusal('FEATURE_OUTPUT_INSIDE_CHECKOUT');
  const options = { mode: 0o600, flag: 'wx' } as const;
  writeFileSync(requestPath, serialize(request), options);
  try {
    writeFileSync(policyPath, serialize(policy), options);
  } catch (error) {
    unlinkSync(requestPath);
    throw error;
  }
}

/** Host-side preparation for the installed delivery client. No model session and no admission receipt. */
export function runFeatureRequest(proc: RequestProcess, check = preflightStepPolicy): number {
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
  let preset: ReturnType<typeof loadModelPreset>;
  try {
    preset = loadModelPreset(presetPath === '' ? undefined : presetPath);
  } catch {
    return fail('MODEL_PRESET_INVALID');
  }
  const selected = mode === 'fast' ? preset.execution.build_fast : preset.execution.build;
  let request: ReturnType<typeof specPlanningConfig.parse>;
  let step: ReturnType<typeof parseStepPolicy>;
  try {
    const { input, buildLimit, reviewLimit } = JSON.parse(descriptor);
    request = specPlanningConfig.parse({
      ...input,
      drafter: { ...input.drafter, route: preset.planning.drafter },
      reviewer: { ...input.reviewer, route: preset.planning.reviewer },
    });
    step = parseStepPolicy({
      build: { ...selected, limitSeconds: buildLimit },
      // `acceptance` applies the general review; Step reserves correctness labels for cross-provider review.
      reviews: [{ name: 'acceptance', ...preset.execution.review, limitSeconds: reviewLimit }],
    });
  } catch {
    return fail('FEATURE_REQUEST_INVALID');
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
      models: {
        drafter: request.drafter.route.model,
        plan_reviewer: request.reviewer.route.model,
        build: selected.model,
        review: preset.execution.review.model,
      },
    })}\n`,
  );
  return 0;
}
