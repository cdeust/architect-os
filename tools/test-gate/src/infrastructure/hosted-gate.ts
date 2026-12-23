import type { Finding } from '../domain/finding.js';
import { numbered } from '../domain/work.js';
import { evidenceText, FIRST_RUN, firstRunText, joinFirstRun, knownFrom, type Known } from './first-run.js';
import { planText, type NamedPlan } from './gate-plan.js';
import {
  checkoutOf,
  derivePlan,
  describePlan,
  planGiven,
  PLAN,
  settled,
  type Checkout,
  type HostedJob,
  type Job,
} from './hosted-job.js';
import { jsonText } from './json.js';
import { foundIn, judging, receiptsOf } from './mutant-job.js';
import { mutantReport } from './mutant-report.js';
import {
  concluded,
  laneMutants,
  parseReceipt,
  requireCanary,
  unitsAfter,
  type Findings,
  type Receipt,
} from './mutant-work.js';
import { parseUnits, unitsText } from './unit-plan.js';

/** The first run joined, with which the mutants are judged. */
export const EVIDENCE = 'reports/first-run.json';
/** What the first looks left to run, cut into units. */
export const UNITS = 'reports/mutant-units.json';
/** The numbers of the jobs of each division, as a matrix reads them (report-files.mjs announces them). */
export const ANNOUNCEMENT = 'reports/gate-jobs.json';

const firstOf = (part: number) => `reports/first-runs/${part}`;
const laneOf = (lane: number) => `reports/lanes/${lane}`;
const unitOf = (unit: number) => `reports/units/${unit}`;

const listed = (jobs: number) => JSON.stringify(numbered(jobs));

/** The commands that take the number of a job, and the ones that take none. */
const NUMBERED: readonly (string | undefined)[] = ['first', 'lane', 'unit'];
const PLAIN: readonly (string | undefined)[] = ['plan', 'evidence', 'units'];

/**
 * The hosted gate, one command for each job of .github/workflows/gate-run.yml:
 * - `plan` derives from the checkout what is to be judged and how many jobs hold it; the judge runs it again;
 * - `first <n>` writes what part n of the first run plays, `evidence` joins its parts;
 * - `lane <n>` takes a first look at the mutants of lane n;
 * - `units` cuts what the lanes left into units, `unit <n>` judges one;
 * - `collect <suite> <first> <lanes> <units>`, the judge, reads every file again from the jobs that made it and
 *   derives everything else from its own plan: the first run joined, the units, and the finding of each mutant.
 *
 * A job works from the plan it is given and names it, the first run and the units by the SHA-256 of their text. So a
 * job that worked from anything but what the judge derives is refused there, and none derives the plan twice.
 */
export async function runHostedGate(args: readonly string[], given: HostedJob): Promise<number> {
  const job = settled(given);
  const [command, selected, ...others] = args;
  // A matrix of GitHub Actions holds at most 256 jobs: three digits name any job a plan can open.
  const numberedJob = /^[1-9][0-9]{0,2}$/.test(String(selected)) && others.length === 0;
  try {
    if (
      !(PLAIN.includes(command) && args.length === 1) &&
      !(NUMBERED.includes(command) && numberedJob) &&
      !(command === 'collect' && args.length === 5)
    )
      throw new Error(
        'usage : hosted-gate plan | first <n> | evidence | lane <n> | units | unit <n> | ' +
          'collect <suite> <premier run> <regards> <restes>',
      );
    clearEarlier(job, command as string, Number(selected));
    const checkout = checkoutOf(job);
    if (command === 'plan') return await planCommand(checkout);
    const plan = planGiven(checkout, checkout.read(PLAN));
    if (command === 'collect') return collectCommand(checkout, plan, args.slice(1));
    if (command === 'first') return firstCommand(checkout, plan, Number(selected));
    if (command === 'evidence') return evidenceCommand(checkout, plan);
    const known = knownFrom(plan, checkout.read(EVIDENCE));
    if (command === 'units') return unitsCommand(checkout, known);
    if (command === 'lane') return await laneCommand(checkout, known, Number(selected));
    return await unitCommand(checkout, known, Number(selected));
  } catch (error) {
    job.out.write(`porte de test hébergée : ${(error as Error).message}\n`);
    return 1;
  }
}

/** What an earlier run of the command left, removed before anything here can refuse. */
function clearEarlier({ workspace }: Job, command: string, number: number): void {
  const written: Record<string, readonly string[]> = {
    plan: [PLAN, ANNOUNCEMENT],
    first: [FIRST_RUN],
    evidence: [EVIDENCE],
    units: [UNITS, ANNOUNCEMENT],
    lane: receiptsOf(laneOf(number)),
    unit: receiptsOf(unitOf(number)),
  };
  for (const path of written[command] ?? []) workspace.remove(path);
}

async function planCommand(checkout: Checkout): Promise<number> {
  const { workspace, out } = checkout.job;
  const plan = await derivePlan(checkout);
  workspace.write(PLAN, planText(plan));
  const { suite, first, lanes } = plan.jobs;
  workspace.write(
    ANNOUNCEMENT,
    jsonText({ suite: listed(suite), first: listed(first), lanes: listed(lanes) }),
  );
  out.write(describePlan(plan, checkout.policy));
  return 0;
}

/** The part `part` of the first run, for stryker.config.mjs. */
function firstCommand({ job, policy }: Checkout, { plan }: NamedPlan, part: number): number {
  if (part > plan.jobs.first) throw new Error(`premier run : lot ${part} sur ${plan.jobs.first}`);
  job.workspace.write(FIRST_RUN, firstRunText(plan, part, policy));
  job.out.write(`premier run : lot ${part} sur ${plan.jobs.first}\n`);
  return 0;
}

/** The text of the first run, joined from the files of its parts. */
function joined({ job, read }: Checkout, plan: NamedPlan): string {
  const parts = numbered(plan.plan.jobs.first).map((part) => ({
    native: read(firstOf(part) + '/native.json'),
    times: read(firstOf(part) + '/times.json'),
  }));
  return evidenceText(joinFirstRun(job.root, plan, parts));
}

function evidenceCommand(checkout: Checkout, plan: NamedPlan): number {
  const { workspace, out } = checkout.job;
  workspace.write(EVIDENCE, joined(checkout, plan));
  out.write(`premier run : ${plan.plan.jobs.first} lot(s) réunis\n`);
  return 0;
}

/** `lane <n>`: the first look at each mutant of the lane, until the lane has held what the slowest runner makes of its share. */
async function laneCommand(checkout: Checkout, known: Known, lane: number): Promise<number> {
  const { lanes } = known.plan.jobs;
  if (lane > lanes) throw new Error(`premier regard : lot ${lane} sur ${lanes}`);
  const { jobMs, runnerRatio } = checkout.policy;
  const mutants = laneMutants(known, lane);
  const { found } = await judging(checkout, known, laneOf(lane), {}, async (work) => {
    const started = performance.now();
    const within = () => performance.now() - started < jobMs * runnerRatio;
    return [...(await work.looks(mutants, within))];
  });
  checkout.job.out.write(`premier regard, lot ${lane} : ${found.length} mutant(s) sur ${mutants.length}\n`);
  return 0;
}

/** What the lanes found, each from its own file, required to come from this plan and to hold its own mutants only. */
function lookedBy(checkout: Checkout, known: Known): Findings {
  const found = new Map<string, Finding>();
  for (const lane of numbered(known.plan.jobs.lanes)) {
    const receipt = receiptOf(checkout, known, laneOf(lane), undefined);
    const own = new Set(laneMutants(known, lane).map(({ key }) => key));
    for (const [key, finding] of receipt.found) {
      if (!own.delete(key)) throw new Error(`premier regard, lot ${lane} : mutant hors du lot ${key}`);
      found.set(key, finding);
    }
  }
  return found;
}

/** The file a judging job left in `directory`, bound to the plan, the first run and the units, its canary proved again. */
function receiptOf(
  { read, canary }: Checkout,
  known: Known,
  directory: string,
  units: string | undefined,
): Receipt {
  const path = foundIn(directory);
  const receipt = parseReceipt(read(path), path);
  if (receipt.plan !== known.hash || receipt.evidence !== known.evidence || receipt.units !== units)
    throw new Error(path + ' : réponses d’un autre plan');
  requireCanary(known, canary, new Map(receipt.canary), read);
  return receipt;
}

function unitsCommand(checkout: Checkout, known: Known): number {
  const { workspace, out } = checkout.job;
  const units = unitsAfter(known, lookedBy(checkout, known), checkout.policy);
  workspace.write(UNITS, unitsText(known, units).text);
  workspace.write(ANNOUNCEMENT, jsonText({ units: listed(units.length) }));
  const left = new Set(units.flat().map(({ mutant }) => mutant.key)).size;
  out.write(`restes : ${left} mutant(s) en ${units.length} lot(s)\n`);
  return 0;
}

/** `unit <n>`: the pieces of one unit, each judged on its own. */
async function unitCommand(checkout: Checkout, known: Known, number: number): Promise<number> {
  const { units, hash } = parseUnits(known, checkout.read(UNITS));
  const pieces = units[number - 1];
  if (pieces === undefined) throw new Error(`restes : lot ${number} sur ${units.length}`);
  await judging(checkout, known, unitOf(number), { units: hash }, async (work) => {
    const found = await work.unit(pieces);
    return found.map((finding, piece) => [pieces[piece]!.mutant.key, finding] as const);
  });
  checkout.job.out.write(`restes, lot ${number} : ${pieces.length} mutant(s)\n`);
  return 0;
}

/** The judge: what the plan job and the job of the units announced is compared with what it derives, never read. */
function collectCommand(checkout: Checkout, own: NamedPlan, announced: readonly string[]): number {
  const { job, config, read, policy } = checkout;
  job.workspace.remove(config.reports.mutation);
  const known = knownFrom(own, joined(checkout, own));
  const looked = lookedBy(checkout, known);
  const units = unitsAfter(known, looked, policy);
  const { suite, first, lanes } = own.plan.jobs;
  const derived = [suite, first, lanes, units.length].map(listed);
  if (derived.some((jobs, index) => jobs !== announced[index]))
    throw new Error('lots annoncés différents de ceux de ce checkout : ' + derived.join(' '));
  const { hash } = unitsText(known, units);
  const judged = units.map((pieces, index) => {
    const { found } = receiptOf(checkout, known, unitOf(index + 1), hash);
    if (found.length !== pieces.length || found.some(([key], piece) => key !== pieces[piece]!.mutant.key))
      throw new Error(`restes, lot ${index + 1} : réponses d’autres mutants`);
    return found.map(([, finding]) => finding);
  });
  const canary = receiptOf(checkout, known, laneOf(1), undefined).canary;
  const found = new Map([...canary, ...concluded(known, looked, units, judged)]);
  job.workspace.write(config.reports.mutation, mutantReport(known, found, read).text);
  job.out.write(`mutants : ${found.size} jugé(s), ${lanes} lot(s) de regards, ${units.length} de restes\n`);
  return 0;
}
