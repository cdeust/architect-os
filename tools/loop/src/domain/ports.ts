// What the decision of the loop reads of the forge (docs/design/journal/336.md): one repository, read only. The
// adapters are the REST API of GitHub (infrastructure/github-forge.ts) and the memory (infrastructure/in-memory-forge.ts);
// features/forge-contract.feature plays the same history on both.

/** Each artifact has a Markdown page. Spec and Plan also carry two companions (§357, §364). */
export type LoopDocument = 'intent' | 'spec' | 'plan';
export const DOCUMENTS: readonly LoopDocument[] = ['intent', 'spec', 'plan'];

/** The files of a pull request past what the forge lists of one: more than any stage writes, never read as whole. */
export type Truncated = 'truncated';

/** A commit: its parents, the first one first, and each path it changes against its first parent. */
export interface ForgeCommit {
  readonly sha: string;
  readonly parents: readonly string[];
  /** Each path added, changed or removed against the first parent; both names of a rename. */
  readonly paths: readonly string[];
}

/** A pull request into a branch, as the list of the forge gives it now. */
export interface ForgePull {
  readonly number: number;
  readonly headRef: string;
  /** Null when the repository of the head is gone (a deleted fork). */
  readonly headRepository: string | null;
  readonly headSha: string;
  readonly open: boolean;
  /** The commit its merge wrote on the branch; null while it is not merged. */
  readonly mergeCommit: string | null;
}

/**
 * A change of a branch the forge records: a push, a force push, its creation, the merge of a pull request. `before` is
 * the commit the branch held before it (forty zeros for a creation), `after` the one it holds after; `actor` is the
 * numeric identifier of the account that made it, null when the account is deleted.
 */
export interface ForgeActivity {
  /** Time of this ref update, in milliseconds since the Unix epoch. */
  readonly at: number;
  readonly type: string;
  readonly before: string;
  readonly after: string;
  readonly actor: number | null;
}

/** A review of a pull request, in the order the forge gives them (oldest first). */
export interface ForgeReview {
  readonly reviewer: number;
  readonly state: string;
  /** The head of the pull request the review was given on. */
  readonly commit: string;
}

export interface ForgeReader {
  /** The commit a branch points at now; undefined when there is no such branch. */
  branchHead(branch: string): Promise<string | undefined>;
  commit(sha: string): Promise<ForgeCommit>;
  /** Every path of the tree of a commit that is not a folder. */
  tree(sha: string): Promise<readonly string[]>;
  /** Regular file at this commit only. Absent or unsuitable entries have no bytes. */
  file(sha: string, path: string, limit: number): Promise<Uint8Array | undefined>;
  /** Every pull request whose base is `branch`, whatever its state, the oldest first. */
  pullsInto(branch: string): Promise<readonly ForgePull[]>;
  /** The numeric identifier of the account that merged a pull request; null when none did, or it is deleted. */
  mergedBy(number: number): Promise<number | null>;
  reviews(number: number): Promise<readonly ForgeReview[]>;
  /** The paths a pull request changes. */
  pullFiles(number: number): Promise<readonly string[] | Truncated>;
  /** Every change the forge records of a branch, a deleted one too, the newest first. */
  activity(branch: string): Promise<readonly ForgeActivity[]>;
  /**
   * Whether `head` is `ancestor` or descends from it; false when they share no history. A commit the forge does not hold
   * is refused by name, never read as "no": a descent the decision cannot read must not open a stage.
   */
  descends(ancestor: string, head: string): Promise<boolean>;
}

/** What a merge of an artifact triggers: a stage and the state of the chain that triggered it, or a named refusal. */
export type LoopDecision =
  | { readonly stage: 'spec' | 'plan'; readonly since: string }
  | { readonly stage: 'build'; readonly since: string; readonly base_sha: string }
  | { readonly refusal: string };

/** Where the decision is published for the operator: a check on the head commit. */
export interface DecisionPublisher {
  publish(head: string, decision: LoopDecision): Promise<void>;
}
