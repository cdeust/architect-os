// What a run of the workflow says of the required jobs.
import type { CiRequirement, PlannedFamily } from './target.js';
import type { CiJob, CiRun } from './ports.js';

/**
 * `no-runner`: GitHub found no machine for a job: a rerun can still give it one. `stopped`: jobs never ran and GitHub gives no such
 * reason, as when a person cancels the run; nothing starts them again by itself.
 */
export type CiState = 'waiting' | 'green' | 'no-runner' | 'stopped' | 'failed';

/**
 * GitHub returns one job per number and suffix. Check the complete names: a suffix may
 * end in another suffix, and a suffix may start with a digit of the number.
 */
function membersOf(jobs: readonly CiJob[], { prefix, suffixes }: PlannedFamily): string[] | undefined {
  const names = jobs
    // A matrix that did not start is one skipped job, whose name keeps the expression of its number
    // (run 50981678242 of this repository): it is no job of the family.
    .filter(({ name, conclusion }) => !(conclusion === 'skipped' && name.startsWith(prefix + '${{')))
    .map(({ name }) => name)
    .filter((name) => name.startsWith(prefix));
  const count = names.length / suffixes.length;
  if (!Number.isInteger(count)) return undefined;
  const unmatched = new Set(names);
  for (let number = 1; number <= count; number++) {
    for (const suffix of suffixes) {
      if (!unmatched.delete(prefix + number + suffix)) return undefined;
    }
  }
  return names;
}

/**
 * The required jobs alone decide: once they are green, the delivery waits for no other job of the run. Any other answer
 * of a run still going can change, so it is only `waiting`.
 */
export function ciState(
  run: CiRun,
  requiredJobs: readonly string[],
  dependencies: CiRequirement['dependencies'] = {},
): CiState {
  const state = jobsState(run, requiredJobs, dependencies);
  return run.completed || state === 'green' ? state : 'waiting';
}

/** A dependent job can run solely to report that GitHub never assigned its producer a runner. */
function jobsState(
  run: CiRun,
  requiredJobs: readonly string[],
  dependencies: NonNullable<CiRequirement['dependencies']>,
): CiState {
  const uniqueJob = (name: string): CiJob | undefined => {
    const matches = run.jobs.filter((job) => job.name === name);
    return matches.length === 1 ? matches[0] : undefined;
  };
  const jobs: CiJob[] = [];
  for (const name of requiredJobs) {
    const job = uniqueJob(name);
    if (job === undefined) return 'failed';
    const group = Object.hasOwn(dependencies, name) ? dependencies[name] : undefined;
    if (group !== undefined) {
      const planned: string[] = [];
      for (const family of group.plannedProducers ?? []) {
        const members = membersOf(run.jobs, family);
        if (members === undefined) return 'failed';
        // A green aggregate judged a job of each family: a run that shows none is not the gate.
        if (members.length === 0 && job.conclusion === 'success') return 'failed';
        planned.push(...members);
      }
      let producerDidNotSucceed = false;
      let producerEndedOtherwise = false;
      for (const producer of [...group.producers, ...planned]) {
        const upstream = uniqueJob(producer);
        if (upstream === undefined || upstream.failedStep) return 'failed';
        producerDidNotSucceed ||= upstream.conclusion !== 'success';
        producerEndedOtherwise ||= upstream.conclusion !== 'success' && upstream.conclusion !== null;
        jobs.push(upstream);
      }
      if (job.conclusion === 'success' && (producerEndedOtherwise || job.failedStep)) return 'failed';
      if (
        producerDidNotSucceed &&
        job.hadRunner &&
        job.conclusion === 'failure' &&
        job.failedStep &&
        job.firstStepFailure === group.admissionStep
      )
        continue;
    }
    jobs.push(job);
  }
  if (jobs.every((job) => job.conclusion === 'success')) return 'green';
  if (
    jobs.some(
      (job) => job.failedStep || (job.hadRunner && job.conclusion !== 'success' && job.conclusion !== null),
    )
  )
    return 'failed';
  if (jobs.some((job) => job.noMachine)) return 'no-runner';
  // GitHub can end the run in one answer before it ends its jobs in another. Any job counts here, required or not: the
  // reason of a job without a machine is read once they all have their result (gh-forge.ts, `settled`).
  return run.jobs.some((job) => job.conclusion === null) ? 'waiting' : 'stopped';
}
