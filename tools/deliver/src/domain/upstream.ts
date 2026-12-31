// What a target proposes to its maintainer (docs/design/journal/506.md), pure: whether a commit is the reviewed change
// and nothing else, and the link the operator opens the pull request from.
import type { Upstream } from './target.js';
import type { DeclaredCheck, Held, TreeChange } from './upstream-ports.js';

/** What the description of a target says of the branch it proposes. */
export interface UpstreamTarget {
  /** `owner/name`: where the loop runs. */
  readonly repository: string;
  readonly upstream: Upstream;
  readonly checks: readonly DeclaredCheck[];
}

const same = (one: Held, other: Held): boolean => one?.mode === other?.mode && one?.object === other?.object;

/** Whether two lists hold the same changes: the same paths, and at each the same bytes before and after. */
export function sameChanges(one: readonly TreeChange[], other: readonly TreeChange[]): boolean {
  const found = new Map(other.map((change) => [change.path, change]));
  return (
    one.length === other.length &&
    one.every(({ path, before, after }) => {
      const twin = found.get(path);
      return twin !== undefined && same(before, twin.before) && same(after, twin.after);
    })
  );
}

/** The branch of a step for the maintainer. No `/`: a workflow that starts on `*` sees it. */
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
