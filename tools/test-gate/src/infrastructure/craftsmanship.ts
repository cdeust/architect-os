import { judgedPaths } from '../domain/craftsmanship.js';
import { parseRawDiff } from '../domain/diff.js';
import { parseGateConfig } from './config.js';
import { CONFIG_PATH, type Output } from './gate.js';
import { GitRepository } from './git.js';
import type { Workspace } from './workspace.js';

/** Where the list of the files of the change is written, each path ended by a NUL: tools/test-gate/craftsmanship.sh reads it. */
export const CRAFTSMANSHIP_FILES = 'reports/craftsmanship-files';

/**
 * Writes the files of the change the craftsmanship checker judges (src/domain/craftsmanship.ts), taken from the list the
 * gate holds: the diff against the first parent it judges at the destination of tools/test-gate/gate.json, never a
 * merge base (src/domain/destination.ts). A root commit has no first parent: every tracked file is then a change.
 * Returns the exit code: 0 written, 1 refused (configuration or destination), and the list is removed first, so that a
 * refusal never leaves the list of another run to be read.
 */
export function writeJudgedPaths(root: string, workspace: Workspace, out: Output): number {
  workspace.remove(CRAFTSMANSHIP_FILES);
  try {
    const text = workspace.read(CONFIG_PATH);
    if (text === null) throw new Error(`${CONFIG_PATH} absent`);
    const config = parseGateConfig(text);
    if ('failure' in config) throw new Error(`${CONFIG_PATH} : ${config.failure}`);
    const repository = new GitRepository(root);
    const { firstParent } = repository.judged(config.destination);
    const changed =
      firstParent === null
        ? repository.tracked().map((path) => ({ path, deleted: false, added: true }))
        : parseRawDiff(repository.changedPaths(firstParent));
    const paths = judgedPaths(changed, repository.untracked());
    workspace.write(CRAFTSMANSHIP_FILES, paths.map((path) => `${path}\0`).join(''));
    out.write(`artisanat : ${paths.length} fichier(s) du changement -> ${CRAFTSMANSHIP_FILES}\n`);
    return 0;
  } catch (error) {
    out.write(`artisanat : ${(error as Error).message}\n`);
    return 1;
  }
}
