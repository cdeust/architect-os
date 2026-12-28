// Ce que Plan apporte au reçu d'admission de Step (journal, §125) : le manifeste re-dérivé des trois sources, son
// approbation, et les deux revues indépendantes d'un Plan revu. Le reste (dossier, arbre, lanceur, spécimens) est
// vérifié par l'émetteur de `@architect-os/sandbox`.
import type { PlanApprovalReceipt, PlanForm } from '@architect-os/contracts';
import { missingPlanSection, planApprovalOf, renderPlanSummary } from './summary.js';
import type { preparePlan } from './prepare.js';

type Draft = ReturnType<typeof preparePlan>;

/** Le Plan approuvé, dans la forme que l'émetteur atteste. */
export interface AdmissionPlan {
  readonly grounding?: NonNullable<Draft['grounding']>;
  readonly manifest: Draft['manifest'] & {
    readonly version: 1;
    readonly source_sha256: Draft['manifest']['source_sha256'] & { readonly reviewed_plan: string };
  };
  readonly approval: PlanApprovalReceipt;
  readonly define: { readonly sha256: string; readonly review: Review };
  readonly plan: {
    readonly sha256: string;
    readonly define_sha256: string;
    readonly raw_receipt_sha256: string;
    readonly review: Review;
  };
}
type Review = NonNullable<Draft['independent_reviews']>['define'];

/**
 * Le Plan que l'émetteur attestera, s'il a été revu par deux acteurs indépendants ; lève `ADMIT_REVIEWED_PLAN_REQUIRED`
 * pour une proposition sans revue, `ADMIT_PLAN_SECTION_REQUIRED` pour un Plan auquel manque une partie que la forme du
 * Plan exige (journal, §191). Son approbation est celle que l'opérateur doit avoir tapée sur le Markdown rendu de
 * nouveau des mêmes sources dans la forme du Plan du lanceur (`planApprovalOf`), calculée ici et jamais lue :
 * l'émetteur seul lit l'autorité, une fois, sous le plancher qui connaît le worktree que l'acte juge, et refuse une
 * approbation absente (`ADMIT_NOT_APPROVED`) ou qui n'est pas celle-ci, octet pour octet, un document rendu autrement
 * compris (`ADMIT_APPROVAL_MISMATCH`) (journal, §172, décision 12).
 */
export function approvedReviewedPlan(draft: Draft, form: PlanForm): AdmissionPlan {
  const { manifest, independent_reviews: reviews } = draft;
  if (!reviews) throw new Error('ADMIT_REVIEWED_PLAN_REQUIRED');
  if (missingPlanSection(draft, form) !== undefined) throw new Error('ADMIT_PLAN_SECTION_REQUIRED');
  // `preparePlan` sets the reviews and this digest from the same reviewed receipt: one is never without the other.
  const reviewed = manifest.source_sha256.reviewed_plan as string;
  const approval: PlanApprovalReceipt = planApprovalOf(draft, renderPlanSummary(draft, form));
  const define = manifest.source_sha256.define;
  return {
    ...(draft.grounding && { grounding: draft.grounding }),
    manifest: {
      ...manifest,
      version: 1,
      source_sha256: { ...manifest.source_sha256, reviewed_plan: reviewed },
    },
    approval,
    define: { sha256: define, review: reviews.define },
    plan: {
      sha256: manifest.source_sha256.proposal,
      define_sha256: define,
      raw_receipt_sha256: reviewed,
      review: reviews.plan,
    },
  };
}
