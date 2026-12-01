import type { ChangedPath } from './diff.js';
import type { Violation } from './violation.js';

/**
 * Rule 8: a file the first parent records under a sealed path of gate.json (`sealed`: a file, or a directory and every
 * file under it) keeps its bytes in the working tree. Changed, its mode changed, removed or renamed (git lists a
 * rename as a removal and an addition) is refused; a new file is accepted. The journal of the design is sealed so: a
 * section, once on the destination, is never rewritten, renamed nor removed (docs/design/journal/145-une-section-par-fichier.md).
 */
export function sealedViolations(
  sealed: readonly string[] | undefined,
  changed: readonly ChangedPath[],
): Violation[] {
  if (sealed === undefined) return [];
  const isSealed = (path: string) => sealed.some((entry) => path === entry || path.startsWith(`${entry}/`));
  return changed
    .filter((change) => !change.added && isSealed(change.path))
    .map(({ path, deleted }) => ({
      rule: 8,
      text: `fichier scellé ${deleted ? 'retiré' : 'changé'} : ${path}`,
    }));
}
