// @ts-check
import './require-run.mjs';
import { join } from 'node:path';
import { realpathSync } from 'node:fs';
import { admitHostedBuild } from './hosted-build.mjs';
import { verifyHostedCommit } from './hosted-build-result.mjs';
import { unpackBuild } from './build-bundle.mjs';

// The workflow must take the status, commit and digest from the producing job and download its
// artifact by ID. No field in the artifact can select a step, a parent, a runner path or a receipt.
export async function restoreHostedBuild() {
  const { BUILD_RESULT, BUILD_SHA, BUNDLE_SHA256, EXECUTION_SHA, RUNNER_TEMP } = process.env;
  if (
    BUILD_RESULT !== 'success' ||
    !BUILD_SHA ||
    !/^[a-f0-9]{40}$/.test(BUILD_SHA) ||
    !BUNDLE_SHA256 ||
    !/^[a-f0-9]{64}$/.test(BUNDLE_SHA256) ||
    !EXECUTION_SHA ||
    !RUNNER_TEMP
  )
    throw Error('BUILD_ARTIFACT_INVALID');
  const folder = join(realpathSync(RUNNER_TEMP), 'candidate');
  const admission = await admitHostedBuild();
  await unpackBuild(admission.worktree, folder, {
    step: admission.step,
    parent: EXECUTION_SHA,
    commit: BUILD_SHA,
    sha256: BUNDLE_SHA256,
  });
  const result = verifyHostedCommit(admission, EXECUTION_SHA);
  if (result.commit !== BUILD_SHA) throw Error('BUILD_RESULT_INVALID');
  return { admission, result };
}
