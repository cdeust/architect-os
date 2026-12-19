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
  z.object({
    kind: z.literal('done'),
    summary: z.string(),
    outcome: z.object({
      status: z.enum(['passed', 'needs_attention']),
      reasons: z.array(z.string()),
    }),
  }),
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
 * The host's receipt for one reply: the route that served it and the session it answered in. Field names, the session
 * bound and its alphabet are Spec's `PlanReceiptSchema` (ai-architect-mcp-spec 557f8ab,
 * packages/orchestration/src/types/plan-review.ts): printable ASCII without spaces, at most 128 characters.
 */
export const specReceipt = specRoute.extend({ session_id: z.string().regex(/^[\x21-\x7e]{1,128}$/) });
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
 * How the host pays the turns of a planning account: `subscription` under the OAuth of Claude Code, `api-key` under the
 * operator's API key. The host derives it from its Claude mode (`hostBilling`, `ARCHITECT_OS_CLAUDE_AUTH`), never from
 * the operator's descriptor, and the dispatcher serves only the accounts billed as its host pays (journal 283).
 */
export const specBilling = z.enum(['subscription', 'api-key']);
export type SpecBilling = z.infer<typeof specBilling>;

const authority = z.strictObject({
  route: specRoute,
  account: id,
  billing: specBilling,
  quota: z.number().int().positive().safe(),
});
/** Private input pointer, not evidence of acceptance. Never sent to Spec or any model. */
const intentSource = z.strictObject({ path: z.string().startsWith('/'), source_sha256: digest });
/** Only these two digests of the operator's decision cross the Spec boundary. */
const acceptedIntent = z.strictObject({ source_sha256: digest, feature_sha256: digest });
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
     * How many judge verdicts the producer's self-check may ask for, the operator's bound: a positive whole number,
     * required, no default. A reviewed planning run judges every claim and never samples, so more claims stop it; the
     * verdicts travel in batched judge sessions, which `quota` counts. Spec's `PlanningRequestSchema.verdict_cap`,
     * given to the bundle as `PRD_GEN_PLAN_VERDICT_CAP`.
     */
    verdict_cap: z.number().int().positive().safe(),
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
export function planningProof(config: SpecPlanningConfig) {
  const proof = config.policy_source?.proof;
  return proof && 'commit' in proof ? proof : undefined;
}

/**
 * The question Spec stops on once its review of the Define is done (journal §333): the host shows the specification,
 * the operator types `accept` or not at the terminal, and the host answers `accept` or `stop`. Spec's contract, byte
 * for byte (ai-architect-mcp-spec #494, packages/orchestration/src/define-acceptance.ts, DEFINE_ACCEPTANCE_QUESTION):
 * the same for every run and every Define.
 */
export const DEFINE_ACCEPTANCE = 'define_acceptance';
export const DEFINE_ACCEPTANCE_QUESTION = {
  kind: 'ask_user',
  question_id: DEFINE_ACCEPTANCE,
  header: 'Accept the specification?',
  description:
    'The independent review passed this specification; read it with get_pipeline_state format ' +
    'define_handoff_v1, then accept it to draft the Plan from it unchanged, or stop to end the run.',
  options: [
    { label: 'accept', description: 'Draft the Plan from this specification' },
    { label: 'stop', description: 'End this run; the specification is not accepted' },
  ],
  multi_select: false,
} as const;

// The producer refused this input before allocating a run. Do not retain or print its message.
const refusalCode = z.literal('plan_policy_too_large');
export const specPolicyBudgetRefusal = z.strictObject({
  error: z.strictObject({ code: refusalCode, message: id }),
});

export const specHostJournal = z.strictObject({
  version: z.literal(1),
  config_sha256: digest,
  accepted_intent_v1: acceptedIntent.optional(),
  policy_skills: policyProof.optional(),
  start_refusal: refusalCode.optional(),
  run_id: specRunId.optional(),
  /** The Define the operator accepted at the terminal, and the `spec.md` the host committed for it (journal §333). */
  define_acceptance: z
    .strictObject({ answer: z.literal('accept'), define_sha256: digest, spec_sha256: digest })
    .optional(),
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
      result: specHostResult.optional(),
    }),
  ),
});
export type SpecHostJournal = z.infer<typeof specHostJournal>;
