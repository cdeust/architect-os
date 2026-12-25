import './require-run.mjs';
import { isUnanswered, SILENCE, StepNameSchema, unanswered } from '@architect-os/contracts';
import { saysNothing } from '@architect-os/sandbox/github-answer';

const unavailable = 'BUILD_ARTIFACT_UNAVAILABLE';

// Each receiver checks the artifact before extraction. It separately verifies the bundle digest.
// https://docs.github.com/en/rest/actions/artifacts#get-an-artifact
export async function checkBuildArtifact(env, transport = fetch) {
  const { ARTIFACT_ID, STEP, EXECUTION_SHA, GITHUB_TOKEN, GITHUB_RUN_ID, GITHUB_SHA } = env;
  // The attempt that built it. A later attempt reads it again when its delivery alone failed.
  const { BUILD_ATTEMPT, GITHUB_RUN_ATTEMPT } = env;
  if (
    !GITHUB_TOKEN ||
    !/^[1-9][0-9]*$/.test(ARTIFACT_ID) ||
    !/^[1-9][0-9]*$/.test(GITHUB_RUN_ID) ||
    ![BUILD_ATTEMPT, GITHUB_RUN_ATTEMPT].every((attempt) => /^[1-9][0-9]*$/.test(attempt)) ||
    +BUILD_ATTEMPT > +GITHUB_RUN_ATTEMPT ||
    !StepNameSchema.safeParse(STEP).success ||
    !/^[0-9a-f]{40}$/.test(EXECUTION_SHA) ||
    !/^[0-9a-f]{40}$/.test(GITHUB_SHA)
  )
    throw Error('BUILD_ARTIFACT_INVALID');
  const response = await transport(
    'https://api.github.com/repos/cdeust/architect-os/actions/artifacts/' + ARTIFACT_ID,
    {
      headers: { authorization: 'Bearer ' + GITHUB_TOKEN },
      redirect: 'error',
    },
  ).catch(() => {
    throw unanswered(unavailable);
  });
  if (response.status !== 200)
    throw (await saysNothing(response)) ? unanswered(unavailable) : Error(unavailable);
  const value = await response.json().catch(() => {
    throw unanswered(unavailable);
  });
  const run = value?.workflow_run;
  if (
    value?.expired !== false ||
    !Number.isSafeInteger(value.id) ||
    String(value.id) !== ARTIFACT_ID ||
    value.name !== 'build-' + STEP + '-' + EXECUTION_SHA + '-' + BUILD_ATTEMPT ||
    !Number.isSafeInteger(run?.id) ||
    String(run.id) !== GITHUB_RUN_ID ||
    run.head_branch !== 'main' ||
    run.head_sha !== GITHUB_SHA
  )
    throw Error('BUILD_ARTIFACT_MISMATCH');
}

if (import.meta.main) {
  try {
    await checkBuildArtifact(process.env);
  } catch (error) {
    // The word for which job-retry.yml starts the job again (docs/design/journal/445.md).
    if (isUnanswered(error)) console.log(SILENCE);
    console.error('BUILD_ARTIFACT_REFUSED');
    process.exitCode = 1;
  }
}
