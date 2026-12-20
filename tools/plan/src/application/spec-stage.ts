import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  parseDefinePlanningReply,
  parseHostedDefineReview,
  SPEC_DOCUMENT,
  StepNameSchema,
  type AcceptedIntent,
  type PlanForm,
  type PolicyProof,
  type SpecRoute,
  reviewFolder,
} from '@architect-os/contracts';
import { renderSpecification } from './readable.js';

/** Supplied independently by the host from the accepted intent and trusted planning configuration. */
export interface SpecStageExpectation {
  readonly step: string;
  readonly accepted_intent_v1: AcceptedIntent;
  readonly drafter: SpecRoute;
  readonly reviewer: SpecRoute;
  readonly policy_skills?: PolicyProof;
  readonly define_grounding_sha256?: string;
}

/** The successful branch of driveHostedDefine. The two strings are the producer's files, including LF. */
interface ReviewedDefine {
  readonly status: 'define_reviewed';
  readonly run_id: string;
  readonly step: string;
  readonly define: string;
  readonly review: string;
}

/** Exactly the changed, regular blobs in the stage commit, relative to the repository root. */
type StageFiles = Readonly<Record<string, Uint8Array>>;

function invalid(): never {
  throw Error('SPEC_STAGE_INVALID');
}

// The producer writes compact JSON + LF. Keep its field order, which the schemas need not preserve.
// Checking the original serialization also refuses duplicate keys lost during JSON.parse.
function checked(expected: SpecStageExpectation, define: string, review: string, form: PlanForm) {
  try {
    const { handoff } = parseDefinePlanningReply([{ type: 'text', text: define }]);
    const receipt = parseHostedDefineReview(review);
    const { step, run_id, define_review: scope } = receipt;
    if (
      !StepNameSchema.safeParse(step).success ||
      step !== expected.step ||
      run_id !== handoff.run_id ||
      scope.drafter.model === scope.reviewer.model ||
      !isDeepStrictEqual(scope.drafter, expected.drafter) ||
      !isDeepStrictEqual(scope.reviewer, expected.reviewer) ||
      !isDeepStrictEqual(receipt.accepted_intent_v1, expected.accepted_intent_v1) ||
      !isDeepStrictEqual(receipt.policy_skills, expected.policy_skills) ||
      receipt.define_grounding_sha256 !== expected.define_grounding_sha256 ||
      scope.define_sha256 !== createHash('sha256').update(define).digest('hex') ||
      ![define, review].every((text) => JSON.stringify(JSON.parse(text)) + '\n' === text)
    )
      return invalid();
    const page = renderSpecification(form, {
      step,
      handoff,
      review: scope,
      define_sha256: scope.define_sha256,
    });
    return { page, source: { run_id, step, define, review, handoff, receipt } };
  } catch {
    // Schema diagnostics can include private material from a refused document.
    return invalid();
  }
}

/** Build the entire change for one commit. No approval or Git authority is conferred here. */
export function packSpecStage(
  expected: SpecStageExpectation,
  result: ReviewedDefine,
  form: PlanForm,
): StageFiles {
  if (result.status !== 'define_reviewed' || result.step !== expected.step) return invalid();
  const { page, source } = checked(expected, result.define, result.review, form);
  if (source.run_id !== result.run_id) return invalid();
  const prefix = reviewFolder(source.step) + '/';
  return {
    [prefix + SPEC_DOCUMENT]: Buffer.from(page),
    [prefix + 'define.json']: Buffer.from(source.define),
    [prefix + 'define-review.json']: Buffer.from(source.review),
  };
}

/** A different job reads only the approved commit's changed blobs and reconstructs its page independently. */
export function readSpecStage(expected: SpecStageExpectation, files: StageFiles, form: PlanForm) {
  if (!StepNameSchema.safeParse(expected.step).success) return invalid();
  const prefix = reviewFolder(expected.step) + '/';
  const paths = Object.keys(files);
  if (paths.length !== 3) return invalid();
  const read = (name: string) => {
    const path = prefix + name;
    if (!paths.includes(path)) return invalid();
    const bytes = files[path]!;
    if (!isUtf8(bytes)) return invalid();
    return Buffer.from(bytes).toString('utf8');
  };
  const { page, source } = checked(expected, read('define.json'), read('define-review.json'), form);
  if (page !== read(SPEC_DOCUMENT)) return invalid();
  return source;
}
