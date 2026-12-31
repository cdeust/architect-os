// Whether a push of the default branch is the merge of the pull request of a Build (docs/design/journal/506.md): the
// agreement of the operator on the change, and the only one the branch proposed to a maintainer asks for. It is judged
// like the merge of a document (chain.ts), from what the forge records and never from the push itself.
import { isStepName } from '@architect-os/sandbox/step-record';
import { approvalRefusal, MERGE } from './chain.js';
import type { ForgeReader } from './ports.js';

/** The push GitHub ran the job for. */
export interface DefaultBranchPush {
  readonly repository: string;
  readonly branch: string;
  /** The commit the branch holds after it. */
  readonly after: string;
}

/** What the target says of its loop, at the commit the merge was made on. */
export interface BuildTarget {
  readonly repository: string;
  readonly destination: string;
  readonly workPrefix: string;
  readonly operators: readonly number[];
}

/** The merge: its step, the commits the default branch held before and after it, and its pull request. */
export interface MergedBuild {
  readonly step: string;
  readonly before: string;
  readonly after: string;
  readonly pull: number;
}

/** Why a push proposes nothing. It is no failure: most pushes of a default branch are not the merge of a Build. */
export type NotABuild = { readonly nothing: string };

/**
 * `targetAt` reads the description of the target at a commit: the one `before` the merge, so that no change is judged by
 * the description it brings. A merge the forge does not show yet is a refusal, never "nothing": the run is played again.
 */
export async function mergedBuild(
  forge: ForgeReader,
  push: DefaultBranchPush,
  targetAt: (commit: string) => Promise<BuildTarget | NotABuild>,
): Promise<MergedBuild | NotABuild> {
  const { repository, branch, after } = push;
  const records = (await forge.activity(branch)).filter((change) => change.after === after);
  if (records.length === 0) throw new Error('LOOP_PUSH_UNRECORDED_AT_READ');
  if (records.length !== 1 || records[0]!.type !== MERGE) return { nothing: 'NOT_A_MERGE' };
  const { before } = records[0]!;
  const target = await targetAt(before);
  if ('nothing' in target) return target;
  if (target.repository !== repository) return { nothing: 'TARGET_OTHER_REPOSITORY' };
  if (target.destination !== branch) return { nothing: 'NOT_THE_DESTINATION' };
  const [pull, ...others] = (await forge.pullsInto(branch)).filter(
    ({ mergeCommit }) => mergeCommit === after,
  );
  if (pull === undefined) throw new Error('LOOP_MERGE_PULL_NOT_VISIBLE');
  if (others.length > 0) return { nothing: 'SEVERAL_PULL_REQUESTS' };
  const step = pull.headRef.slice(target.workPrefix.length);
  if (!pull.headRef.startsWith(target.workPrefix) || !isStepName(step)) return { nothing: 'NOT_A_BUILD' };
  if (pull.headRepository !== repository) return { nothing: 'FORK' };
  const { operators } = target;
  const mergedBy = await forge.mergedBy(pull.number);
  if (!operators.some((operator) => operator === mergedBy)) return { nothing: 'MERGED_BY_UNDECLARED' };
  const unapproved = await approvalRefusal(forge, operators, pull.number, pull.headSha);
  return unapproved === undefined ? { step, before, after, pull: pull.number } : { nothing: unapproved };
}
