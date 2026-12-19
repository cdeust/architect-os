// The chain of a step branch, read from the forge (docs/design/journal/336.md): its first-parent history down to its
// base on the destination, and for each document the last commit of that history that changed its path, judged.
import { DOCUMENTS, type ForgeCommit, type ForgeReader, type LoopDocument } from './ports.js';

/** What the decision is told of the branch it judges. */
export interface LoopContext {
  readonly repository: string;
  /** `step/<name>`. */
  readonly branch: string;
  readonly name: string;
  readonly head: string;
  readonly destination: string;
  readonly workPrefix: string;
  /** The numeric identifiers of the accounts of the operators. */
  readonly operators: readonly number[];
}

/** The path of a document of the step. */
export const documentPath = (name: string, document: LoopDocument): string => `steps/${name}/${document}.md`;

/** The states of a review that decide; a comment does not. */
const DECISIVE = ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'];

/** The paths a commit changes, read whole: a truncated list was refused by the walk. */
const changed = (commit: ForgeCommit): readonly string[] => commit.paths as readonly string[];

/**
 * The first-parent history from the head down to, and without, the first commit the destination holds, the head first.
 * That commit must lie on that history: a branch cut elsewhere that merged the destination as a second parent does not
 * descend from it, while a branch cut from it that merged it since still does. A destination the forge no longer
 * holds is named.
 */
export async function firstParentChain(
  forge: ForgeReader,
  context: LoopContext,
): Promise<ForgeCommit[] | string> {
  const destination = await forge.branchHead(context.destination);
  if (destination === undefined) return 'LOOP_DESTINATION_MISSING';
  const chain: ForgeCommit[] = [];
  let at: string | undefined = context.head;
  while (at !== undefined && !(await forge.descends(at, destination))) {
    const commit = await forge.commit(at);
    if (commit.paths === 'truncated') return `LOOP_COMMIT_TRUNCATED: ${at}`;
    chain.push(commit);
    at = commit.parents[0];
  }
  return at === undefined ? 'LOOP_BRANCH_UNRELATED' : chain;
}

/** The commit of the chain that last changed one of `paths`: the state of the chain it names. */
export function lastChange(chain: readonly ForgeCommit[], paths: readonly string[]): number {
  return chain.findIndex((commit) => changed(commit).some((path) => paths.includes(path)));
}

/** The kind of change the forge records when it merges a pull request into a branch, whatever the method. */
const MERGE = 'pr_merge';
/** The commit before a branch exists, as the forge records the creation of the branch. */
const NO_COMMIT = '0'.repeat(40);

/** Whether a commit changes `path` and nothing else. */
const changesOnly = (commit: ForgeCommit, path: string): boolean =>
  changed(commit).length === 1 && changed(commit)[0] === path;

/**
 * Why the last change of a document is not validated, or undefined when it is: the merge commit of one merged pull
 * request of this repository into this branch, which brought onto the branch that path alone, merged by an operator.
 * The specification and the Plan it writes must be approved by an operator on the head the pull request merged; an
 * intent, or a document removed, must have that head pushed by operators alone.
 */
export async function changeRefusal(
  forge: ForgeReader,
  context: LoopContext,
  chain: readonly ForgeCommit[],
  at: number,
  path: string,
  approval: boolean,
): Promise<string | undefined> {
  const merges = (await forge.pullsInto(context.branch)).filter(
    (pull) => pull.mergeCommit === chain[at]!.sha,
  );
  if (merges.length === 0) {
    const activity = await forge.activity(context.branch);
    if (activity.some((change) => change.type === MERGE && change.after === chain[at]!.sha))
      return 'MERGE_PULL_NOT_VISIBLE';
  }
  if (merges.length !== 1) return 'NOT_A_PULL_REQUEST';
  const pull = merges[0]!;
  if (pull.headRepository !== context.repository) return 'FORK';
  const brought = await broughtIn(forge, context, chain, at);
  if (typeof brought === 'string') return brought;
  if (!brought.commits.every((commit) => changesOnly(commit, path))) return 'OTHER_FILES';
  const mergedBy = await forge.mergedBy(pull.number);
  if (!context.operators.some((operator) => operator === mergedBy)) return 'MERGED_BY_UNDECLARED';
  return approval
    ? approvalRefusal(forge, context, pull.number, pull.headSha)
    : headRefusal(forge, context, pull.headRef, pull.headSha, brought.mergedAt);
}

/**
 * The commits the merge of a pull request wrote on the branch, its merge commit first: from it down the first parent
 * to, without, the commit the branch held before the push of the merge, as the forge records it. One commit for a merge
 * or a squash; one per commit of the pull request for a rebase, whose merge commit is the last one rebased, so that a
 * commit rebased before it is judged too. A merge commit the forge has not recorded at this read, one it records
 * otherwise than as one merge of a pull request, and a base that is not on the first parent history of the head are
 * each named.
 */
async function broughtIn(
  forge: ForgeReader,
  context: LoopContext,
  chain: readonly ForgeCommit[],
  at: number,
): Promise<{ commits: readonly ForgeCommit[]; mergedAt: number } | string> {
  const merge = chain[at]!.sha;
  const records = (await forge.activity(context.branch)).filter((change) => change.after === merge);
  if (records.length === 0) return 'MERGE_UNRECORDED_AT_READ';
  const merges = records.filter((change) => change.type === MERGE);
  if (merges.length !== 1) return 'NOT_RECORDED_AS_MERGE';
  const brought: ForgeCommit[] = [];
  for (const commit of chain.slice(at)) {
    brought.push(commit);
    if (commit.parents[0] === merges[0]!.before) return { commits: brought, mergedAt: merges[0]!.at };
  }
  return 'MERGE_BASE_LOST';
}

/**
 * The last decisive review of each operator: an approval, a request for changes, or a review dismissed. A request for
 * changes of any operator that still stands refuses, whoever else approved; a dismissal, which any account with write
 * access can make, never brings back an approval its operator withdrew. A comment after an approval leaves it standing,
 * as GitHub reads it. An approval on another commit than the merged head is stale.
 */
async function approvalRefusal(
  forge: ForgeReader,
  context: LoopContext,
  number: number,
  head: string,
): Promise<string | undefined> {
  const last = new Map<number, { state: string; commit: string }>();
  for (const review of await forge.reviews(number))
    if (context.operators.includes(review.reviewer) && DECISIVE.includes(review.state))
      last.set(review.reviewer, review);
  const standing = [...last.values()];
  if (standing.some((review) => review.state === 'CHANGES_REQUESTED')) return 'CHANGES_REQUESTED';
  const approvals = standing.filter((review) => review.state === 'APPROVED');
  if (approvals.some((review) => review.commit === head)) return undefined;
  return approvals.length === 0 ? 'NO_APPROVAL' : 'APPROVAL_STALE';
}

/**
 * Why the head a pull request merged without an approval is not the operators' own, or undefined: GitHub records no
 * trace of what the merger saw, and refuses an author the approval of their own pull request, but it records who moved
 * a branch, from what to what, after the branch is deleted too. Every change of the branch of the head, from the last update
 * before the merge down to the creation of the branch, each the one that left what the next one started from,
 * must be an operator's: a commit an undeclared account pushed under the operator's last push is refused. What the
 * branch did after the merge, and a branch of the same name deleted before this one was created, are not read.
 */
async function headRefusal(
  forge: ForgeReader,
  context: LoopContext,
  branch: string,
  head: string,
  mergedAt: number,
): Promise<string | undefined> {
  let expected = head;
  for (const change of await forge.activity(branch)) {
    if (change.at > mergedAt) continue;
    // GitHub timestamps can tie. Automatic branch deletion contributes no head, but a simultaneous push
    // cannot be ordered with respect to the merge.
    if (change.at === mergedAt) {
      if (change.type === 'branch_deletion') continue;
      return 'HEAD_CHRONOLOGY_UNPROVEN';
    }
    if (change.after !== expected) return 'HEAD_UNRECORDED';
    if (!context.operators.some((operator) => operator === change.actor)) return 'HEAD_PUSHED_BY_UNDECLARED';
    if (change.type === 'branch_creation') return change.before === NO_COMMIT ? undefined : 'HEAD_UNRECORDED';
    expected = change.before;
  }
  return 'HEAD_UNRECORDED';
}

/** The documents the head holds, each validated, in their order; or the refusal of the first that is not. */
export async function validatedDocuments(
  forge: ForgeReader,
  context: LoopContext,
  chain: readonly ForgeCommit[],
  tree: readonly string[],
): Promise<LoopDocument[] | string> {
  const held: { document: LoopDocument; at: number }[] = [];
  for (const document of DOCUMENTS) {
    const path = documentPath(context.name, document);
    const present = tree.includes(path);
    const at = lastChange(chain, [path]);
    if (at < 0) {
      if (present) return `LOOP_DOCUMENT_UNVALIDATED: ${document}: FROM_DESTINATION`;
      continue;
    }
    const reason = await changeRefusal(forge, context, chain, at, path, present && document !== 'intent');
    if (reason !== undefined) return `LOOP_DOCUMENT_UNVALIDATED: ${document}: ${reason}`;
    if (present) held.push({ document, at });
  }
  return ordered(held);
}

/** The documents held, oldest change first, are the first ones of the order. */
function ordered(held: readonly { document: LoopDocument; at: number }[]): LoopDocument[] | string {
  const oldestFirst = [...held].sort((a, b) => b.at - a.at).map(({ document }) => document);
  const misplaced = oldestFirst.find((document, index) => document !== DOCUMENTS[index]);
  return misplaced === undefined ? oldestFirst : `LOOP_ORDER: ${misplaced}`;
}
