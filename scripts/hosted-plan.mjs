// @ts-check
import './require-run.mjs';
import { explained } from './refused-stage.mjs';
import { approvedSourceFiles } from './openai-agent.mjs';
import { createHash } from 'node:crypto';
import {
  acceptedIntent,
  planningProof,
  reviewFolder,
  StepNameSchema,
  STEP_ARTIFACT_MAX_BYTES,
  SPEC_DOCUMENT,
} from '@architect-os/contracts';
import { runHostedPlan } from '../tools/define/dist/src/planning.js';
import { readSpecStage } from '../tools/plan/dist/src/application/spec-stage.js';
import { packPlanStage, readPlanStage } from '../tools/plan/dist/src/application/plan-stage.js';
import { readStepInputs } from '../tools/plan/dist/src/infrastructure/step-inputs.js';

/**
 * @typedef {Parameters<typeof runHostedPlan>} Transport
 * @typedef {{
 *   node: Transport[0], specRoot: Transport[1], session: Transport[2],
 *   decision: Transport[3], reader: Transport[4], settings: Transport[5], model: Transport[6],
 *   form: import('@architect-os/contracts').PlanForm, policy: Uint8Array,
 *   onRefusal: (session: string, refusal: import('./refused-stage.mjs').RefusedStage) => void
 * }} HostedPlanInput
 */

/** @param {Transport[3]} decision @param {Transport[4]} reader */
async function specFiles({ step, execution_sha }, reader) {
  const folder = reviewFolder(step) + '/';
  /** @type {Record<string, Uint8Array>} */
  const spec = {};
  for (const name of [SPEC_DOCUMENT, 'define.json', 'define-review.json']) {
    const path = folder + name;
    const bytes = await reader.file(execution_sha, path, STEP_ARTIFACT_MAX_BYTES);
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > STEP_ARTIFACT_MAX_BYTES)
      throw Error('PLAN_SPEC_FILE_INVALID');
    spec[path] = Buffer.from(bytes);
  }
  return spec;
}

/** Validate the launcher's policy before any turn and retain the exact bytes for publication.
 * @param {Uint8Array} bytes
 */
function launcherPolicy(bytes) {
  try {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > STEP_ARTIFACT_MAX_BYTES) throw Error();
    const policy = Buffer.from(bytes);
    readStepInputs(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(policy));
    return policy;
  } catch {
    throw Error('PLAN_POLICY_INVALID');
  }
}

/**
 * The host owns the reviewed decision, trusted launcher settings, model authority and publication.
 * A failed review or an invalid source never returns a publishable package.
 * @param {HostedPlanInput} input
 * @param {Transport[8]} [mode]
 */
export async function generateHostedPlan(input, mode = 'start') {
  const { node, specRoot, session, reader, model, form, onRefusal } = input;
  const { decision, settings } = structuredClone({ decision: input.decision, settings: input.settings });
  const { step, execution_sha, accepted } = decision;
  if (
    !StepNameSchema.safeParse(step).success ||
    !/^[0-9a-f]{40}$/.test(execution_sha) ||
    !acceptedIntent.safeParse(accepted).success
  )
    throw Error('PLAN_DECISION_INVALID');
  const policy = launcherPolicy(input.policy);
  const spec = await specFiles(decision, reader);
  const expected = {
    step,
    accepted_intent_v1: accepted,
    define_grounding_sha256: decision.define_grounding_sha256,
    spec,
    policy,
    readStepInputs,
    drafter: settings.drafter.route,
    reviewer: settings.reviewer.route,
    policy_skills: planningProof(settings),
  };
  const { define, review } = readSpecStage(expected, spec, form);
  // The transport already binds configuration and both reviewed texts. Bind the launcher policy too.
  const journal = session + '-' + createHash('sha256').update(policy).digest('hex');
  const source = { define, review };
  const result = await explained(
    journal,
    onRefusal,
    () => runHostedPlan(node, specRoot, journal, decision, reader, settings, model, source, mode),
    'plan_reviewed',
  );
  if (result.status !== 'plan_reviewed') throw Error('PLAN_REVIEW_REQUIRED');
  const files = packPlanStage(expected, result, form);
  const { run_id, prepared } = readPlanStage(expected, files, form);
  if (decision.provider === 'openai') approvedSourceFiles(prepared);
  return { files, run_id, transport_run_id: result.transport_run_id, step };
}
