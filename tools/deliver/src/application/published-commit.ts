// The commit a delivery from a fork publishes (docs/design/journal/506.md): assembled once, at the delivery, from the
// objects the step already proved, then proved again from the store before anything is pushed.
import type { Assembly, Destination } from '../domain/fork-ports.js';
import type { Reason } from '../domain/ports.js';
import { hostFolderOf, hostFolders, maintainerHolds } from '../domain/publication.js';
import type { Author } from '../domain/target.js';

export interface PublishedCommit {
  readonly commit: string;
  /** The commit of the maintainer it follows. */
  readonly base: string;
  /** The paths it changes, in order. */
  readonly files: readonly string[];
}

type Refused = { readonly reason: Reason };

/**
 * The commit of the maintainer the step started from: `origin` itself, or, when the preparation of the worktree added
 * commits of the host first (the ledger of its errors), the one under them. A commit that changes anything else, or that
 * has not one parent, is not passed over.
 */
function maintainersCommit(origin: string, tip: string, repository: Destination): string | undefined {
  let at = origin;
  while (!repository.isAncestor(at, tip)) {
    const [parent, ...others] = repository.parents(at);
    if (parent === undefined || others.length > 0) return undefined;
    if (repository.changedPaths(parent, at).some((path) => hostFolderOf(path) === undefined))
      return undefined;
    at = parent;
  }
  return at;
}

/** What the store holds of the published commit, against what was reviewed. */
function proved(published: PublishedCommit, reviewed: string, repository: Destination): Reason | undefined {
  const { commit, base, files } = published;
  const parents = repository.parents(commit);
  const missing = repository.changedPaths(reviewed, commit);
  const ours = (path: string): boolean => hostFolders().some((folder) => path.startsWith(`${folder}/`));
  if (parents.length !== 1 || parents[0] !== base || !missing.every(ours)) {
    return "le commit publié n'est pas le commit relu sans nos dossiers";
  }
  if (files.some((path) => hostFolderOf(path) !== undefined)) {
    return "le commit publié n'est pas le commit relu sans nos dossiers";
  }
  return files.length === 0 ? "l'étape ne change rien hors de nos dossiers" : undefined;
}

/**
 * The published commit: the tree of the reviewed one without the folders of the host, on the commit of the maintainer,
 * under the identity of the operator. A folder of the maintainer that bears the name of one of ours is refused: leaving
 * it out would lose their files. `tip`: the destination, as last fetched.
 */
export function publishedCommit(
  step: { readonly reviewed: string; readonly origin: string; readonly tip: string },
  written: { readonly message: string; readonly author: Author },
  repository: Destination,
  assembly: Assembly,
): PublishedCommit | Refused {
  const { reviewed, origin, tip } = step;
  const base = maintainersCommit(origin, tip, repository);
  if (base === undefined) return { reason: "le commit du mainteneur d'où part l'étape est introuvable" };
  const taken = assembly
    .topLevel(base)
    .map(hostFolderOf)
    .find((folder) => folder !== undefined);
  if (taken !== undefined) return { reason: maintainerHolds(taken) };
  const tree = assembly.treeWithout(reviewed, hostFolders());
  const commit = assembly.commit({ tree, parent: base, ...written, datedAs: reviewed });
  const published = { commit, base, files: [...repository.changedPaths(base, commit)].sort() };
  const reason = proved(published, reviewed, repository);
  return reason === undefined ? published : { reason };
}
