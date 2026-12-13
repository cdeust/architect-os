import type { WatchSchedulerPort } from './scheduled-needs.js';

// Only the job on main binds these inputs to direct needs. Its workflow and the run-scoped
// artifact provide provenance, not a string or the name of a downloaded file. Never parse a log.
export function watchNeeds(env: Readonly<NodeJS.ProcessEnv>): WatchSchedulerPort | undefined {
  if (
    env.GITHUB_ACTIONS !== 'true' ||
    env.GITHUB_REPOSITORY !== 'cdeust/architect-os' ||
    env.GITHUB_WORKFLOW_REF !== 'cdeust/architect-os/.github/workflows/watch.yml@refs/heads/main' ||
    env.GITHUB_JOB !== 'maintain' ||
    env.GITHUB_EVENT_NAME !== 'schedule'
  )
    return undefined;
  const workflow = 'watch.yml';
  // needs may include an earlier result when only failed jobs rerun. Keep the two producer
  // identities separate from the consumer's: scheduledHostFromNeeds requires an exact match.
  const context = { run: env.GITHUB_RUN_ID!, attempt: env.GITHUB_RUN_ATTEMPT! };
  return {
    readDirectDependencies: async () => ({
      workflow,
      context,
      watch: {
        workflow,
        job: 'watch',
        context: { run: env.AOS_WATCH_RUN!, attempt: env.AOS_WATCH_ATTEMPT! },
        result: env.AOS_WATCH_RESULT,
      },
      advisories: {
        workflow,
        job: 'advisories',
        context: { run: env.AOS_ADVISORIES_RUN!, attempt: env.AOS_ADVISORIES_ATTEMPT! },
        result: env.AOS_ADVISORIES_RESULT,
        advisoryObservation: env.AOS_ADVISORY_OBSERVATION,
      },
    }),
  };
}
