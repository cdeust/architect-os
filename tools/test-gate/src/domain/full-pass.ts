// The wall clock of the full mutation pass, from its measured throughput (docs/design/journal/272.md;
// tools/test-gate/full-pass-throughput.json). A pass is one plan job, then lanes of two jobs each (the native run of
// Stryker, then the independent replay of each of its verdicts on another runner, rule 7), then the judge. Every term
// is the slowest that was measured, never a mean: the estimate decides whether a plan is admitted, and an optimistic
// estimate is how a pass that could not end was admitted before (journal §268, §272).

/** The bound of a full pass, from its dispatch to the verdict of its judge (the founder, 17 December 2026). */
export const HOUR_MS = 3_600_000;

/** The numbers of tools/test-gate/full-pass-throughput.json the planner reads; in milliseconds but the counts. */
export interface Throughput {
  /** The simultaneous jobs of the account, and how many of them are left to the gates of pull requests. */
  readonly concurrentJobs: number;
  readonly reservedForGates: number;
  /** Stryker's workers on one runner (`concurrency` of stryker.config.mjs): they share the mutants, not the dry run. */
  readonly workersPerRunner: number;
  /** The wait of each job for a runner: the plan, a lane's mutation, its replay, the judge. */
  readonly planPickupMs: number;
  readonly lanePickupMs: number;
  readonly replayPickupMs: number;
  readonly judgePickupMs: number;
  readonly planMs: number;
  /** A lane's job from its start to the first test of its dry run. */
  readonly laneSetupMs: number;
  /** The run of the whole suite before the first mutant: what a static mutant costs too, natively and in replay. */
  readonly dryRunMs: number;
  /** A mutant that a test covers, on one worker. */
  readonly mutantMs: number;
  /** A replay job from its start to its first verdict, then a verdict of a covered mutant. */
  readonly replaySetupMs: number;
  readonly replayMutantMs: number;
  /** A replay of the whole suite, for a static or an Ignored verdict: one cucumber-js, outside Stryker. */
  readonly replaySuiteMs: number;
  readonly judgeMs: number;
  /** The terms whose value is only a lower bound: a plan they estimate under the hour is not admitted. */
  readonly lowerBounds: readonly string[];
}

/**
 * What one lane holds. A covered mutant runs the tests that cover it; a static one (it runs when its module loads)
 * runs the whole suite natively and in replay; an Ignored one is not run natively, and its replay runs the whole suite
 * against its claim of equivalence (tools/test-gate/src/domain/replay.ts, `coveringIds`).
 */
export interface ShardLoad {
  readonly covered: number;
  readonly statics: number;
  readonly ignored: number;
}

/** The jobs a full pass may hold at once: the account's, less what the gates of pull requests keep. */
export function freeJobs(throughput: Throughput): number {
  return throughput.concurrentJobs - throughput.reservedForGates;
}

/**
 * The two jobs of a lane. The workers share the native mutants; a mutant is never split, so the slowest one bounds
 * the native run from below. The dry run is one run of the suite, whatever the workers. The replay runs one verdict at
 * a time, in its own cucumber-js.
 */
export function laneJobs(throughput: Throughput, { covered, statics, ignored }: ShardLoad) {
  const { dryRunMs, mutantMs, workersPerRunner } = throughput;
  const work = covered * mutantMs + statics * dryRunMs;
  const slowest = statics > 0 ? dryRunMs : covered > 0 ? mutantMs : 0;
  return {
    mutation: throughput.laneSetupMs + dryRunMs + Math.max(Math.ceil(work / workersPerRunner), slowest),
    replay:
      throughput.replaySetupMs +
      covered * throughput.replayMutantMs +
      (statics + ignored) * throughput.replaySuiteMs,
  };
}

/** A lane from the wait of its first job to the end of its replay. */
function laneMs(throughput: Throughput, load: ShardLoad): number {
  const { mutation, replay } = laneJobs(throughput, load);
  return throughput.lanePickupMs + mutation + throughput.replayPickupMs + replay;
}

/**
 * The wall clock of a pass whose lanes hold `loads`: the plan, the lanes, then the judge, each job after its wait. As
 * many lanes as free jobs run at once, so the slowest is the bound. Beyond, GitHub starts a lane whenever one ends: list
 * scheduling, whose end is at most the work shared by the free jobs plus the slowest lane (Graham, 1966).
 */
export function wallClockMs(throughput: Throughput, loads: readonly ShardLoad[]): number {
  const lanes = loads.map((load) => laneMs(throughput, load));
  const slowest = Math.max(...lanes);
  const free = freeJobs(throughput);
  const span =
    lanes.length <= free ? slowest : Math.ceil(lanes.reduce((sum, lane) => sum + lane, 0) / free) + slowest;
  return throughput.planPickupMs + throughput.planMs + span + throughput.judgePickupMs + throughput.judgeMs;
}

const minutes = (ms: number) => Math.ceil(ms / 60_000);

/**
 * The plan of a pass is admitted only when its estimate is under the hour and none of its terms is a lower bound.
 * An estimate that reaches the hour on lower bounds already proves that the pass cannot end in time.
 */
export function admitFullPass(
  throughput: Throughput,
  loads: readonly ShardLoad[],
): { readonly estimateMs: number } | { readonly failure: string } {
  const estimateMs = wallClockMs(throughput, loads);
  const said = `passage complet refusé : ${loads.length} lot(s), ${minutes(estimateMs)} min estimées`;
  if (estimateMs >= HOUR_MS) return { failure: `${said}, au moins ${minutes(HOUR_MS)}` };
  if (throughput.lowerBounds.length > 0)
    return { failure: `${said} sur des bornes basses : ${throughput.lowerBounds.join(', ')}` };
  return { estimateMs };
}

/**
 * How many lanes a pass opens, at most as many as the free jobs and as the indivisible groups of mutants: the fewest
 * whose plan is admitted, so that a pass takes no more runners than its hour needs; when none is, the most, whose plan
 * is the fastest the free jobs allow, and which the caller refuses. `plan(n)` fills `n` lanes, a cost: it is not asked
 * of a count whose lanes, even perfectly balanced, are refused, nor of the most. The caller admits the plan of the
 * count returned again, on its filled lanes: this choice decides the count, never the admission.
 */
export function laneCount(
  throughput: Throughput,
  total: ShardLoad,
  groups: number,
  plan: (count: number) => readonly ShardLoad[],
): number {
  const most = Math.max(1, Math.min(freeJobs(throughput), groups));
  for (let count = 1; count < most; count++) {
    const share = {
      covered: total.covered / count,
      statics: total.statics / count,
      ignored: total.ignored / count,
    };
    if (
      'failure' in
      admitFullPass(
        throughput,
        Array.from({ length: count }, () => share),
      )
    )
      continue;
    if (!('failure' in admitFullPass(throughput, plan(count)))) return count;
  }
  return most;
}
