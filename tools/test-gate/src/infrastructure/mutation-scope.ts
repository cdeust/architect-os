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
  const untracked = repository.untracked();
  const tracked = firstParent === null ? repository.tracked() : [];
  const changed = firstParent === null ? [] : parseRawDiff(repository.changedPaths(firstParent));
  const include = (path: string) => isProduction(layout, path);
  requireNoSourceLink(workspace, layout);
  const source = (path: string) => validateMutationSource(path, workspace.requireSource(path));
  return [
    ...tracked.filter(include).flatMap((path) => {
      // A file of the index that the checkout no longer holds is no addition of a root commit.
      const text = workspace.readSource(path);
      return text === null ? [] : [wholeFile(path, validateMutationSource(path, text))];
    }),
    ...changed
      .filter(({ path }) => include(path))
      .map(({ path, deleted }) => {
        if (!deleted) source(path);
        return {
          path,
          deleted,
          lines: deleted ? [] : changedLines(path, repository.patch(firstParent as string, path)),
        };
      }),
    ...untracked.filter(include).map((path) => wholeFile(path, source(path))),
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

function validateMutationSource(path: string, source: string): string {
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
