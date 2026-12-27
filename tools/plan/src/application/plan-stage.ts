import { isDeepStrictEqual } from 'node:util';
import {
  parseReviewedPlan,
  PLAN_DOCUMENT,
  reviewFolder,
  specRunId,
  StepNameSchema,
  type PlanForm,
} from '@architect-os/contracts';
import { preparePlan, type StepInputs } from './prepare.js';
import { readSpecStage, type SpecStageExpectation } from './spec-stage.js';
import { missingPlanSection, renderPlanSummary } from './summary.js';

type StageFiles = Readonly<Record<string, Uint8Array>>;

/** Git supplies the three approved Spec blobs. Only the launcher supplies the policy and its reader. */
export interface PlanStageExpectation extends SpecStageExpectation {
  readonly spec: StageFiles;
  readonly policy: Uint8Array;
  readonly readStepInputs: (policy: string) => StepInputs;
}

interface ReviewedPlan {
  readonly status: 'plan_reviewed';
  readonly run_id: string;
  readonly transport_run_id: string;
  readonly step: string;
  readonly reviewed_plan: string;
}

function invalid(): never {
  throw Error('PLAN_STAGE_INVALID');
}

function checked(expected: PlanStageExpectation, proposal: string, form: PlanForm) {
  try {
    const { define, step, run_id, receipt } = readSpecStage(expected, expected.spec, form);
    const policy = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(expected.policy);
    // Workstation observations stay private. Hosted Plan has its own trusted reservation.
    if (Object.hasOwn(JSON.parse(policy), 'grounding')) return invalid();
    const sources = { define, proposal, policy };
    // preparePlan verifies the reviewed projection, its binding to Define and the order of the criteria.
    // Check the original serialization too, since parsing alone would silently drop duplicate keys.
    const raw = JSON.parse(proposal);
    const { define_review, reviewed_plan } = parseReviewedPlan(raw);
    if (
      JSON.stringify(raw) + '\n' !== proposal ||
      reviewed_plan.proposal.step !== step ||
      !isDeepStrictEqual(define_review, receipt.define_review) ||
      !isDeepStrictEqual(reviewed_plan.policy_skills, expected.policy_skills) ||
      !isDeepStrictEqual(reviewed_plan.drafter, expected.drafter) ||
      !isDeepStrictEqual(reviewed_plan.reviewer, expected.reviewer)
    )
      return invalid();
    const prepared = preparePlan(sources, expected.readStepInputs(policy), form);
    if (missingPlanSection(prepared, form) !== undefined) return invalid();
    const prefix = reviewFolder(step) + '/';
    const files = {
      [prefix + PLAN_DOCUMENT]: Buffer.from(renderPlanSummary(prepared, form)),
      [prefix + 'reviewed-plan.json']: Buffer.from(proposal),
      [prefix + 'policy.json']: Buffer.from(policy),
    };
    return { files, source: { run_id, step, sources, prepared } };
  } catch {
    // A refused receipt or policy may contain private material.
    return invalid();
  }
}

/** Publish only the public receipt, the exact policy and the page that binds their hashes. */
export function packPlanStage(
  expected: PlanStageExpectation,
  result: ReviewedPlan,
  form: PlanForm,
): StageFiles {
  if (
    result.status !== 'plan_reviewed' ||
    result.step !== expected.step ||
    !specRunId.safeParse(result.transport_run_id).success ||
    result.transport_run_id === result.run_id
  )
    return invalid();
  const { files, source } = checked(expected, result.reviewed_plan, form);
  if (source.run_id !== result.run_id) return invalid();
  return files;
}

/** Rebuild from trusted inputs. In particular, never execute a policy supplied by the Plan commit. */
export function readPlanStage(expected: PlanStageExpectation, files: StageFiles, form: PlanForm) {
  if (!StepNameSchema.safeParse(expected.step).success) return invalid();
  const bytes = files[reviewFolder(expected.step) + '/reviewed-plan.json'];
  if (!bytes) return invalid();
  const checkedPlan = checked(expected, Buffer.from(bytes).toString('utf8'), form);
  const paths = Object.keys(files);
  const entries = Object.entries(checkedPlan.files);
  if (
    paths.length !== entries.length ||
    !entries.every(([name, value]) => paths.includes(name) && value.equals(files[name]!))
  )
    return invalid();
  return checkedPlan.source;
}
