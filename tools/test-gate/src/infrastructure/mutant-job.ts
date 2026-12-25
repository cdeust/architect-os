import type { Known } from './first-run.js';
import type { Checkout } from './hosted-job.js';
import { jsonText } from './json.js';
import { MutantJudge } from './mutant-judge.js';
import { MutantWork, type Findings, type Receipt } from './mutant-work.js';
import { journalOf, openTimingJournal } from './timing-journal.js';

/** What a job that judged mutants left in `directory`: what it found, and how long each run of it took. */
export const foundIn = (directory: string) => directory + '/found.json';
const timesIn = (directory: string) => directory + '/timings.json';

/** Every file such a job leaves, to remove before a new one can refuse. */
export function receiptsOf(directory: string): string[] {
  return [foundIn(directory), timesIn(directory), journalOf(timesIn(directory))];
}

/**
 * Judges mutants in this checkout: the canary first, then what `judge` asks. What it found is left in `directory`, bound
 * to the plan, to the first run and to `units`, with the time of each run beside it, recorded and never judged.
 */
export async function judging(
  { job, mutants, read, canary, policy }: Checkout,
  known: Known,
  directory: string,
  units: Pick<Receipt, 'units'>,
  judge: (work: MutantWork) => Promise<Receipt['found']>,
): Promise<{ readonly canary: Findings; readonly found: Receipt['found'] }> {
  const { workspace } = job;
  const reports = workspace.path(mutants.work);
  workspace.remove(mutants.work);
  const bound = { plan: known.hash, evidence: known.evidence, ...units };
  const journal = openTimingJournal(workspace, timesIn(directory), bound, ['runs']);
  try {
    const runner = job.runner(job.root, mutants.profile, reports);
    const work = new MutantWork(
      known,
      policy,
      new MutantJudge(workspace, runner, (run) => journal.record('runs', run)),
      read,
    );
    const proved = await work.canary(canary);
    const found = await judge(work);
    workspace.write(foundIn(directory), jsonText({ ...bound, canary: [...proved], found }));
    return { canary: proved, found };
  } finally {
    journal.close();
  }
}
