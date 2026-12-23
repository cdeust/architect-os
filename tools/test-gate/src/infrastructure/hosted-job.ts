import type { Perimeter } from '../domain/mutation.js';
import { divisionText, type WorkPolicy } from '../domain/work.js';
import { CONFIG_PATH, jobOf, parseGateConfig, type GateConfig } from './config.js';
import type { Judged, Output } from './gate-context.js';
import { activeOf, named, planOf, type GatePlan, type NamedPlan } from './gate-plan.js';
import { GitRepository } from './git.js';
import { catalog } from './mutation-catalog.js';
import { mutationLots } from './mutation-inventory.js';
import { changedFiles, mutationScope } from './mutation-scope.js';
import { CucumberRunner, sha256, type Runner } from './replay.js';
import { HOSTED_WORK, parseWorkPolicy } from './work-policy.js';
import type { Workspace } from './workspace.js';

/** The plan, as the plan job hands it to the others, and as the judge derives it for itself. */
export const PLAN = 'reports/mutation-plan.json';

/**
 * The job a command of the gate runs in: its checkout, its output and its files, which every caller gives, and what it
 * reads of the tree when a scenario gives it.
 */
export interface HostedJob {
  readonly root: string;
  readonly out: Output;
  readonly workspace: Workspace;
  /** The inventory of a perimeter by the instrumenter. */
  readonly inventory?: typeof mutationLots;
  /** The scenarios of a profile. */
  readonly scenarios?: typeof catalog;
  /** What runs scenarios in `root` under `profile`, its files under `work`. */
  readonly runner?: (root: string, profile: string, work: string) => Runner;
}

export type Job = Required<HostedJob>;

/** The job with what a run reads when the caller gives none. */
export function settled(job: HostedJob): Job {
  const {
    inventory = mutationLots,
    scenarios = catalog,
    runner = (root, profile, work) => new CucumberRunner(root, profile, work),
  } = job;
  return { ...job, inventory, scenarios, runner };
}

/** A reader of the checkout that refuses a file absent or not UTF-8. */
export function readerOf(workspace: Workspace): (path: string) => string {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  return (path) => {
    const bytes = workspace.readBytes(path);
    if (bytes === null) throw new Error(path + ' absent');
    return decoder.decode(bytes);
  };
}

/** What every command reads of the checkout before the files of any other job. */
export interface Checkout {
  readonly job: Job;
  readonly read: (path: string) => string;
  readonly config: GateConfig;
  readonly canary: NonNullable<GateConfig['canary']>;
  readonly mutants: NonNullable<GateConfig['mutants']>;
  readonly policy: WorkPolicy;
  readonly repository: GitRepository;
  readonly judged: Judged;
}

export function checkoutOf(job: Job): Checkout {
  const read = readerOf(job.workspace);
  const config = parseGateConfig(read(CONFIG_PATH));
  if ('failure' in config) throw new Error(config.failure);
  const { canary, mutants } = config;
  if (canary === undefined || mutants === undefined || jobOf(config, 'linux')?.mutation !== true)
    throw new Error('configuration Linux sans canari ou sans mutation');
  const policy = parseWorkPolicy(read(HOSTED_WORK));
  if ('failure' in policy) throw new Error(HOSTED_WORK + ' : ' + policy.failure);
  const repository = new GitRepository(job.root);
  const { head, firstParent, destination } = repository.judged(config.destination);
  const judged = { head, firstParent, destination };
  return { job, read, config, canary, mutants, policy, repository, judged };
}

/** The perimeter of the change of the checkout, with a readable debt registry here and at the first parent. */
export function perimeterIn({
  job,
  config,
  repository,
  judged: { firstParent },
}: Pick<Checkout, 'job' | 'config' | 'repository' | 'judged'>): Perimeter {
  const { workspace } = job;
  const changes = changedFiles(repository, workspace, firstParent, config);
  const { debt, perimeter } = mutationScope(config, changes, workspace, repository, firstParent);
  if ('failure' in debt.current) throw new Error('registre de dette illisible : ' + debt.current.failure);
  if (debt.parent !== null && 'failure' in debt.parent)
    throw new Error('registre de dette illisible au premier parent : ' + debt.parent.failure);
  return perimeter;
}

/** The plan of the checkout, derived from it alone. */
export async function derivePlan(checkout: Checkout): Promise<GatePlan> {
  const { job, canary, policy, judged } = checkout;
  const lots = await job.inventory(job.root, perimeterIn(checkout), canary.file, (file) =>
    job.workspace.readSource(file),
  );
  const suite = await job.scenarios(job.root, 'default');
  const scenarios = await job.scenarios(job.root, 'mutation');
  return planOf(judged, { canary: canary.file, lots }, suite.length, scenarios, policy);
}

/** What a plan says of itself: the work of each division, and how many jobs it asked for when a matrix has too few. */
export function describePlan({ suite, scenarios, ...inventory }: GatePlan, policy: WorkPolicy): string {
  const looked = activeOf(inventory).length;
  return [
    divisionText(`suite fonctionnelle, ${suite} scénario(s)`, suite * policy.scenarioMs, policy),
    divisionText(
      `premier run, ${scenarios.length} scénario(s)`,
      scenarios.length * policy.scenarioMs,
      policy,
    ),
    divisionText(`premier regard, ${looked} mutant(s)`, looked * policy.mutantMs, policy),
    '',
  ].join('\n');
}

/**
 * A plan another job of the run derived, for this checkout: the same commit and parents, and the same source for every
 * file of the inventory. The judge derives its own and requires that the files of every job name that one.
 */
export function planGiven({ judged, read }: Checkout, text: string): NamedPlan {
  const given = named(text);
  const { head, firstParent, lots } = given.plan;
  if (head !== judged.head || firstParent !== judged.firstParent)
    throw new Error('plan de la porte d’un autre commit');
  const other = lots.find(({ file, sourceSha256 }) => sha256(read(file)) !== sourceSha256);
  if (other !== undefined) throw new Error('plan de la porte d’une autre source : ' + other.file);
  return given;
}
