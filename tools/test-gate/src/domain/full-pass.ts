// The wall clock of the full mutation pass, from its measured throughput (docs/design/journal/272.md;
// tools/test-gate/full-pass-throughput.json). A pass is one plan job, then lanes of two jobs each (the native run of
// Stryker, then the independent replay of each of its verdicts on another runner, rule 7), then the judge. A lane is
// priced by the class of each of its mutants, natively and in replay, at the mean each class was measured to cost;
// the waits, the set-up of a job and the dry run, which every lane pays once and whose slowest lane bounds the pass,
// at their ninetieth percentile. The estimate was backtested on forty measured jobs (tools/test-gate/features/
// full-pass.feature): on each run it never falls under what was measured, and stays within a stated band above it.

/** The bound of a full pass, from its dispatch to the verdict of its judge (the founder, 17 December 2026). */
export const HOUR_MS = 3_600_000;

/** A share measured as `count` of `observed`: the planner cannot know which of its static mutants it holds. */
export interface Share {
  readonly count: number;
  readonly observed: number;
}

/** The numbers of tools/test-gate/full-pass-throughput.json the planner reads; in milliseconds but the counts. */
export interface Throughput {
  /** The simultaneous jobs of the account, and how many of them are left to the gates of pull requests. */
  readonly concurrentJobs: number;
  readonly reservedForGates: number;
  /** Stryker's workers on one runner (`concurrency` of stryker.config.mjs): they share the mutants, not the dry run. */
  readonly workersPerRunner: number;
  /** The processes that replay the verdicts of one lane at once: one today (infrastructure/replay.ts, `replayAll`). */
  readonly replayProcesses: number;
  /** The wait of each job for a runner: the plan, a lane's mutation, its replay, the judge. */
  readonly planPickupMs: number;
  readonly lanePickupMs: number;
  readonly replayPickupMs: number;
  readonly judgePickupMs: number;
  readonly planMs: number;
  /** A lane's job less its dry run and its mutants: before the first test, and after the last. */
  readonly laneSetupMs: number;
  /** Stryker's dry run, the whole suite once, measured on `dryRunScenarios` scenarios and grown with their number. */
  readonly dryRunMs: number;
  readonly dryRunScenarios: number;
  /** A covered mutant, natively, on one worker. */
  readonly coveredMs: number;
  /** A static mutant natively when a scenario detects it; one that survives runs the whole suite. */
  readonly staticMs: number;
  readonly staticWholeSuite: Share;
  /** A replay job before its first verdict and after its last. */
  readonly replaySetupMs: number;
  /** The replay of the verdict of a covered mutant, every status together. */
  readonly replayVerdictMs: number;
  /** The replay of a static mutant a scenario killed: its killers only; the others replay the whole suite. */
  readonly replayStaticKilledMs: number;
  readonly replayStaticWholeSuite: Share;
  readonly judgeMs: number;
  /** The terms whose value is only a lower bound: a plan they estimate under the hour is not admitted. */
  readonly lowerBounds: readonly string[];
}

/**
 * The suite a pass runs: its scenarios, and the replay of all of them on the original code, projected from the run
 * tools/test-gate/replay-limit.json measured (domain/replay-limit.ts, `projectedRunMs`).
 */
export interface Suite {
  readonly scenarios: number;
  readonly replaySuiteMs: number;
}

/**
 * What one lane holds. A covered mutant runs the tests that cover it; a static one (it runs when its module loads)
 * runs the suite until a scenario fails, the whole of it when it survives; an Ignored one is not run natively, and its
 * replay runs the whole suite against its claim of equivalence (domain/replay.ts, `coveringIds`).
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
 * The two jobs of a lane. The workers share the native mutants, never the dry run. A static mutant costs natively
 * what a detected one was measured to cost, or the whole suite in the measured share of those that survive; in replay
 * the killers of a killed one, or the whole suite for the others (Survived, RuntimeError) and every Ignored one, with
 * the one run of the whole suite on the original code that the lane makes before them (its control, kept for every
 * later verdict of the same selection: infrastructure/replay.ts, `replayAll`).
 */
export function laneJobs(throughput: Throughput, suite: Suite, { covered, statics, ignored }: ShardLoad) {
  const dryRunMs = Math.ceil((throughput.dryRunMs * suite.scenarios) / throughput.dryRunScenarios);
  const native = throughput.staticWholeSuite;
  const nativeStatic = (native.observed - native.count) * throughput.staticMs + native.count * dryRunMs;
  const replayed = throughput.replayStaticWholeSuite;
  // Every share is a count of its observed: the sums below are scaled by `observed` to stay in integers.
  const wholeSuite = ignored * replayed.observed + statics * replayed.count;
  const replayWork =
    covered * throughput.replayVerdictMs * replayed.observed +
    statics * (replayed.observed - replayed.count) * throughput.replayStaticKilledMs +
    (wholeSuite + Math.min(replayed.observed, wholeSuite)) * suite.replaySuiteMs;
  return {
    mutation:
      throughput.laneSetupMs +
      dryRunMs +
      Math.ceil(
        (covered * throughput.coveredMs * native.observed + statics * nativeStatic) /
          (native.observed * throughput.workersPerRunner),
      ),
    replay:
      throughput.replaySetupMs + Math.ceil(replayWork / (replayed.observed * throughput.replayProcesses)),
  };
}

/** A lane from the wait of its first job to the end of its replay. */
function laneMs(throughput: Throughput, suite: Suite, load: ShardLoad): number {
  const { mutation, replay } = laneJobs(throughput, suite, load);
  return throughput.lanePickupMs + mutation + throughput.replayPickupMs + replay;
}

/**
 * The wall clock of a pass whose lanes hold `loads`: the plan, the lanes, then the judge, each job after its wait. A
 * pass opens at most as many lanes as it has free jobs (`laneCount`), so they all run at once and the slowest bounds it.
 */
export function wallClockMs(throughput: Throughput, suite: Suite, loads: readonly ShardLoad[]): number {
  const slowest = Math.max(...loads.map((load) => laneMs(throughput, suite, load)));
  return (
    throughput.planPickupMs + throughput.planMs + slowest + throughput.judgePickupMs + throughput.judgeMs
  );
}

const minutes = (ms: number) => Math.ceil(ms / 60_000);

/** A refusal of the plan by its estimate: the named outcome of a pass that cannot end within the hour. */
export interface Refusal {
  readonly failure: string;
  readonly lanes: number;
  readonly estimateMs: number;
  /** The lower bounds that refused an estimate under the hour; none when the estimate reached the hour. */
  readonly lowerBounds: readonly string[];
}

/**
 * The plan of a pass is admitted only when its estimate is under the hour and none of its terms is a lower bound.
 * An estimate that reaches the hour on lower bounds already proves that the pass cannot end in time.
 */
export function admitFullPass(
  throughput: Throughput,
  suite: Suite,
  loads: readonly ShardLoad[],
): { readonly estimateMs: number } | Refusal {
  const estimateMs = wallClockMs(throughput, suite, loads);
  const said = `passage complet refusé : ${loads.length} lot(s), ${minutes(estimateMs)} min estimées`;
  const refusal = (failure: string, lowerBounds: readonly string[]) => ({
    failure,
    lanes: loads.length,
    estimateMs,
    lowerBounds,
  });
  if (estimateMs >= HOUR_MS) return refusal(`${said}, au moins ${minutes(HOUR_MS)}`, []);
  if (throughput.lowerBounds.length > 0)
    return refusal(
      `${said} sur des bornes basses : ${throughput.lowerBounds.join(', ')}`,
      throughput.lowerBounds,
    );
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
  suite: Suite,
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
        suite,
        Array.from({ length: count }, () => share),
      )
    )
      continue;
    if (!('failure' in admitFullPass(throughput, suite, plan(count)))) return count;
  }
  return most;
}
