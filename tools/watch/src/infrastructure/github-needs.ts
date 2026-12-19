import type { WatchSchedulerPort } from './scheduled-needs.js';

// Only the job on main binds these inputs to direct needs. Its workflow and the run-scoped
// artifact provide provenance, not a string or the name of a downloaded file. Never parse a log.
export function watchNeeds(env: Readonly<NodeJS.ProcessEnv>): WatchSchedulerPort | undefined {
  if (
    env.GITHUB_ACTIONS !== 'true' ||
    env.GITHUB_REPOSITORY !== 'cdeust/architect-os' ||
    env.GITHUB_JOB !== 'maintain' ||
    env.GITHUB_EVENT_NAME !== 'schedule'
  )
    return undefined;
  // needs may include an earlier result when only failed jobs rerun. Keep each producer's own identity.
  const context = { run: env.GITHUB_RUN_ID!, attempt: env.GITHUB_RUN_ATTEMPT! };
  if (env.GITHUB_WORKFLOW_REF === 'cdeust/architect-os/.github/workflows/mutation-full.yml@refs/heads/main')
    return mutationFullNeeds(env, context);
  if (env.GITHUB_WORKFLOW_REF !== 'cdeust/architect-os/.github/workflows/watch.yml@refs/heads/main')
    return undefined;
  return watchJobNeeds(env, context);
}

type RunContext = { readonly run: string; readonly attempt: string };

/** The judge of the scheduled full pass, as Maintain needs it: its job, its claim and the steps that formed it. */
function mutationJudge(env: Readonly<NodeJS.ProcessEnv>, workflow: string) {
  return {
    workflow,
    job: 'mutation-full',
    context: { run: env.AOS_MUTATION_RUN!, attempt: env.AOS_MUTATION_ATTEMPT! },
    result: env.AOS_MUTATION_RESULT,
    observation: env.AOS_MUTATION_OBSERVATION,
    artifact: env.AOS_MUTATION_ARTIFACT,
    archive: env.AOS_MUTATION_ARCHIVE,
    refused: env.AOS_MUTATION_REFUSED,
    replay: env.AOS_MUTATION_REPLAY,
    compare: env.AOS_MUTATION_COMPARE,
    exported: env.AOS_MUTATION_EXPORT,
    uploaded: env.AOS_MUTATION_UPLOAD,
  };
}

/** The needs of Maintain in the scheduled full pass: the judge's job, its claim and the files it exported. */
function mutationFullNeeds(env: Readonly<NodeJS.ProcessEnv>, context: RunContext): WatchSchedulerPort {
  const workflow = 'mutation-full.yml';
  return {
    readDirectDependencies: async () => ({
      workflow,
      context,
      commit: env.GITHUB_SHA,
      mutation: mutationJudge(env, workflow),
    }),
  };
}

/** The needs of Maintain in the scheduled Watch: its two jobs and the advisory observation. */
function watchJobNeeds(env: Readonly<NodeJS.ProcessEnv>, context: RunContext): WatchSchedulerPort {
  const workflow = 'watch.yml';
  const watch = () => ({
    workflow,
    job: 'watch',
    context: { run: env.AOS_WATCH_RUN!, attempt: env.AOS_WATCH_ATTEMPT! },
    result: env.AOS_WATCH_RESULT,
  });
  const advisories = () => ({
    workflow,
    job: 'advisories',
    context: { run: env.AOS_ADVISORIES_RUN!, attempt: env.AOS_ADVISORIES_ATTEMPT! },
    result: env.AOS_ADVISORIES_RESULT,
    advisoryObservation: env.AOS_ADVISORY_OBSERVATION,
  });
  return {
    readDirectDependencies: async () => ({ workflow, context, watch: watch(), advisories: advisories() }),
  };
}
