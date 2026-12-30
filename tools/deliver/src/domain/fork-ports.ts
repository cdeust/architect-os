// The ports of a delivery from a fork (docs/design/journal/506.md), beside those of ports.ts. The destination and the
// head are two sides, each with its own type: the destination has no method that writes, so that no code of the use
// case can push there.
import type { Forge, ReplayedCheck, Repository } from './ports.js';
import type { Author, DeclaredCheck } from './target.js';

/** The worktree, and the destination as its remote answers: read, never written. */
export type Destination = Pick<
  Repository,
  | 'holdsNestedRepository'
  | 'isClean'
  | 'head'
  | 'parents'
  | 'changedPaths'
  | 'committedFile'
  | 'readAddresses'
  | 'fetch'
  | 'remoteHead'
  | 'isAncestor'
>;

/** The head repository, as git reaches it. */
export interface HeadRemote extends Pick<Repository, 'pushAddresses' | 'refresh' | 'remoteHead' | 'push'> {
  /**
   * Asks the remote to create `branch` at `hash`, everything but the act: the remote authenticates git, and nothing is
   * written. 'taken': the branch is there at another commit. 'unreachable': git got no such answer.
   */
  rehearsePush(hash: string, branch: string): 'pushable' | 'taken' | 'unreachable';
}

/** What the forge says of the head repository. */
export interface HeadFacts {
  /** The canonical `owner/name`. */
  readonly name: string;
  /** The repositories it is a fork of: its parent, and the source of the network. */
  readonly forkOf: readonly string[];
  /** Whether the account of the client may push there. */
  readonly push: boolean;
}

/** The forge of the destination, asked for a pull request whose head is in another repository. */
export interface ForkForge extends Pick<Forge, 'canonicalName' | 'identity' | 'openPullRequest'> {
  /** Undefined when the client cannot read the head repository. */
  headRepository(): HeadFacts | undefined;
}

/** The commit to publish: every value is the host's or the operator's. */
export interface CommitRequest {
  readonly tree: string;
  readonly parent: string;
  readonly message: string;
  /** Author and committer. */
  readonly author: Author;
  /** The commit whose date the new one takes: the same request writes the same commit. */
  readonly datedAs: string;
}

/** Writes objects in the store of the worktree; no branch moves. */
export interface Assembly {
  /** The names at the root of the tree of `commit`, files and folders. */
  topLevel(commit: string): readonly string[];
  /** The tree of `commit` without its top-level folders `folders`. */
  treeWithout(commit: string, folders: readonly string[]): string;
  commit(request: CommitRequest): string;
}

/** Plays checks in a checkout of `commit` alone, under the isolation they had in the step. */
export interface Replay {
  play(commit: string, checks: readonly DeclaredCheck[]): Promise<readonly ReplayedCheck[]>;
}

/** The person who publishes. */
export interface Operator {
  /** Shows the page whole, and says whether the operator typed the word that confirms it. */
  confirms(page: string): Promise<boolean>;
}
