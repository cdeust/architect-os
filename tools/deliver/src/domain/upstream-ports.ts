// The ports of the branch proposed to a maintainer (docs/design/journal/506.md). Their repository is a side of its own,
// with no method that writes: no code of the use case can push there.
import type { Repository } from './ports.js';
import type { Author } from './target.js';

/** A check of the target, played whole by the host. */
export interface DeclaredCheck {
  readonly name: string;
  readonly command: readonly string[];
  readonly limitSeconds: number;
}

/** What git holds at a path: its mode and its object, `undefined` when it holds nothing there. */
export type Held = { readonly mode: string; readonly object: string } | undefined;

/** One path that differs between two commits. A rename is two of them. */
export interface TreeChange {
  readonly path: string;
  readonly before: Held;
  readonly after: Held;
}

/** The commit to propose: every value is the host's or the target's. */
export interface CommitRequest {
  /** The commit it follows, and whose tree receives the changes. */
  readonly parent: string;
  readonly changes: readonly TreeChange[];
  readonly message: string;
  /** Author and committer. */
  readonly author: Author;
  /** The commit whose date the new one takes: the same request writes the same commit. */
  readonly datedAs: string;
}

/** The contents of files, by their objects. */
export interface Contents {
  /** The object of `theirs` with the difference from `before` to `after`; undefined when the two touch the same lines. */
  merge(before: string, after: string, theirs: string): string | undefined;
  /** The bytes of an object, a character each. */
  text(object: string): string;
}

/** Reads and writes objects in the store of the target; no branch moves. */
export interface Assembly extends Contents {
  /** Every path that differs between two commits, in the order of git. */
  changes(from: string, to: string): readonly TreeChange[];
  /** Every path of the tree of `commit` that is not a folder; refused when a name cannot be written as it is. */
  paths(commit: string): readonly string[] | Refused;
  commit(request: CommitRequest): string;
}

/** The repository of the maintainer: read, never written. */
export interface UpstreamRemote {
  /** The commit its branch is at now. */
  tip(): string;
}

/** The target, where the loop runs and where the branch is created. Its `push`, asked to create, never moves a branch. */
export type TargetRemote = Pick<Repository, 'remoteHead' | 'parents' | 'isAncestor' | 'push'>;

/** A check played on the commit to propose. */
export interface ReplayedCheck {
  readonly name: string;
  readonly passed: boolean;
  /** Its limit, or an interruption, ended it. */
  readonly stopped: boolean;
  readonly durationSeconds: number;
}

/** Plays checks in a checkout of `commit` alone, under the isolation they had in the Step. */
export interface Replay {
  play(commit: string, checks: readonly DeclaredCheck[]): Promise<readonly ReplayedCheck[]>;
}

/** The conversation of the merged pull request of the Build. */
export interface BuildPull {
  /** Every comment, as it was written. */
  comments(): readonly string[];
  comment(text: string): void;
}

/** What no branch is proposed for; `files` are the paths a person has to look at, as git gives them. */
export interface Refused {
  readonly reason: UpstreamRefusal;
  readonly files?: readonly string[];
}

/** Why no branch is proposed: a closed list of fixed strings, never a text read from a port. */
export type UpstreamRefusal =
  | "l'étape ne change rien hors des chemins de la boucle"
  | 'le dépôt du mainteneur contient un des chemins de la boucle'
  | "le mainteneur a changé les mêmes lignes ou les mêmes fichiers que l'étape : voir docs/target.md, When the maintainer has moved"
  | "le dépôt du mainteneur contient un nom de fichier qui n'est pas en UTF-8"
  | 'le mainteneur a déjà ce changement'
  | "le commit proposé n'est pas la différence relue, sans les chemins de la boucle"
  | "la base n'est pas un commit de la branche du mainteneur"
  | 'cette branche existe déjà avec un autre contenu'
  | 'un contrôle a échoué sur le commit proposé'
  | "le commit proposé n'est pas celui que les contrôles ont joué"
  | 'la création de la branche est refusée';
