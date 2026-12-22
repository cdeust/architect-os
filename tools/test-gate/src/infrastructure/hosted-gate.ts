import { collectCommand } from './hosted-collect.js';
import {
  ANNOUNCEMENT,
  derive,
  MANIFEST,
  PLAN,
  readConfig,
  readerOf,
  receipt,
  settled,
  timingReceipt,
  type HostedJob,
  type Job,
} from './hosted-job.js';
import { replayLane, verifyLane } from './hosted-lane.js';
import { planCommand } from './hosted-planning.js';
import { discardTimings, type FreshReceipt } from './timing-journal.js';

const LANE_COMMANDS: readonly (string | undefined)[] = ['inventory', 'verify', 'replay'];

/**
 * `hosted-gate lanes`, `inventory|verify|replay <lot>` or `collect <plan annoncé>`, run in `root`. A job derives the
 * whole plan at most once, from the checkout it runs in (the judged commit, its first parent, the descriptive files of
 * the tree), and trusts no plan of another job (journal 272):
 * - `lanes`, in the plan job and in the judge, derives it, announces its lanes and keeps it in `mutation-plan.json`;
 * - `inventory`, in the native job of a lane, derives it and writes the manifest of its lane;
 * - `verify`, in that job, reads that manifest, bound to this checkout;
 * - `replay`, in the replay job of a lane, inventories again the files of the manifest the producer uploaded, and only
 *   those, forms the slice again from its patterns and requires the same manifest, byte for byte;
 * - `collect`, the judge, reads the plan its own `lanes` kept, bound to this checkout, and requires the receipts of
 *   exactly its lanes, each manifest equal to its own. What the plan job announced starts the lanes and is compared
 *   with that plan; it is never read as one.
 *
 * The perimeter is that of rule 5: the changed lines are mutated, the canary and the perimeter replayed.
 */
export async function runHostedGate(args: readonly string[], given: HostedJob): Promise<number> {
  const job = settled(given);
  const [command, selected] = args;
  const lane = Number(selected);
  // A matrix of GitHub Actions holds at most 256 jobs: three digits name any lane a plan can open.
  const validLane = args.length === 2 && /^[1-9][0-9]{0,2}$/.test(String(selected));
  const planning = command === 'lanes' && args.length === 1;
  const collecting = command === 'collect' && args.length === 2;
  try {
    if (!planning && !collecting && (!validLane || !LANE_COMMANDS.includes(command)))
      throw new Error('usage : hosted-gate lanes | inventory|verify|replay <lot> | collect <plan annoncé>');
    const fresh = clearEarlier(job, command, lane);
    const read = readerOf(job.workspace);
    const config = readConfig(read);
    if (collecting) {
      job.workspace.remove(config.reports.mutation);
      if (config.replay !== undefined) job.workspace.remove(config.replay.record);
    }
    const derivation = derive(job, read, config);
    if (planning || command === 'inventory') return await planCommand(derivation, planning, lane);
    if (command === 'verify') return await verifyLane(derivation, lane);
    if (command === 'replay') return await replayLane(derivation, lane, fresh!);
    return await collectCommand(derivation, selected);
  } catch (error) {
    job.out.write(`porte de test hébergée : ${(error as Error).message}\n`);
    return 1;
  }
}

/**
 * What an earlier run of the command left, removed before anything here can refuse: the plan and announcement
 * of `lanes`, the manifest of `inventory`, the receipt of `replay` and its timings, whose fresh receipt it returns.
 */
function clearEarlier(job: Job, command: string | undefined, lane: number): FreshReceipt | null {
  const { workspace } = job;
  if (command === 'lanes') {
    workspace.remove(ANNOUNCEMENT);
    workspace.remove(PLAN);
  }
  if (command === 'inventory') workspace.remove('reports/' + MANIFEST);
  if (command === 'replay') workspace.remove(receipt(lane));
  return command === 'replay' ? discardTimings(workspace, timingReceipt(lane)) : null;
}
