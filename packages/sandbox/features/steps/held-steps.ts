// The folder of `steps/` of the scenarios of Step (journal §333): the folder of the series holds the three files of its
// gates, a name taken holds a published pass too, and the gates of the branch hold; stage-documents.feature plays them.
import { STAGE_FILES } from '../../src/stage-commit.js';
import { seriesOf, stagedSteps, type StagedSteps } from '../../src/stage-documents.js';
import type { StepsFolder } from '../../src/steps-folder.js';

/** `folder`, holding the folders of the series of `branch` and of the names `taken`. */
export function heldSteps(
  taken: ReadonlySet<string>,
  branch: () => string,
  folder: Pick<StepsFolder, 'prepare' | 'publish'>,
): StagedSteps {
  const held = (name: string) =>
    taken.has(name)
      ? [...STAGE_FILES, 'record.json']
      : name === seriesOf(branch())
        ? [...STAGE_FILES]
        : undefined;
  return stagedSteps({ ...folder, held }, () => undefined);
}
