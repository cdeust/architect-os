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

/**
 * Why the last change of a document is not validated, or undefined when it is: the merge commit of one merged pull
 * request of this repository into this branch, whose change is that path alone, merged by an operator; for the
 * specification and the Plan it still holds, approved by an operator on the head the pull request merged.
 */
export async function changeRefusal(
  forge: ForgeReader,
  context: LoopContext,
  commit: ForgeCommit,
  approval: boolean,
): Promise<string | undefined> {
  const merges = (await forge.pullsInto(context.branch)).filter((pull) => pull.mergeCommit === commit.sha);
  if (merges.length !== 1) return 'NOT_A_PULL_REQUEST';
  const pull = merges[0]!;
  if (pull.headRepository !== context.repository) return 'FORK';
  if (changed(commit).length !== 1) return 'OTHER_FILES';
  const mergedBy = await forge.mergedBy(pull.number);
  if (!context.operators.some((operator) => operator === mergedBy)) return 'MERGED_BY_UNDECLARED';
  return approval ? approvalRefusal(forge, context, pull.number, pull.headSha) : undefined;
}

/**
 * The last decisive review of each operator: an approval, a request for changes, or an approval dismissed. A comment
 * after an approval leaves it standing, as GitHub reads it. An approval on another commit than the merged head is stale.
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
  const approvals = [...last.values()].filter((review) => review.state === 'APPROVED');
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
    const path = documentPath(context.name, document);
    const present = tree.includes(path);
    const at = lastChange(chain, [path]);
    if (at < 0) {
      if (present) return `LOOP_DOCUMENT_UNVALIDATED: ${document}: FROM_DESTINATION`;
      continue;
    }
    const reason = await changeRefusal(forge, context, chain[at]!, present && document !== 'intent');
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
