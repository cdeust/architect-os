import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  coversAcceptance,
  type AcceptanceCheck,
  parseDefinePlanningReply,
  parseHostedDefineReview,
  type parsePlanPolicy,
  type PlanGrounding,
  parsePlanProposal,
  parseReviewedPlan,
  type ModernizationBehaviorContract,
  SPEC_DOCUMENT,
  type PlanForm,
} from '@architect-os/contracts';
import { renderSpecification } from './readable.js';
import { clarifyVerification } from './clarification.js';

export interface PlanSources {
  readonly define: string;
  readonly proposal: string;
  readonly policy: string;
}

/** A model session of the policy, as `plan.md` says it in words. */
export interface SessionView {
  readonly model: string;
  readonly provider?: string | undefined;
  readonly effort: string;
  readonly limitSeconds: number;
}

/**
 * What `plan.md` reads of the host policy to say it in sentences (`parseStepPolicy` of the sandbox validated it). The
 * page then lists every field of the policy as it stands, these and the others alike.
 */
export interface StepPolicyView {
  readonly build: SessionView;
  readonly freshInputs?: { readonly enabled: boolean } | undefined;
  readonly scouts: readonly (SessionView & { readonly name: string })[];
  readonly acceptanceChecks?: readonly AcceptanceCheck[] | undefined;
  readonly checks: readonly {
    readonly name: string;
    readonly command: readonly string[];
    readonly limitSeconds: number;
  }[];
  readonly reviews: readonly (SessionView & { readonly name: string })[];
  readonly parallel: number;
}

export interface StepInputs {
  readonly step: StepPolicyView;
  readonly grounding?: ReturnType<typeof parsePlanPolicy>['grounding'];
  readonly questions: Readonly<Record<string, string>>;
  readonly behavior: ModernizationBehaviorContract | undefined;
  /** The settings as the host applies them: `step`, with the provider the host gives a session that names none. */
  readonly shown: StepPolicyView;
  /**
   * The settings the policy file left out, which the host fills with its defaults (`parseStepPolicy`, and the provider
   * of a session): each a path of keys joined by dots, `parallel` or `build.provider`.
   */
  readonly defaults: readonly string[];
}

export function coveredProposal(
  handoff: ReturnType<typeof parseDefinePlanningReply>['handoff'],
  value: unknown,
) {
  const proposal = parsePlanProposal(value);
  const expected = new Set(handoff.acceptance.map(({ id }) => id));
  const chosen = proposal.acceptance_ids;
  if (
    expected.size !== chosen.length ||
    new Set(chosen).size !== chosen.length ||
    chosen.some((id) => !expected.has(id))
  ) {
    throw new Error('PLAN_COVERAGE_INVALID');
  }

  return proposal;
}

/** Bind the graph to both independent reviews and the actual providers of the Step before approval. */
function verifiedGrounding(
  inputs: StepInputs,
  receipt: ReturnType<typeof parseReviewedPlan> | undefined,
  reviewed: string,
): PlanGrounding | undefined {
  if (!inputs.grounding) return undefined;
  const { packet, define_review_v1, reviewed_plan_sha256, target_sha256 } = inputs.grounding;
  const review = parseHostedDefineReview(define_review_v1);
  const digest = createHash('sha256').update(JSON.stringify(packet)).digest('hex');
  const { build, reviews, scouts } = inputs.shown;
  if (
    !receipt ||
    packet.matched_symbols.length === 0 ||
    review.define_grounding_sha256 !== digest ||
    reviewed_plan_sha256 !== createHash('sha256').update(reviewed).digest('hex') ||
    review.run_id !== receipt.reviewed_plan.run_id ||
    review.step !== receipt.reviewed_plan.proposal.step ||
    !isDeepStrictEqual(review.define_review, receipt.define_review) ||
    !isDeepStrictEqual(review.policy_skills, receipt.reviewed_plan.policy_skills) ||
    !isDeepStrictEqual(review.define_review.drafter, receipt.reviewed_plan.drafter) ||
    !isDeepStrictEqual(review.define_review.reviewer, receipt.reviewed_plan.reviewer) ||
    (inputs.shown.freshInputs?.enabled && receipt.reviewed_plan.drafter.provider !== 'anthropic') ||
    [receipt.reviewed_plan.reviewer, build, ...reviews, ...scouts].some(
      (role) => role.provider !== receipt.reviewed_plan.drafter.provider,
    )
  )
    throw Error('PLAN_GROUNDING_MISMATCH');
  return { commit: packet.commit, tree: packet.tree, target_sha256, define_grounding_sha256: digest };
}

/**
 * The Step bundle of a Plan and the manifest the operator approves. `spec.md`, laid out from the Define in the words of
 * the Plan form (journal, §282), is one of its files: the manifest binds its digest, the approval and the receipt bind
 * the manifest, and the host commits it with the Step.
 */
export function preparePlan(
  sources: PlanSources,
  inputs: StepInputs,
  form: PlanForm,
  clarification?: string,
) {
  const original = prepareSources(sources, inputs, form);
  if (clarification === undefined) return original;
  if (!original.grounding || inputs.shown.build.provider !== 'openai')
    throw Error('PLAN_CLARIFICATION_INVALID');
  return prepareSources(sources, inputs, form, { text: clarification, digest: original.approval_sha256 });
}

function prepareSources(
  sources: PlanSources,
  inputs: StepInputs,
  form: PlanForm,
  clarification?: { text: string; digest: string },
) {
  const { handoff } = parseDefinePlanningReply([{ type: 'text', text: sources.define }]);
  const parsed: unknown = JSON.parse(sources.proposal);
  const receipt =
    parsed !== null && typeof parsed === 'object' && 'reviewed_plan' in parsed
      ? parseReviewedPlan(parsed)
      : undefined;
  const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
  const candidate = receipt?.reviewed_plan;
  const grounding = verifiedGrounding(inputs, receipt, sources.proposal);
  if (candidate) {
    const binding = {
      version: candidate.version,
      run_id: handoff.run_id,
      define_sha256: sha256(sources.define),
      proposal_sha256: sha256(JSON.stringify(candidate.proposal) + '\n'),
      ...(candidate.policy_skills && { policy_skills: candidate.policy_skills }),
    };
    if (
      candidate.run_id !== binding.run_id ||
      candidate.define_sha256 !== binding.define_sha256 ||
      candidate.proposal_sha256 !== binding.proposal_sha256 ||
      candidate.plan_sha256 !== sha256(JSON.stringify(binding) + '\n')
    )
      throw new Error('PLAN_REVIEW_EVIDENCE_MISMATCH');
  }
  const proposal = candidate?.proposal ?? coveredProposal(handoff, parsed);
  // A reviewed Spec projection binds the Define sequence as written, including identifier bytes.
  if (
    candidate &&
    (proposal.acceptance_ids.length !== handoff.acceptance.length ||
      handoff.acceptance.some(({ id }, index) => id !== proposal.acceptance_ids[index]))
  )
    throw new Error('PLAN_COVERAGE_INVALID');
  if (!coversAcceptance(inputs.step.acceptanceChecks, proposal.acceptance_ids, inputs.step.checks))
    throw new Error('PLAN_CHECK_COVERAGE_INVALID');
  const obligations =
    inputs.behavior === undefined
      ? {}
      : ({
          modernization: {
            contract: inputs.behavior,
            source_status: 'supplied_not_attested',
            validation_status: 'not_executed',
            approval_scope: 'plan_inputs_only',
          },
        } as const);
  // The model sees these strings as data in one JSON block. Only Step's host policy can select commands and models.
  const execution =
    clarification === undefined
      ? { proposal, acceptance: handoff.acceptance }
      : clarifyVerification(proposal, handoff, clarification.digest, clarification.text);
  const data = {
    run_id: handoff.run_id,
    ...execution.proposal,
    requirements: handoff.requirements,
    acceptance: execution.acceptance,
    tickets: handoff.tickets,
    ...obligations,
  };
  const brief = [
    '# Approved plan inputs',
    '',
    'Use the following record as planning data.',
    '',
    '```json',
    JSON.stringify(data, null, 2),
    '```',
    '',
  ].join('\n');
  // The criteria the Step covers, in the approved order: every review verdict gives one status each (R2).
  const step = { ...inputs.step, tickets: handoff.tickets, acceptance: proposal.acceptance_ids };
  const spec = renderSpecification(form, {
    step: proposal.step,
    define_sha256: sha256(sources.define),
    handoff,
    review: receipt?.define_review,
  });
  const files = {
    'brief.md': brief,
    ...inputs.questions,
    [SPEC_DOCUMENT]: spec,
    'step.json': JSON.stringify(step, null, 2) + '\n',
  };
  const manifest = {
    version: 1,
    run_id: handoff.run_id,
    step: proposal.step,
    source_sha256: {
      define: sha256(sources.define),
      proposal: candidate?.proposal_sha256 ?? sha256(sources.proposal),
      ...(receipt ? { reviewed_plan: sha256(sources.proposal) } : {}),
      policy: sha256(sources.policy),
    },
    ...(candidate?.policy_skills && { policy_skills: candidate.policy_skills }),
    files_sha256: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha256(text)])),
  };
  return {
    manifest,
    ...(clarification && { original_approval_sha256: clarification.digest }),
    ...(grounding && { grounding }),
    approval_sha256: sha256(JSON.stringify(manifest)),
    files,
    ...obligations,
    approvalView: { data, policy: inputs.shown, questions: inputs.questions, defaults: inputs.defaults },
    ...(receipt
      ? {
          independent_reviews: {
            define: {
              drafter: receipt.define_review.drafter,
              reviewer: receipt.define_review.reviewer,
              status: 'clear' as const,
            },
            plan: {
              drafter: receipt.reviewed_plan.drafter,
              reviewer: receipt.reviewed_plan.reviewer,
              status: 'clear' as const,
            },
          },
        }
      : {}),
  };
}
