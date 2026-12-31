// The commit proposed to a maintainer (docs/design/journal/506.md): the difference the merge of the Build made, without
// the paths of the loop, on a commit of their branch. It is written from the objects that were reviewed, then read back
// from the store and compared before anything uses it.
import { loopPathOf } from '../domain/loop-paths.js';
import type { Author } from '../domain/target.js';
import { sameChanges } from '../domain/upstream.js';
import type { Assembly, UpstreamRefusal } from '../domain/upstream-ports.js';

export interface ProposedCommit {
  readonly commit: string;
  /** The commit of the maintainer it follows. */
  readonly base: string;
  /** The paths it changes, in the order of git. */
  readonly files: readonly string[];
}

/** The merge of the pull request of the Build: what the default branch held before it, and after. */
export interface BuildMerge {
  readonly before: string;
  readonly after: string;
}

/**
 * A difference and never a tree: the default branch of the target also holds the changes merged before this one, which
 * the maintainer may not have yet. A file that differs between the two sides is refused: what was reviewed there was
 * another change than the one the maintainer would read.
 */
export function proposedCommit(
  { before, after }: BuildMerge,
  base: string,
  written: { readonly message: string; readonly author: Author },
  assembly: Assembly,
): ProposedCommit | { readonly reason: UpstreamRefusal } {
  const own = (path: string): boolean => loopPathOf(path) !== undefined;
  // One of their files at a path of the loop would be left out without a word.
  if (assembly.paths(base).some(own))
    return { reason: 'le dépôt du mainteneur contient un des chemins de la boucle' };
  const changes = assembly.changes(before, after).filter(({ path }) => !own(path));
  if (changes.length === 0) return { reason: "l'étape ne change rien hors des chemins de la boucle" };
  const files = changes.map(({ path }) => path);
  const apart = assembly.changes(base, before).map(({ path }) => path);
  if (files.some((path) => apart.includes(path)))
    return { reason: "un fichier que l'étape change n'est pas le même chez le mainteneur" };
  const commit = assembly.commit({ parent: base, changes, ...written, datedAs: after });
  return sameChanges(assembly.changes(base, commit), changes)
    ? { commit, base, files }
    : { reason: "le commit proposé n'est pas la différence relue, sans les chemins de la boucle" };
}
