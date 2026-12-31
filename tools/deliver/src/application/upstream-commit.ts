// The commit proposed to a maintainer (docs/design/journal/506.md): the difference the merge of the Build made, without
// the paths of the loop, on a commit of their branch. It is written from the objects that were reviewed, then read back
// from the store and compared before anything uses it. A file the maintainer changed since keeps their change: the
// reviewed difference is put on it, line by line, or refused (docs/design/journal/510.md).
import { isDeepStrictEqual } from 'node:util';
import { loopPathOf } from '../domain/loop-paths.js';
import type { Author } from '../domain/target.js';
import { obstructed, onTheirVersion } from '../domain/their-version.js';
import { sameChanges } from '../domain/upstream.js';
import type { Assembly, Refused, TreeChange } from '../domain/upstream-ports.js';

export interface ProposedCommit {
  readonly commit: string;
  /** The commit of the maintainer it follows. */
  readonly base: string;
  /** The paths it changes, in the order of git. */
  readonly files: readonly string[];
  /** The paths among them whose version at the maintainer's was not the reviewed one: it now has the reviewed lines. */
  readonly moved: readonly string[];
}

/** The merge of the pull request of the Build: what the default branch held before it, and after. */
export interface BuildMerge {
  readonly before: string;
  readonly after: string;
}

const CONFLICT =
  "le mainteneur a changé les mêmes lignes ou les mêmes fichiers que l'étape : voir docs/target.md, When the maintainer has moved";

const pathsOf = (changes: readonly TreeChange[]): readonly string[] => changes.map(({ path }) => path);

/** The reviewed changes as the commit on `base` has to make them, or the files a person has to look at. */
function changesOn(
  base: string,
  before: string,
  reviewed: readonly TreeChange[],
  theirs: readonly string[],
  assembly: Assembly,
): { readonly changes: readonly TreeChange[]; readonly moved: readonly string[] } | Refused {
  const apart = new Map(assembly.changes(base, before).map((change) => [change.path, change.before]));
  const blocked = new Set(obstructed(reviewed, theirs));
  const changes = reviewed.map((change) => {
    const { path } = change;
    const held = apart.has(path) ? apart.get(path) : change.before;
    const put = blocked.has(path) ? undefined : onTheirVersion(change, held, assembly);
    return put && { path, before: held, after: put.after };
  });
  const files = pathsOf(reviewed.filter((_, at) => changes[at] === undefined));
  if (files.length > 0) return { reason: CONFLICT, files };
  const left = (changes as readonly TreeChange[]).filter(
    ({ before: held, after }) => !isDeepStrictEqual(held, after),
  );
  if (left.length === 0) return { reason: 'le mainteneur a déjà ce changement' };
  return { changes: left, moved: pathsOf(left).filter((path) => apart.has(path)) };
}

/**
 * A difference and never a tree: the default branch of the target also holds the changes merged before this one, which
 * the maintainer may not have yet. What is compared, once the commit is written: it changes the paths of the reviewed
 * change and no other; where the maintainer has the reviewed version, it holds the reviewed bytes and mode; elsewhere,
 * their bytes with every reviewed line and no other.
 */
export function proposedCommit(
  { before, after }: BuildMerge,
  base: string,
  written: { readonly message: string; readonly author: Author },
  assembly: Assembly,
): ProposedCommit | Refused {
  const own = (path: string): boolean => loopPathOf(path) !== undefined;
  const theirs = assembly.paths(base);
  if ('reason' in theirs) return theirs;
  // One of their files at a path of the loop would be left out without a word.
  if (theirs.some(own)) return { reason: 'le dépôt du mainteneur contient un des chemins de la boucle' };
  const reviewed = assembly.changes(before, after).filter(({ path }) => !own(path));
  if (reviewed.length === 0) return { reason: "l'étape ne change rien hors des chemins de la boucle" };
  const put = changesOn(base, before, reviewed, theirs, assembly);
  if ('reason' in put) return put;
  const { changes, moved } = put;
  const commit = assembly.commit({ parent: base, changes, ...written, datedAs: after });
  return sameChanges(assembly.changes(base, commit), changes)
    ? { commit, base, files: pathsOf(changes), moved }
    : { reason: "le commit proposé n'est pas la différence relue, sans les chemins de la boucle" };
}
