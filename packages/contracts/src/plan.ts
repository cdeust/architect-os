import { z } from 'zod';
import { defineGrounding } from './define-grounding.js';
import { policyProof } from './policy-skills.js';
import { acceptedIntent, MODEL_NAME, specRunId } from './spec-pipeline.js';
import { readableText, unseenCharacter } from './text.js';

/**
 * What a plan names of the repository and of its risks (Anthropic's AI-native SDLC playbook, p. 19-20: the plan names
 * the files it will touch and what could go wrong), with the rules of form of its producer, Spec
 * (ai-architect-mcp-spec, packages/orchestration/src/types/plan-review.ts, `PLAN_NAMING_RULES`), and as many of them,
 * as long, as the plan has (docs/design/journal/230.md, 492.md). Read as written: no trim, no default, an absent key
 * stays absent, so `proposal_sha256` recomputed over the parsed proposal is the one the producer signed.
 *
 * The name of the first rule a path of `files` breaks, if any. A path is data, never a pathspec, a glob or an argument
 * of a program; these rules keep it so for any reader that would forget: relative, `/` between segments, printable
 * ASCII, no `\` nor `:` (git pathspec magic, a drive), no `~` prefix, no empty, `.`, `..` segment, no `.git` segment
 * in any case (trailing dots or spaces and the short name `.git~1` included), no segment read as an option. Glob characters stay allowed: real names hold them (`[id].tsx`).
 */
export function planFileRefusal(path: string): string | undefined {
  if (!/^[\x20-\x7e]*$/.test(path)) return 'PLAN_FILE_NOT_PRINTABLE_ASCII';
  if (path.trim() !== path) return 'PLAN_FILE_BLANK_EDGE';
  if (path.includes('\\')) return 'PLAN_FILE_BACKSLASH';
  if (path.includes(':')) return 'PLAN_FILE_COLON';
  if (path.startsWith('~')) return 'PLAN_FILE_HOME_PREFIX';
  if (path.startsWith('/')) return 'PLAN_FILE_ABSOLUTE';
  const segments = path.split('/');
  if (segments.includes('')) return 'PLAN_FILE_EMPTY_SEGMENT';
  if (segments.includes('.')) return 'PLAN_FILE_DOT_SEGMENT';
  if (segments.includes('..')) return 'PLAN_FILE_PARENT_SEGMENT';
  // `.git` in any case, with the dots or spaces a file system drops and the short name `.git~1` that it gives.
  if (segments.some((segment) => /^\.git(?:~\d+)?[. ]*$/i.test(segment))) return 'PLAN_FILE_GIT_SEGMENT';
  if (segments.some((segment) => segment.startsWith('-'))) return 'PLAN_FILE_OPTION_SEGMENT';
  return undefined;
}

/**
 * The name of the first rule a risk breaks, if any: one line that holds a letter or a digit, with no
 * line break and no character a person cannot read as written (`unseenCharacter`, the one class of
 * `text.ts`). Combining marks, markdown and HTML stay text: the Plan quotes a risk as written
 * (tools/plan/src/application/summary.ts).
 */
export function planRiskRefusal(risk: string): string | undefined {
  // One line: a risk is one item of a list, so the line break a longer text keeps is refused too.
  if (unseenCharacter(risk, false) !== undefined) return 'PLAN_RISK_FORBIDDEN_CHARACTER';
  if (!/[\p{L}\p{N}]/u.test(risk)) return 'PLAN_RISK_WITHOUT_LETTER_OR_DIGIT';
  return undefined;
}

const namedEntry = (notText: string, refusal: (text: string) => string | undefined) =>
  z.string({ error: notText }).superRefine((text, context) => {
    const name = refusal(text);
    if (name !== undefined) context.addIssue(name);
  });

/** Whether no two paths name one file: two paths that differ by case alone are one file on a case-insensitive disk. */
function distinctIgnoringCase(files: readonly string[]): boolean {
  // Stryker disable next-line MethodExpression: équivalent: un chemin hors de l'ASCII imprimable est refusé et nommé par planFileRefusal avant cette règle ; sur l'ASCII imprimable, toLowerCase et toUpperCase rangent deux chemins dans la même classe.
  return new Set(files.map((path) => path.toLowerCase())).size === files.length;
}

const planFiles = z
  .array(namedEntry('PLAN_FILE_NOT_TEXT', planFileRefusal), { error: 'PLAN_FILES_NOT_LIST' })
  .refine(distinctIgnoringCase, { error: 'PLAN_FILE_DUPLICATE' });

const planRisks = z.array(namedEntry('PLAN_RISK_NOT_TEXT', planRiskRefusal), {
  error: 'PLAN_RISKS_NOT_LIST',
});

/** A key of the proposal that no schema declares is refused by name, as Spec's strict schema refuses it. */
const proposalKeys = {
  error: (issue: { readonly code?: string }) =>
    issue.code === 'unrecognized_keys' ? 'PLAN_PROPOSAL_UNKNOWN_KEY' : undefined,
};

/** The name a refused proposal carries (journal, §230), when the cause is one of its named rules. */
export function planProposalRefusal(error: unknown): string | undefined {
  if (!(error instanceof z.ZodError)) return undefined;
  return error.issues
    .map(({ message }) => message)
    .find((message) => /^PLAN_(FILES?|RISKS?|PROPOSAL)_[A-Z_]+$/.test(message));
}

export function parsePlanProposal(raw: unknown) {
  const text = z.string().trim().min(1);
  return z
    .strictObject(
      {
        step: text,
        objective: readableText(text),
        verification: readableText(text),
        acceptance_ids: z.array(text).min(1),
        files: planFiles.optional(),
        risks: planRisks.optional(),
      },
      proposalKeys,
    )
    .parse(raw);
}

/** A clarification may split verification of one draft PR criterion across publication. It cannot change the approved scope. */
export function parsePlanClarification(text: string) {
  return z
    .strictObject({
      version: z.literal(1),
      original_approval_sha256: z.string().regex(/^[0-9a-f]{64}$/),
      verification: readableText(z.string().trim().min(1)),
      risks: planRisks,
      draft_criterion: z.string().min(1).optional(),
    })
    .parse(JSON.parse(text));
}

/** A host policy may bind each approved criterion to one mandatory check.
 * Earlier checks in the Step are prerequisites. Spec never selects commands. */
export interface AcceptanceCheck {
  readonly id: string;
  readonly check: string;
}

export function coversAcceptance(
  bindings: readonly AcceptanceCheck[] | undefined,
  acceptance: readonly string[] | undefined,
  checks: readonly { readonly name: string }[],
): boolean {
  if (bindings === undefined) return true;
  return (
    bindings.length === acceptance?.length &&
    bindings.every(
      ({ id, check }, index) => id === acceptance[index] && checks.some(({ name }) => name === check),
    )
  );
}

/** Only this summary of the verified private evidence travels as far as the Step issuer. */
export interface PlanGrounding {
  readonly commit: string;
  readonly tree: string;
  readonly target_sha256: string;
  readonly define_grounding_sha256: string;
}

export function parsePlanPolicy(raw: unknown) {
  return z
    .strictObject({
      step: z.unknown(),
      grounding: z
        .strictObject({
          packet: defineGrounding,
          define_review_v1: z.string(),
          reviewed_plan_sha256: approvalDigest(),
          target_sha256: approvalDigest(),
        })
        .optional(),
      modernization_behavior_contract: z.unknown().optional(),
      // z.record ignores an own __proto__ key. Reject it before parsing the question map.
      scout_questions: z
        .unknown()
        .refine((value) => !Object.hasOwn(Object(value), '__proto__'))
        .pipe(
          z.record(
            z.string(),
            readableText(z.string()).refine((text) => text.trim() !== ''),
          ),
        ),
    })
    .parse(raw);
}

/**
 * The two documents of a Plan that the host lays out for a person and commits with the Step under `steps/<name>/`
 * (journal, §282). `spec.md` is a file of the bundle, bound by the manifest; `plan.md` shows the digest of that
 * manifest, so it stands outside it and is bound by the approval's `document_sha256`.
 */
export const SPEC_DOCUMENT = 'spec.md';
export const PLAN_DOCUMENT = 'plan.md';
/**
 * The report a Step lays out once its last review is over and commits beside its record, which binds its SHA-256; the
 * delivery makes it the body of the pull request (journal, §287).
 */
export const REPORT_DOCUMENT = 'report.md';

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
  model: z.string().regex(MODEL_NAME),
});
const asWritten = z.string().refine((text) => text.trim().length > 0);
const clearAxis = z.strictObject({
  status: z.literal('clear'),
  citations: z.array(z.strictObject({ source_id: asWritten, quote: asWritten })),
});
const exactPlan = z.strictObject(
  {
    step: asWritten,
    objective: readableText(asWritten),
    verification: readableText(asWritten),
    acceptance_ids: z.array(asWritten).min(1),
    files: planFiles.optional(),
    risks: planRisks.optional(),
  },
  proposalKeys,
);
const defineReview = z.strictObject({
  version: z.literal(1),
  define_sha256: reviewSha,
  input_sha256: reviewSha,
  drafter: planActor,
  reviewer: planActor,
  axes: z.strictObject({ scope_creep: clearAxis, missing_edge_case: clearAxis }),
});

// Spec #496, readHostedDefineReview. Host compares both routes with its independently
// configured pair. No session identifiers or raw policy inputs may cross this boundary.
export function parseHostedDefineReview(text: string) {
  return z
    .strictObject({
      run_id: specRunId,
      step: asWritten,
      accepted_intent_v1: acceptedIntent,
      define_grounding_sha256: reviewSha.optional(),
      define_review: defineReview,
      policy_skills: policyProof.optional(),
    })
    .parse(JSON.parse(text));
}

const planReview = z
  .strictObject({
    reviewed_plan: z.strictObject({
      version: z.literal(1),
      run_id: z.string(),
      define_sha256: reviewSha,
      proposal_sha256: reviewSha,
      policy_skills: policyProof.optional(),
      plan_sha256: reviewSha,
      proposal: exactPlan,
      drafter: planActor,
      reviewer: planActor,
      verdict: z.strictObject({ plan_sha256: reviewSha, status: z.literal('clear'), findings: z.tuple([]) }),
    }),
    define_review: defineReview,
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
