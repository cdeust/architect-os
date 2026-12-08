import { z } from 'zod';

export function parsePlanProposal(raw: unknown) {
  const text = z.string().trim().min(1);
  return z
    .strictObject({
      step: text,
      objective: text,
      verification: text,
      acceptance_ids: z.array(text).min(1),
    })
    .parse(raw);
}

export function parsePlanPolicy(raw: unknown) {
  return z
    .strictObject({
      step: z.unknown(),
      // z.record ignores an own __proto__ key. Reject it before parsing the question map.
      scout_questions: z
        .unknown()
        .refine((value) => !Object.hasOwn(Object(value), '__proto__'))
        .pipe(
          z.record(
            z.string(),
            z.string().refine((text) => text.trim() !== ''),
          ),
        ),
    })
    .parse(raw);
}

const approvalDigest = () => z.string().regex(/^[a-f0-9]{64}$/);

/**
 * The decision that approves a Plan, as `plan approve` records it in the host authority directory (journal, §172):
 * version 2 alone, the digest of the execution manifest and that of the Markdown the operator was shown.
 */
export function planApprovalDecisionSchema() {
  return z.strictObject({
    version: z.literal(2),
    decision: z.literal('approve'),
    approval_sha256: approvalDigest(),
    document_sha256: approvalDigest(),
  });
}

export type PlanApprovalDecision = z.infer<ReturnType<typeof planApprovalDecisionSchema>>;

/**
 * The approval a sealed admission receipt carries. Version 1 stays readable for the receipts sealed before §172 alone:
 * no decision of that version is recorded, and no new receipt seals one.
 */
export function planApprovalReceiptSchema() {
  return z.discriminatedUnion('version', [
    z.strictObject({
      version: z.literal(1),
      decision: z.literal('approve'),
      approval_sha256: approvalDigest(),
    }),
    planApprovalDecisionSchema(),
  ]);
}

export type PlanApprovalReceipt = z.infer<ReturnType<typeof planApprovalReceiptSchema>>;

/** ai-architect-mcp-spec packages/orchestration/src/verified-plan.ts, verified_plan_v1. */
export function parseVerifiedPlanReply(content: readonly unknown[]) {
  const [part] = z.tuple([z.object({ type: z.literal('text'), text: z.string() })]).parse(content);
  const sha = z.string().regex(/^[a-f0-9]{64}$/);
  return z
    .strictObject({
      verified_plan: z.strictObject({
        version: z.literal(1),
        run_id: z.string(),
        define_sha256: sha,
        proposal_sha256: sha,
        plan_sha256: sha,
        proposal: z.unknown().transform(parsePlanProposal),
      }),
    })
    .parse(JSON.parse(part.text));
}

const reviewSha = z.string().regex(/^[a-f0-9]{64}$/);
const planActor = z.strictObject({
  provider: z.enum(['anthropic', 'openai', 'google']),
  model: z.string().regex(/^[a-z0-9][a-z0-9._:-]*$/),
});
const asWritten = z.string().refine((text) => text.trim().length > 0);
const clearAxis = z.strictObject({
  status: z.literal('clear'),
  citations: z.array(z.strictObject({ source_id: asWritten, quote: asWritten })),
});
const exactPlan = z.strictObject({
  step: asWritten,
  objective: asWritten,
  verification: asWritten,
  acceptance_ids: z.array(asWritten).min(1),
});
const planReview = z
  .strictObject({
    reviewed_plan: z.strictObject({
      version: z.literal(1),
      run_id: z.string(),
      define_sha256: reviewSha,
      proposal_sha256: reviewSha,
      plan_sha256: reviewSha,
      proposal: exactPlan,
      drafter: planActor,
      reviewer: planActor,
      verdict: z.strictObject({ plan_sha256: reviewSha, status: z.literal('clear'), findings: z.tuple([]) }),
    }),
    define_review: z.strictObject({
      version: z.literal(1),
      define_sha256: reviewSha,
      input_sha256: reviewSha,
      drafter: planActor,
      reviewer: planActor,
      axes: z.strictObject({ scope_creep: clearAxis, missing_edge_case: clearAxis }),
    }),
  })
  // Each review is of another model than its draft; the provider may be shared and the sessions stay in Spec's ledger
  // (ai-architect-mcp-spec, reviewed-plan.ts: the reply names each role by its route alone).
  .refine(
    ({ reviewed_plan: plan, define_review: define }) =>
      plan.drafter.model !== plan.reviewer.model &&
      define.drafter.model !== define.reviewer.model &&
      plan.define_sha256 === define.define_sha256 &&
      plan.verdict.plan_sha256 === plan.plan_sha256,
  );

export function parseReviewedPlan(raw: unknown) {
  return planReview.parse(raw);
}

export function parseReviewedPlanReply(content: readonly unknown[]) {
  const [part] = z.tuple([z.object({ type: z.literal('text'), text: z.string() })]).parse(content);
  return parseReviewedPlan(JSON.parse(part.text));
}
