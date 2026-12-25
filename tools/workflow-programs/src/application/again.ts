// The job `decide-again` of pipeline-after-merge.yml: whether this run of the merge chain starts a new one, and when. A
// job stops because of what it read, and says so, or for want of an answer: of GitHub, of a machine, of a step before its
// program. The second kind would leave a pull request with no check, no merge or no test of its commit, and nothing else
// wakes the chain. A new run is given the number of the run that woke this one, and nothing that this one decided
// (docs/design/journal/430.md, 445.md).
// Source: https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event
import { get, isRecord, item } from '#workflow-programs/domain/json.js';
import type { Decide, Forge } from '#workflow-programs/domain/ports.js';
import { LostAnswer, demand } from '#workflow-programs/domain/refusal.js';

/** What the job acts with. */
export interface Restart {
  readonly forge: Forge;
  readonly repository: string;
  /** The decisions that `rattle/merge_again` proves. */
  readonly decide: Decide;
  /** The time, in milliseconds. */
  readonly clock: () => number;
  readonly wait: (ms: number) => Promise<unknown>;
  /** Whether a person, or the job that starts lost jobs again, started this run again: its time begins then. */
  readonly rerun: boolean;
}

/**
 * How long the chain asks again since its first loss; past it, this job says so and job-retry.yml runs it again. The
 * longest limit of the API whose end is known is that of the hour.
 * source: docs.github.com, "Rate limits for the REST API", "Primary rate limit for GITHUB_TOKEN in GitHub Actions".
 */
const HOUR_MS = 3_600_000;
/**
 * The shortest wait; each one after it is as long as the trouble already lasts, so it doubles.
 * source: the same page: "Otherwise, wait for at least one minute before retrying. If your request continues to fail due
 * to a secondary rate limit, wait for an exponentially increasing amount of time between retries".
 */
const MINUTE_MS = 60_000;

const NUMBER = /^[1-9][0-9]*$/;

/** The number of the run that woke this one, as `resolve` reads it. */
function sourceOf(event: unknown): string {
  const inputs = get(event, 'inputs');
  const id = inputs === undefined ? get(get(event, 'workflow_run'), 'id') : get(inputs, 'run');
  demand(NUMBER.test(String(id)), 'invalid source run ID');
  return String(id);
}

/** When the trouble began, as an earlier run of the chain wrote it; none in a run that a person or an event started. */
function troubleOf(event: unknown, now: number): number | undefined {
  const since = get(get(event, 'inputs', {}), 'since', '');
  if (since === '') return undefined;
  demand(NUMBER.test(String(since)) && Number(since) <= now, 'the time given is not one that has passed');
  return Number(since);
}

/** What the jobs of this run came to: `needs`, as GitHub gives it to a job. */
function standing(needs: unknown, decide: Decide): { asked: boolean; lost: boolean } {
  demand(isRecord(needs), 'the jobs of this run are not given');
  const jobs = Object.values(needs);
  const says = (job: unknown, name: string): boolean => get(item(job, 'outputs'), name) === 'true';
  return {
    asked: jobs.some((job) => says(job, 'again')),
    lost: jobs.some((job) => {
      const stopped = ['failure', 'cancelled'].includes(String(item(job, 'result')));
      return decide('ending', { stopped, refused: says(job, 'settled') }) === 'lost';
    }),
  };
}

/** Starts a new run when one is due, and says what it did. */
export async function again(event: unknown, needs: unknown, context: Restart): Promise<string> {
  const { forge, repository, decide, clock, wait } = context;
  const run = sourceOf(event);
  const began = clock();
  const since = (context.rerun ? undefined : troubleOf(event, began)) ?? began;
  let { asked, lost } = standing(needs, decide);
  let unanswered = new LostAnswer('a job is still without its answer after an hour');
  for (;;) {
    const lasts = clock() - since;
    const answer = decide('again', { asked, lost, spent: lasts >= HOUR_MS });
    if (answer === 'never') {
      // Without an answer still: job-retry.yml runs this job again, and its hour begins then.
      if (lost) throw unanswered;
      return 'no new run: each job of this one said what it came to';
    }
    const isLater = answer === 'later';
    if (isLater) await wait(Math.max(MINUTE_MS, lasts));
    const inputs = isLater ? { run, since: String(since) } : { run };
    try {
      const path = `/repos/${repository}/actions/workflows/pipeline-after-merge.yml/dispatches`;
      await forge.request('POST', path, { ref: 'main', inputs });
      return `a new run decides again on run ${run}`;
    } catch (error) {
      if (!(error instanceof LostAnswer)) throw error;
      unanswered = error;
      asked = false;
      lost = true;
    }
  }
}
