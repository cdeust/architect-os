import { inPerimeter, type MutantRecord, type Perimeter } from '../domain/mutation.js';
import type { ReplayLimit } from '../domain/replay-limit.js';
import { CONFIG_PATH, jobOf, parseGateConfig, type GateConfig } from './config.js';
import type { Output } from './gate-context.js';
import { changedFiles, mutationScope } from './gate.js';
import { GitRepository } from './git.js';
import type { HostedSlice } from './hosted-lots.js';
import { jsonText } from './json.js';
import { mutationLots } from './mutation-inventory.js';
import { parseReplayLimit, REPLAY_LIMIT } from './replay-limit.js';
import type { Workspace } from './workspace.js';

/** The manifest of a lane, written by `inventory` and uploaded with its native report. */
export const MANIFEST = 'mutation-inventory.json';
/** The plan `lanes` derived, kept for `collect` in the same job: the judge derives its plan once (journal 272). */
export const PLAN = 'reports/mutation-plan.json';
/** The lanes of the plan, as `lanes` leaves them for the job that starts them and for the download of the judge. */
export const ANNOUNCEMENT = 'reports/mutation-lanes.json';
export const NATIVE = 'mutation/native.json';
export const origin = (lane: number) => `reports/mutation-shards/${lane}`;
export const receipt = (lane: number) => `reports/replay-shards/${lane}/replay.json`;
export const timingReceipt = (lane: number) => `reports/replay-shards/${lane}/timings.json`;

/** The inventory of a perimeter by the instrumenter (`mutationLots`), or the one a scenario counts. */
export type Inventory = typeof mutationLots;

/**
 * The job a command of the hosted gate runs in: its checkout, its output and its files, which every caller gives
 * (hosted-gate.ts), and the inventory when a scenario gives it.
 */
export interface HostedJob {
  readonly root: string;
  readonly out: Output;
  readonly workspace: Workspace;
  /** The inventory of a perimeter, given by a scenario that counts what each command inventories. */
  readonly inventory?: Inventory;
}

export type Job = Required<HostedJob>;

/** The job with the inventory of a run when the caller gives none. */
export function settled(job: HostedJob): Job {
  const { inventory = mutationLots } = job;
  return { ...job, inventory };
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

/** The configuration of the gate, read from the checkout. */
export function readConfig(read: (path: string) => string): GateConfig {
  const config = parseGateConfig(read(CONFIG_PATH));
  if ('failure' in config) throw new Error(config.failure);
  return config;
}

/** What every command of a lane or of the judge derives from the checkout, once, before it reads any other job. */
export interface Derivation {
  readonly job: Job;
  readonly read: (path: string) => string;
  readonly config: GateConfig;
  readonly canary: NonNullable<GateConfig['canary']>;
  readonly replay: NonNullable<GateConfig['replay']>;
  readonly perimeter: Perimeter;
  readonly limit: ReplayLimit;
  /** What every manifest and the persisted plan are bound to: the judged commit and its parents. */
  readonly binding: Readonly<Record<string, unknown>>;
  /** Whether a verdict is replayed: the gate of a change replays the canary and its perimeter. */
  readonly replayed: (file: string, mutant: MutantRecord) => boolean;
  readonly readSource: (file: string) => string | null;
  /** The bytes of the manifest of lane `number` for its slice. */
  readonly manifestText: (number: number, slice: HostedSlice) => string;
}

/**
 * The derivation of the checkout, after every removal of the command: a refused derivation leaves no plan, manifest,
 * receipt or verdict of an earlier command.
 */
export function derive(job: Job, read: (path: string) => string, config: GateConfig): Derivation {
  const { canary, replay } = config;
  if (canary === undefined || replay === undefined || jobOf(config, 'linux')?.mutation !== true)
    throw new Error('configuration Linux sans canari, mutation ou rejeu');
  const { binding, perimeter } = scopeOf(job, config);
  const limit = parseReplayLimit(read(REPLAY_LIMIT), replay.limitMs);
  if ('failure' in limit) throw new Error(REPLAY_LIMIT + ' : ' + limit.failure);
  return {
    job,
    read,
    config,
    canary,
    replay,
    perimeter,
    limit,
    binding,
    replayed: (file, mutant) => file === canary.file || inPerimeter(perimeter, file, mutant),
    readSource: (file) => job.workspace.readSource(file),
    manifestText: (number, { lots, patterns }) => jsonText({ ...binding, lane: number, lots, patterns }),
  };
}

/** The judged commit, its first parent and destination, and the perimeter of its change with a readable debt. */
function scopeOf(job: Job, config: GateConfig) {
  const { workspace } = job;
  const repository = new GitRepository(job.root);
  const { head, firstParent, destination } = repository.judged(config.destination);
  const { debt, perimeter } = mutationScope(
    config,
    changedFiles(repository, workspace, firstParent, config),
    workspace,
    repository,
    firstParent,
  );
  if ('failure' in debt.current || (debt.parent !== null && 'failure' in debt.parent))
    throw new Error('registre de dette illisible');
  return { binding: { head, firstParent, destination }, perimeter };
}
