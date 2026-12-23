import {
  FIRST_RUN,
  FIRST_RUN_NATIVE,
  FIRST_RUN_TIMES,
  evidenceText,
  firstRunText,
  joinFirstRun,
  knownFrom,
} from './first-run.js';
import { planText } from './gate-plan.js';
import {
  checkoutOf,
  derivePlan,
  planGiven,
  PLAN,
  settled,
  type Checkout,
  type HostedJob,
} from './hosted-job.js';
import { judging, receiptsOf } from './mutant-job.js';
import { mutantReport } from './mutant-report.js';
import { concluded, laneMutants, unitsAfter } from './mutant-work.js';

const JUDGED = 'reports/mutation';

/**
 * The gate of one machine: the work of the hosted jobs, each division in one part, one after the other. `first-run`
 * writes the plan and what Stryker plays, then `mutants` judges the canary and every mutant of the change from what
 * Stryker recorded, and writes the mutation report.
 */
export async function runLocalMutants(command: 'first-run' | 'mutants', given: HostedJob): Promise<number> {
  const { workspace } = given;
  if (command === 'first-run')
    for (const path of [PLAN, FIRST_RUN, FIRST_RUN_NATIVE, FIRST_RUN_TIMES]) workspace.remove(path);
  else for (const path of receiptsOf(JUDGED)) workspace.remove(path);
  const derived = checkoutOf(settled(given));
  const checkout = { ...derived, policy: { ...derived.policy, maxJobs: 1 } };
  if (command === 'mutants') return mutantsCommand(checkout);
  const plan = await derivePlan(checkout);
  workspace.write(PLAN, planText(plan));
  workspace.write(FIRST_RUN, firstRunText(plan, 1, checkout.policy));
  given.out.write(`premier run : ${plan.scenarios.length} scénario(s)\n`);
  return 0;
}

async function mutantsCommand(checkout: Checkout): Promise<number> {
  const { job, config, read, policy } = checkout;
  job.workspace.remove(config.reports.mutation);
  const plan = planGiven(checkout, read(PLAN));
  const files = { native: read(FIRST_RUN_NATIVE), times: read(FIRST_RUN_TIMES) };
  const known = knownFrom(plan, evidenceText(joinFirstRun(job.root, plan, [files])));
  const mutants = laneMutants(known, 1);
  const { canary, found } = await judging(checkout, known, JUDGED, {}, async (work) => {
    const looked = await work.looks(mutants, () => true);
    const units = unitsAfter(known, looked, policy);
    const judged = [];
    for (const pieces of units) judged.push(await work.unit(pieces));
    return [...concluded(known, looked, units, judged)];
  });
  const all = new Map([...canary, ...found]);
  job.workspace.write(config.reports.mutation, mutantReport(known, all, read).text);
  job.out.write(`mutants : ${all.size} jugé(s)\n`);
  return 0;
}
