// The job `close-issues` of pipeline-after-merge.yml: the issues that GitHub links to a pull request the chain merged. A
// merge with the token of a workflow closes none of them. This job runs again when one of its answers was lost: what it did
// already stays as it is, and so does an issue that somebody opened again since (docs/design/journal/445.md).
// Sources: https://docs.github.com/en/graphql/reference/objects#pullrequest (closingIssuesReferences; `mergedBy` may be
// null), https://docs.github.com/en/graphql/reference/objects#issueconnection (`nodes`, and each of them, may be null),
// https://docs.github.com/en/graphql/guides/using-pagination-in-the-graphql-api (100 entries a page),
// https://docs.github.com/en/rest/issues/labels#list-labels-for-an-issue,
// https://docs.github.com/en/rest/issues/events#list-issue-events and
// https://docs.github.com/en/rest/using-the-rest-api/issue-event-types#reopened,
// https://docs.github.com/en/rest/issues/issues#get-an-issue (`closed_at`, `closed_by`) and #update-an-issue,
// https://docs.github.com/en/rest/issues/comments#list-issue-comments (`since`, which holds the comments of that very
// second: read on cdeust/Cortex#1019 on 24 December 2026) and #create-an-issue-comment.
import { get, isEmpty, isRecord, item, list, show } from '#workflow-programs/domain/json.js';
import { LostAnswer, PostMergeError, said } from '#workflow-programs/domain/refusal.js';
import type { AfterMerge } from '#workflow-programs/application/push-gate.js';
import { records } from '#workflow-programs/application/reading.js';

/** The account of the token of a workflow, as GraphQL names it, and as REST does. */
const RESOLVER = 'github-actions';
const BOT = `${RESOLVER}[bot]`;
/** The label of an issue of .github/claude-oncall/oncall.py: a person closes it, once the trouble has ended. */
const INCIDENT = 'incident';
const SAYS = 'Closed by #';
const QUERY = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      merged
      mergedAt
      mergedBy { login }
      closingIssuesReferences(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          number state repository { nameWithOwner }
          labels(first: 100) { pageInfo { hasNextPage } nodes { name } }
        }
      }
    }
  }
}`;

/** Whether nothing that was asked for is null: GraphQL may leave a part out so, without an error. An empty page has no last
 *  entry, so no cursor. */
function isWhole(value: unknown): boolean {
  if (Array.isArray(value)) return value.every(isWhole);
  if (isRecord(value))
    return Object.entries(value).every(([name, held]) => name === 'endCursor' || isWhole(held));
  return value !== null && value !== undefined;
}

/** The pull request with one page of the issues it closes. */
async function pageOf(number: number, after: unknown, { forge, repository }: AfterMerge): Promise<unknown> {
  const [owner, name] = repository.split('/');
  const variables = { owner, name, number, after };
  const data = get(await forge.request('POST', '/graphql', { query: QUERY, variables }), 'data');
  if (!isWhole(data)) throw new LostAnswer(`GitHub did not give the whole of what #${number} closes`);
  return item(item(data, 'repository'), 'pullRequest');
}

/** The pull request, and every issue that it closes: read whole before the first one is closed, which moves the pages. */
async function linkedTo(
  number: number,
  context: AfterMerge,
): Promise<{ pull: unknown; issues: readonly unknown[] }> {
  const pull = await pageOf(number, null, context);
  // The job merge, or the resolver, read that it is merged: this is an answer of before.
  if (get(pull, 'merged') !== true) throw new LostAnswer(`GitHub does not say yet that #${number} is merged`);
  const issues: unknown[] = [];
  for (let page = pull; ;) {
    const links = item(page, 'closingIssuesReferences');
    issues.push(...list(item(links, 'nodes')));
    const { hasNextPage, endCursor } = item(links, 'pageInfo') as {
      hasNextPage: unknown;
      endCursor: unknown;
    };
    if (hasNextPage !== true) return { pull, issues };
    page = await pageOf(number, endCursor, context);
  }
}

const nameOf = (label: unknown): unknown => get(label, 'name');

/** Whether the issue has the label, read to its last page when the first one does not hold it. */
async function isIncident(path: string, issue: unknown, { forge }: AfterMerge): Promise<boolean> {
  const labels = item(issue, 'labels');
  if (list(item(labels, 'nodes')).map(nameOf).includes(INCIDENT)) return true;
  if (get(item(labels, 'pageInfo'), 'hasNextPage') !== true) return false;
  for await (const label of records(forge, `${path}/labels`)) if (nameOf(label) === INCIDENT) return true;
  return false;
}

/** Whether somebody opened the issue again after the merge: that decision is the later one. */
async function isReopened(path: string, mergedAt: unknown, { forge }: AfterMerge): Promise<boolean> {
  for await (const event of records(forge, `${path}/events`))
    if (
      get(event, 'event') === 'reopened' &&
      Date.parse(show(get(event, 'created_at'))) >= Date.parse(show(mergedAt))
    )
      return true;
  return false;
}

const loginOf = (value: unknown, key: string): unknown => {
  // The account of an author can be gone.
  const account = get(value, key);
  return isEmpty(account) ? undefined : get(account, 'login');
};

/** Whether this job closed the issue and stopped before it could say so. */
async function isUnsaid(path: string, { forge }: AfterMerge): Promise<boolean> {
  const issue = await forge.request('GET', path);
  if (loginOf(issue, 'closed_by') !== BOT) return false;
  for await (const comment of records(forge, `${path}/comments?since=${show(get(issue, 'closed_at'))}`))
    if (loginOf(comment, 'user') === BOT && show(get(comment, 'body')).startsWith(SAYS)) return false;
  return true;
}

/** One issue that the pull request names: what was done of it. */
async function closeOne(
  issue: unknown,
  number: number,
  mergedAt: unknown,
  context: AfterMerge,
): Promise<string> {
  const { forge, repository } = context;
  const at = show(get(issue, 'number'));
  const holder = get(item(issue, 'repository'), 'nameWithOwner');
  if (holder !== repository) return `${show(holder)}#${at}: another repository, left alone`;
  const path = `/repos/${repository}/issues/${at}`;
  if (get(issue, 'state') === 'OPEN') {
    if (await isIncident(path, issue, context)) return `#${at} is an incident: a person closes it`;
    if (await isReopened(path, mergedAt, context))
      return `#${at} was opened again after the merge of #${number}: left open`;
    // Closed first: a refusal must not leave a comment that says it is.
    await forge.request('PATCH', path, { state: 'closed', state_reason: 'completed' });
  } else if (!(await isUnsaid(path, context))) return `#${at} is closed already`;
  const why = "merged by the resolver (its GITHUB_TOKEN merge does not trigger GitHub's closing keywords)";
  await forge.request('POST', `${path}/comments`, { body: `${SAYS}${number}, ${why}.` });
  return `#${at} closed by #${number}`;
}

/**
 * The issues of each pull request. What GitHub refuses of one, which can be deleted or moved since, keeps no other open; an
 * answer that is lost ends the job, and a new run reads them all again.
 */
export async function closeIssues(numbers: readonly number[], context: AfterMerge): Promise<void> {
  const refused: string[] = [];
  const each = async (number: string, act: () => Promise<void>): Promise<void> => {
    try {
      await act();
    } catch (error) {
      if (error instanceof LostAnswer) throw error;
      refused.push(`#${number}: ${said(error)}`);
    }
  };
  for (const number of numbers)
    await each(String(number), async () => {
      const { pull, issues } = await linkedTo(number, context);
      const merger = loginOf(pull, 'mergedBy');
      if (merger !== RESOLVER) {
        context.log(`PR #${number} merged by ${show(merger)}: GitHub closes its issues`);
        return;
      }
      if (issues.length === 0) context.log(`PR #${number} names no issue to close`);
      for (const issue of issues)
        await each(show(get(issue, 'number')), async () =>
          context.log(await closeOne(issue, number, get(pull, 'mergedAt'), context)),
        );
    });
  if (refused.length > 0) throw new PostMergeError(refused.join('; '));
}
