// The chain of a step branch, read from the forge (docs/design/journal/336.md): its first-parent history down to its
// base on the destination, and for each artifact the last commit of that history that changed any of its paths.
import { reviewFolder } from '@architect-os/contracts';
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

/** The page a developer reads. */
export const documentPath = (name: string, document: LoopDocument): string =>
  `${reviewFolder(name)}/${document}.md`;

/** The files that travel with each page, both on merge and on revert (§357, §364). */
const COMPANIONS: Record<LoopDocument, readonly string[]> = {
  intent: [],
  spec: ['define.json', 'define-review.json'],
  plan: ['reviewed-plan.json', 'policy.json'],
};

export function artifactPaths(name: string, document: LoopDocument): string[] {
  return [
    documentPath(name, document),
    ...COMPANIONS[document].map((file) => `${reviewFolder(name)}/${file}`),
  ];
}

/** The expected paths are distinct. Neither a rename's old path nor an extra or missing file can match. */
export function exactPaths(files: readonly string[], expected: readonly string[]): boolean {
  return files.length === expected.length && expected.every((path) => files.includes(path));
}

/** The states of a review that decide; a comment does not. */
const DECISIVE = ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'];

/**
 * The first-parent history from the head down to, and without, the first commit the destination holds, the head first.
 * That commit must lie on that history: a branch cut elsewhere that merged the destination as a second parent does not
 * descend from it, while a branch cut from it that merged it since still does. A destination the forge no longer
 * holds is named.
 */
export async function firstParentChain(
  forge: ForgeReader,
  context: LoopContext,
): Promise<{ chain: ForgeCommit[]; base: string } | string> {
  const destination = await forge.branchHead(context.destination);
  if (destination === undefined) return 'LOOP_DESTINATION_MISSING';
  const chain: ForgeCommit[] = [];
  let at: string | undefined = context.head;
  while (at !== undefined && !(await forge.descends(at, destination))) {
    const commit = await forge.commit(at);
    chain.push(commit);
    at = commit.parents[0];
  }
  return at === undefined ? 'LOOP_BRANCH_UNRELATED' : { chain, base: at };
}

/** The commit of the chain that last changed one of `paths`: the state of the chain it names. */
export function lastChange(chain: readonly ForgeCommit[], paths: readonly string[]): number {
  return chain.findIndex((commit) => commit.paths.some((path) => paths.includes(path)));
}

/** The kind of change the forge records when it merges a pull request into a branch, whatever the method. */
const MERGE = 'pr_merge';

/**
 * The approved merge must bring exactly this artifact onto the branch. A multi-file merge or revert introduces
 * one first-parent commit, even if a squash combined several commits of the proposal.
 * Each artifact and each revert needs approval of the merged head by a declared developer (§353).
 */
async function changeRefusal(
  forge: ForgeReader,
  context: LoopContext,
  chain: readonly ForgeCommit[],
  at: number,
  paths: readonly string[],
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
  if (paths.length > 1 && brought.length !== 1) return 'MULTIPLE_COMMITS';
  if (!brought.every((commit) => exactPaths(commit.paths, paths))) return 'OTHER_FILES';
  const mergedBy = await forge.mergedBy(pull.number);
  if (!context.operators.some((operator) => operator === mergedBy)) return 'MERGED_BY_UNDECLARED';
  return approvalRefusal(forge, context, pull.number, pull.headSha);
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
): Promise<readonly ForgeCommit[] | string> {
  const merge = chain[at]!.sha;
  const records = (await forge.activity(context.branch)).filter((change) => change.after === merge);
  if (records.length === 0) return 'MERGE_UNRECORDED_AT_READ';
  const merges = records.filter((change) => change.type === MERGE);
  if (merges.length !== 1) return 'NOT_RECORDED_AS_MERGE';
  const brought: ForgeCommit[] = [];
  for (const commit of chain.slice(at)) {
    brought.push(commit);
    if (commit.parents[0] === merges[0]!.before) return brought;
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
  return standingReviewRefusal(await forge.reviews(number), context.operators, head);
}

/** Both launchers use the same operator list and the same handling of stale and dismissed reviews. */
export function standingReviewRefusal(
  reviews: Awaited<ReturnType<ForgeReader['reviews']>>,
  operators: readonly number[],
  head: string,
): string | undefined {
  const last = new Map<number, { state: string; commit: string }>();
  for (const review of reviews)
    if (operators.includes(review.reviewer) && DECISIVE.includes(review.state))
      last.set(review.reviewer, review);
  const standing = [...last.values()];
  if (standing.some((review) => review.state === 'CHANGES_REQUESTED')) return 'CHANGES_REQUESTED';
  const approvals = standing.filter((review) => review.state === 'APPROVED');
  if (approvals.some((review) => review.commit === head)) return undefined;
  return approvals.length === 0 ? 'NO_APPROVAL' : 'APPROVAL_STALE';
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
    const paths = artifactPaths(context.name, document);
    const present = paths.filter((path) => tree.includes(path)).length;
    if (present && present !== paths.length)
      return `LOOP_DOCUMENT_UNVALIDATED: ${document}: INCOMPLETE_PACKAGE`;
    const at = lastChange(chain, paths);
    if (at < 0) {
      if (present) return `LOOP_DOCUMENT_UNVALIDATED: ${document}: FROM_DESTINATION`;
      continue;
    }
    const reason = await changeRefusal(forge, context, chain, at, paths);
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
