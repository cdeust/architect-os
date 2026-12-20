// @ts-check
import './require-run.mjs';
import { admitHostedBuild } from './hosted-build.mjs';
import { verifyHostedCommit } from './hosted-build-result.mjs';
import { buildArtifact, unpackBuild } from './build-bundle.mjs';

// Admission is issued anew in this runner's private authority directory.
export async function restoreHostedBuild() {
  const { candidate, folder } = buildArtifact();
  const admission = await admitHostedBuild();
  if (candidate.step !== admission.step) throw Error('BUILD_ARTIFACT_INVALID');
  await unpackBuild(admission.worktree, folder, candidate);
  const result = verifyHostedCommit(admission, candidate.parent);
  if (result.commit !== candidate.commit) throw Error('BUILD_RESULT_INVALID');
  return { admission, result };
}
