import { retiredFiles } from '../domain/debt.js';
import {
  changedLines,
  parseRawDiff,
  requireSharedLineCoordinates,
  wholeFile,
  type ChangedFile,
} from '../domain/diff.js';
import { isProduction, mayHoldProduction, type Layout } from '../domain/layout.js';
import { requireLiteralMutationPath } from '../domain/mutate-pattern.js';
import { perimeterOf } from '../domain/mutation.js';
import type { GateConfig } from './config.js';
import { readDebt } from './debt.js';
import type { GitRepository } from './git.js';
import type { Workspace } from './workspace.js';

/**
 * The production files of `layout` that changed: the diff against the first parent (every tracked file without one),
 * plus untracked files as whole additions. Each is read as a mutation source, refused when Stryker could not take it
 * literally or would not count its lines as git does.
 */
export function changedFiles(
  repository: GitRepository,
  workspace: Workspace,
  firstParent: string | null,
  layout: Layout,
): ChangedFile[] {
  const include = (path: string) => isProduction(layout, path);
  const whole = (path: string) => wholeFile(path, mutationSource(workspace, path));
  requireNoSourceLink(workspace, layout);
  const untracked = repository.untracked().filter(include);
  if (firstParent === null) {
    // A file of the index that the checkout no longer holds is no addition of a root commit.
    const held = repository.tracked().filter((path) => include(path) && workspace.readSource(path) !== null);
    return [...held, ...untracked].map(whole);
  }
  const changed = parseRawDiff(repository.changedPaths(firstParent)).filter(({ path }) => include(path));
  const linesOf = (path: string) => {
    mutationSource(workspace, path);
    return changedLines(path, repository.patch(firstParent, path));
  };
  return [
    ...changed.map(({ path, deleted }) => ({ path, deleted, lines: deleted ? [] : linesOf(path) })),
    ...untracked.map(whole),
  ];
}

/**
 * Git lists a link as one path, ignores some, and keeps the others of the first parent out of the diff: Node would load
 * through any of them sources no perimeter holds. The directories that can hold sources are walked on disk.
 */
function requireNoSourceLink(workspace: Workspace, layout: Layout): void {
  const [link] = workspace.linksWhere(
    (path) => isProduction(layout, path) || mayHoldProduction(layout, path),
  );
  if (link !== undefined) throw new Error('GATE_SOURCE_LINK : ' + link);
}

/** The text of a production file, refused when Stryker could not take it. */
function mutationSource(workspace: Workspace, path: string): string {
  const source = workspace.requireSource(path);
  requireLiteralMutationPath(path);
  requireSharedLineCoordinates(path, source);
  return source;
}

/** The mutation debt registry and the perimeter Stryker must mutate: rule 5's, plus the files of retired entries. */
export function mutationScope(
  config: GateConfig,
  changes: readonly ChangedFile[],
  workspace: Workspace,
  repository: GitRepository,
  firstParent: string | null,
) {
  const debt = readDebt(config.debt, workspace, repository, firstParent);
  const production = workspace.glob(config.production);
  return { debt, perimeter: perimeterOf(config, changes, retiredFiles(debt, production)) };
}

export type MutationScope = ReturnType<typeof mutationScope>;
