import { z } from 'zod';
import { policyProof } from './policy-skills.js';

/** The form of the name of a model, of any provider: what a route names, and what a usage record keeps as it is. */
export const MODEL_NAME = /^[a-z0-9][a-z0-9._:-]*$/;

export const specRoute = z.strictObject({
  provider: z.enum(['openai', 'google', 'anthropic']),
  model: z.string().regex(MODEL_NAME),
});
const id = z.string().min(1);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const specInvocation = z.object({
  invocation_id: id,
  subagent_type: id,
  description: z.string(),
  prompt: z.string().min(1),
  model: id,
  model_route: specRoute,
  isolation: z.literal('none'),
  effort: z.enum(['low', 'medium', 'high']).optional(),
});
// Only this projection of a blocked verdict may reach the public job log. A test or DDL claim ID
// can contain a private name, so Spec sends null and its position in the extracted claims instead.
// Source: Spec ClaimSchema, VerdictSchema and Define's requirement and acceptance ID grammars.
const blockedClaim = z.strictObject({
  claim_type: z.enum([
    'architecture',
    'performance',
    'correctness',
    'security',
    'data_model',
    'test_coverage',
    'story_point_arithmetic',
    'fr_traceability',
    'risk',
    'acceptance_criteria_completeness',
    'cross_file_consistency',
  ]),
  claim_id: z
    .string()
    .regex(/^(?:AC|FR|NFR)-[0-9]{1,9}$/)
    .nullable(),
  ordinal: z.int().positive(),
  verdict: z.enum(['PASS', 'SPEC-COMPLETE', 'NEEDS-RUNTIME', 'INCONCLUSIVE', 'FAIL']),
});
export const specDefineRefusal = z.strictObject({
  blocked_claims: z.array(blockedClaim).min(1),
});

export const specHostAction = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('spawn_subagents'),
    purpose: z.enum(['draft', 'judge', 'review', 'probe']),
    batch_id: id,
    invocations: z.array(specInvocation).min(1),
  }),
  z.object({
    kind: z.literal('ask_user'),
    question_id: id,
    header: z.string(),
    description: z.string(),
    options: z.array(z.object({ label: id, description: z.string().optional() })).nullable(),
    multi_select: z.boolean().default(false),
  }),
  z.object({
    kind: z.literal('write_file'),
    path: id,
    content: z.string(),
    // Older pinned producers send one unpaged write without a digest.
    content_sha256: digest.optional(),
  }),
  z
    .object({
      kind: z.literal('done'),
      summary: z.string(),
      outcome: z.object({
        status: z.enum(['passed', 'needs_attention']),
        reasons: z.array(z.string()),
      }),
      define_refusal_v1: specDefineRefusal.optional(),
    })
    .refine(({ define_refusal_v1, outcome }) => !define_refusal_v1 || outcome.status === 'needs_attention'),
  z.object({ kind: z.literal('failed'), reason: z.string(), step: id }),
]);
export type SpecHostAction = z.infer<typeof specHostAction>;
export type SpecInvocation = z.infer<typeof specInvocation>;
export type SpecRoute = z.infer<typeof specRoute>;

export const specRunId = z.string().regex(/^run_[a-z0-9]+_[a-z0-9]+$/);
const offset = z.number().int().nonnegative();
export const specActionPage = z.object({
  run_id: specRunId,
  action: specHostAction,
  __page: z.object({
    offset,
    count: offset,
    total: offset,
    next_offset: offset.nullable(),
    action_sha256: digest.optional(),
  }),
});
/**
 * A piece of the text of a reply too long for one answer of the producer. Offsets count UTF-16 code units, as the length
 * of a string does, and each piece names the digest of the whole text.
 * source: ai-architect-mcp-spec, packages/mcp-server/src/text-page.ts (`TextPage`).
 */
export const specTextPage = z.object({
  run_id: specRunId,
  text: z.string().min(1),
  __page: z.object({
    offset,
    count: offset,
    total: offset,
    next_offset: offset.nullable(),
    text_sha256: digest,
  }),
});
/**
 * The host's receipt for one reply: the route that served it and the session it answered in. Field names and the
 * alphabet of the session are Spec's `PlanReceiptSchema` (ai-architect-mcp-spec,
 * packages/orchestration/src/types/plan-review.ts): printable ASCII without spaces, of any length.
 */
export const specReceipt = specRoute.extend({ session_id: z.string().regex(/^[\x21-\x7e]+$/) });
export type SpecReceipt = z.infer<typeof specReceipt>;
// A native success preserves its exact output bytes. A refusal contains only its diagnostic.
const nonblank = z.string().regex(/\S/);
const modelReceipt = z.union([
  z.strictObject({ invocation_id: id, raw_text: nonblank, model_receipt: specReceipt }),
  z.strictObject({ invocation_id: id, error: nonblank }),
]);
export const specHostResult = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('subagent_batch_result'),
    batch_id: id,
    responses: z.array(modelReceipt),
  }),
  z.object({ kind: z.literal('user_answer'), question_id: id, selected: z.array(id), freeform: z.string() }),
  // Optional only when decoding existing v1 journals. The driver always emits a digest.
  z.object({ kind: z.literal('file_written'), path: id, bytes: offset, content_sha256: digest.optional() }),
]);
export type SpecHostResult = z.infer<typeof specHostResult>;

/**
 * Billing belongs to the dispatcher: the subscription or an API key on a workstation (§283), the subscription alone in
 * a hosted job (§420).
 */
export const specBilling = z.enum(['subscription', 'api-key']);
export type SpecBilling = z.infer<typeof specBilling>;

const authority = z.strictObject({
  route: specRoute,
  account: id,
  billing: specBilling,
  /**
   * The model sessions one run may start on this account, when the operator wants fewer than the account allows.
   * Without it the run ends by its own rule: the producer stops when a pass repairs nothing more (journal §426).
   */
  quota: z.number().int().positive().safe().optional(),
});
/** Private input pointer, not evidence of acceptance. Never sent to Spec or any model. */
const intentSource = z.strictObject({ path: z.string().startsWith('/'), source_sha256: digest });
/** Only these two digests of the operator's decision cross the Spec boundary. */
export const acceptedIntent = z.strictObject({ source_sha256: digest, feature_sha256: digest });
export type AcceptedIntent = z.infer<typeof acceptedIntent>;

export const specPlanningConfig = z
  .strictObject({
    bundle_sha256: digest,
    feature_description: z.string().trim().min(1),
    intent_source: intentSource.optional(),
    policy_source: z
      .strictObject({
        path: z.string().startsWith('/'),
        worktree: z.string().startsWith('/'),
        proof: z.union([policyProof, z.strictObject({ target_sha256: digest, skills: z.literal('none') })]),
      })
      .optional(),
    plan_step: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
    prd_context: z
      .enum(['proposal', 'feature', 'bug', 'incident', 'poc', 'mvp', 'release', 'cicd'])
      .optional(),
    request_size: z.enum(['tiny', 'standard']).optional(),
    /** How long one model session of the run may last, in whole seconds: the operator's bound, required, no default. */
    session_limit_seconds: z.number().int().positive(),
    /**
     * The judge verdicts one run may ask for, when the operator wants to bound them: a reviewed planning run judges
     * every claim and never samples, so a Define with more claims stops it. Without it every claim is judged, in as many
     * batches as they fill. Spec's `PlanningRequestSchema.verdict_cap`, given to the bundle as `PRD_GEN_PLAN_VERDICT_CAP`.
     */
    verdict_cap: z.number().int().positive().safe().optional(),
    drafter: authority,
    reviewer: authority,
    panel_reviewer: authority.optional(),
  })
  // Independence is another model, in another session (the host checks the sessions of the receipts); the provider may
  // be shared. Spec's `PlanningRequestSchema`, same commit: owner decision of 30 November 2026.
  .refine(
    ({ drafter, reviewer, panel_reviewer }) =>
      drafter.route.model !== reviewer.route.model &&
      (!panel_reviewer ||
        (panel_reviewer.route.model !== reviewer.route.model &&
          panel_reviewer.route.model !== drafter.route.model)),
  );
export type SpecPlanningConfig = z.infer<typeof specPlanningConfig>;
export type SpecAccount = z.infer<typeof authority>;

// An explicitly empty declaration binds the target in the private request only.
export function planningProof(config: Pick<SpecPlanningConfig, 'policy_source'>) {
  const proof = config.policy_source?.proof;
  return proof && 'commit' in proof ? proof : undefined;
}

export const specHostAnswer = z.strictObject({
  run_id: specRunId,
  action_sha256: digest,
  selected: z.array(id),
  freeform: z.string(),
});
export type SpecHostAnswer = z.infer<typeof specHostAnswer>;

export const specHostJournal = z.strictObject({
  version: z.literal(1),
  config_sha256: digest,
  accepted_intent_v1: acceptedIntent.optional(),
  define_grounding_sha256: digest.optional(),
  /** The admitted run that wrote it last, for a hosted Plan: only this one reads its projection again. */
  admission_sha256: digest.optional(),
  policy_skills: policyProof.optional(),
  run_id: specRunId.optional(),
  terminal: z
    .strictObject({
      define_sha256: digest,
      reviewed_plan_sha256: digest,
    })
    .optional(),
  history: z.array(
    z.object({
      action: specHostAction,
      phase: z.enum(['pending', 'dispatching', 'submitting', 'acknowledged']),
      reservations: z.array(id),
      receipts: z.array(modelReceipt),
      /** The turns no model read, for a limit or an overload: only they are asked when the run resumes. */
      waiting: z.array(id).min(1).optional(),
      result: specHostResult.optional(),
    }),
  ),
});
export type SpecHostJournal = z.infer<typeof specHostJournal>;
