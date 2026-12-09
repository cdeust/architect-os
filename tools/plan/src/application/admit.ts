// Ce que Plan apporte au reçu d'admission de Step (journal, §125) : le manifeste re-dérivé des trois sources, son
// approbation, et les deux revues indépendantes d'un Plan revu. Le reste (dossier, arbre, lanceur, spécimens) est
// vérifié par l'émetteur de `@architect-os/sandbox`.
import type { PlanApprovalReceipt, PlanForm } from '@architect-os/contracts';
import { missingPlanSection, verifiedPlanApproval, type PlanRefusal } from './summary.js';
import type { preparePlan } from './prepare.js';

type Draft = ReturnType<typeof preparePlan>;

const ADMIT_REFUSAL: Record<PlanRefusal, string> = {
  not_approved: 'ADMIT_NOT_APPROVED',
  document_changed: 'ADMIT_PLAN_DOCUMENT_CHANGED',
};

/** Le Plan approuvé, dans la forme que l'émetteur atteste. */
export interface AdmissionPlan {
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
 * Le Plan que la décision approuve, s'il a été revu par deux acteurs indépendants ; lève `ADMIT_REVIEWED_PLAN_REQUIRED`
 * pour une proposition sans revue, `ADMIT_PLAN_SECTION_REQUIRED` pour un Plan auquel manque une partie que la forme du
 * Plan exige (journal, §191), `ADMIT_PLAN_DOCUMENT_CHANGED` pour une décision du même manifeste dont le document
 * approuvé n'est plus celui que la forme du Plan rend aujourd'hui (journal, §191), `ADMIT_NOT_APPROVED` pour une
 * décision illisible, autre ou malformée.
 */
export function approvedReviewedPlan(
  draft: Draft,
  readDecision: () => string,
  form: PlanForm,
): AdmissionPlan {
  const { manifest, independent_reviews: reviews } = draft;
  if (!reviews) throw new Error('ADMIT_REVIEWED_PLAN_REQUIRED');
  if (missingPlanSection(draft, form) !== undefined) throw new Error('ADMIT_PLAN_SECTION_REQUIRED');
  // `preparePlan` sets the reviews and this digest from the same reviewed receipt: one is never without the other.
  const reviewed = manifest.source_sha256.reviewed_plan as string;
  let verdict: ReturnType<typeof verifiedPlanApproval> | undefined;
  try {
    verdict = verifiedPlanApproval(draft, JSON.parse(readDecision()), form);
  } catch {
    // Absente, pas du JSON, ou pas une décision d'approbation.
  }
  if (!verdict) throw new Error('ADMIT_NOT_APPROVED');
  if ('refused' in verdict) throw new Error(ADMIT_REFUSAL[verdict.refused]);
  const approval = verdict.approved;
  const define = manifest.source_sha256.define;
  return {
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
