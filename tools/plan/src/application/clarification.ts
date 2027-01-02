import { parsePlanClarification, parsePlanProposal, type DefineHandoff } from '@architect-os/contracts';

export function clarifyVerification(
  original: ReturnType<typeof parsePlanProposal>,
  handoff: DefineHandoff,
  fingerprint: string,
  text: string,
) {
  const change = parsePlanClarification(text);
  if (change.original_approval_sha256 !== fingerprint || change.risks.length !== original.risks?.length)
    throw Error('PLAN_CLARIFICATION_INVALID');
  const acceptance = [...handoff.acceptance];
  let verification = change.verification;
  if (change.draft_criterion !== undefined) {
    const index = acceptance.findIndex(({ id }) => id === change.draft_criterion);
    const criterion = acceptance[index];
    if (!criterion || !/\bdraft\b/i.test(criterion.text) || !/\bpull request\b/i.test(criterion.text))
      throw Error('PLAN_CLARIFICATION_INVALID');
    // Keep the entire approved obligation on the page and in the brief, separately
    // from the evidence that Build reviewers can actually collect before Deliver.
    verification +=
      '\n\nAfter publication only, the delivery host must verify the open draft against the expected repository, base, branch and exact Build commit. Maintainers must verify the approval requirements before proceeding. The original delivery obligation for ' +
      criterion.id +
      ' remains mandatory. ' +
      criterion.text;
    acceptance[index] = {
      ...criterion,
      text: 'Before publication, inspect the patch and cite local evidence that delivery still requires a draft and preserves all human approval requirements. Reject changes that permit publication as ready or bypass a review. The live GitHub check belongs to Deliver and remains outstanding at Build time.',
    };
  }
  const proposal = parsePlanProposal({ ...original, verification, risks: change.risks });
  return { proposal, acceptance };
}
