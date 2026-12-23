// @ts-check
import './require-run.mjs';
import { buildArtifact, importBuild } from './build-bundle.mjs';
import { replayPasses, restoreRefusedPasses } from './build-passes.mjs';
import { admitHostedBuild } from './hosted-build.mjs';

// Admission is issued anew in this runner's private authority directory, for the first pass from the reviewed Plan and for
// each later one from the refusal before it.
export async function restoreHostedBuild() {
  const { candidate, folder, temp } = buildArtifact();
  const first = await admitHostedBuild();
  if (candidate.step !== first.base || candidate.parent !== first.parent)
    throw Error('BUILD_ARTIFACT_INVALID');
  const commits = await importBuild(first.worktree, folder, candidate);
  restoreRefusedPasses(folder);
  const { admission, passes } = replayPasses(first, commits, 'passed', temp);
  const result = passes.at(-1);
  if (result?.commit !== candidate.commit) throw Error('BUILD_RESULT_INVALID');
  return { build: { step: first.base, start: first.parent }, admission, result };
}
