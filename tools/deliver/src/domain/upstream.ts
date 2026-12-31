// What a target proposes to its maintainer (docs/design/journal/506.md), pure: whether a commit is the reviewed change
// and nothing else, and the link the operator opens the pull request from.
import { isDeepStrictEqual } from 'node:util';
import type { Upstream } from './target.js';
import type { DeclaredCheck, TreeChange } from './upstream-ports.js';

/** What the description of a target says of the branch it proposes. */
export interface UpstreamTarget {
  /** `owner/name`: where the loop runs. */
  readonly repository: string;
  readonly upstream: Upstream;
  readonly checks: readonly DeclaredCheck[];
}

const byPath = (changes: readonly TreeChange[]): ReadonlyMap<string, TreeChange> =>
  new Map(changes.map((change) => [change.path, change]));

/** Whether two lists hold the same changes: the same paths, and at each the same bytes and mode before and after. */
export const sameChanges = (one: readonly TreeChange[], other: readonly TreeChange[]): boolean =>
  isDeepStrictEqual(byPath(one), byPath(other));

/** The branch of a step for the maintainer. */
export const upstreamBranch = (step: string): string => `fix-${step}`;

/**
 * The page of GitHub where the operator opens the pull request: the title of the Intent they approved, and no body.
 * source: https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/proposing-changes-to-your-work-with-pull-requests/using-query-parameters-to-create-a-pull-request
 */
export function proposalLink(
  { repository, upstream }: UpstreamTarget,
  branch: string,
  title: string,
): string {
  const [owner] = repository.split('/');
  const range = `${upstream.branch}...${owner}:${branch}`;
  // `encodeURIComponent` leaves the parentheses, which end a link of Markdown.
  const escaped = encodeURIComponent(title).replaceAll('(', '%28').replaceAll(')', '%29');
  return `https://github.com/${upstream.repository}/compare/${range}?quick_pull=1&title=${escaped}`;
}
