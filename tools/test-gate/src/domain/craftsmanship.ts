import type { ChangedPath } from './diff.js';

/**
 * The paths the craftsmanship checker judges as the files of a change (docs/design/journal/296.md): every path the
 * gate lists as changed against the first parent it judged, a deleted one excepted since no file is left to read, and
 * every untracked path, which is an addition too. Git lists an untracked path in no diff, so no path comes twice. In
 * the order of their code units, so that two runs on one tree give one list.
 */
export function judgedPaths(changed: readonly ChangedPath[], untracked: readonly string[]): string[] {
  const kept = changed.filter(({ deleted }) => !deleted).map(({ path }) => path);
  return [...kept, ...untracked].sort();
}
