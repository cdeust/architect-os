// The approval of the code owner, the repository owner (.github/CODEOWNERS), and the notice that says one was given
// (docs/design/journal/404.md). It holds a merge, never a check: the check states the gate and the review.
import { type Fields, get, isEmpty, repositoryName } from '#workflow-programs/domain/json.js';
import { FORK, type Place, branchOf, fullSha } from '#workflow-programs/domain/gate-run.js';
import { demand } from '#workflow-programs/domain/refusal.js';

const APPROVAL_PATH = '.github/workflows/owner-approval.yml';
export const APPROVAL_EVENT = 'pull_request_review';

/**
 * The head commit of the notice of an approval, and its branch. GitHub serves the event pull_request_review from the merge commit of
 * the pull request, so the run is one of the pull request's own file: it says when to look, and nothing else. Its head
 * commit and its branch are GitHub's; the gate, the review and the approval of that head are read by the API.
 */
export function placeOfNotice(notice: Fields, repository: string): Place {
  demand(
    get(notice, 'path') === APPROVAL_PATH &&
      get(notice, 'event') === APPROVAL_EVENT &&
      get(notice, 'status') === 'completed' &&
      get(notice, 'conclusion') === 'success',
    'merge held: the run that woke the resolver is not a completed notice of an approval',
  );
  demand(repositoryName(notice, 'head_repository') === repository, FORK);
  return { head: fullSha(get(notice, 'head_sha')), branch: branchOf(notice) };
}

/**
 * The states of a review that decide; a COMMENTED or PENDING one leaves the decision before it standing.
 * source: https://docs.github.com/en/rest/pulls/reviews#list-reviews-for-a-pull-request
 */
const DECISIONS: readonly unknown[] = ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'];

const accountOf = (owned: unknown): unknown => {
  const user = get(owned, 'user');
  return isEmpty(user) ? {} : user;
};

export const ownerOf = (repository: string): string => repository.split('/')[0] as string;

/** GitHub lets no author approve their own pull request: one the owner opened can never hold their approval. */
export function notOpenedByOwner(pr: unknown, repository: string): void {
  demand(
    get(accountOf(pr), 'login') !== ownerOf(repository),
    'merge held: the owner cannot approve their own pull request, open it with pull-request-delivery.yml',
  );
}

/** Whether a review is a decision of the owner: GitHub gives its account, the kind of that account and its state. */
export function decidesForOwner(review: unknown, repository: string): boolean {
  const account = accountOf(review);
  return (
    get(account, 'login') === ownerOf(repository) &&
    get(account, 'type') === 'User' &&
    DECISIONS.includes(get(review, 'state'))
  );
}

/** Whether the last decision of the owner, or none, approves this exact head. */
export const approves = (decision: unknown, head: string): boolean =>
  decision !== undefined && get(decision, 'state') === 'APPROVED' && get(decision, 'commit_id') === head;
