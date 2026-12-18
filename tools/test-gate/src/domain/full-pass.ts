// The wall clock of the full mutation pass, from its measured throughput (docs/design/journal/272.md;
// tools/test-gate/full-pass-throughput.json). A pass is one plan job, then lanes of two jobs each (the native run of
// Stryker, then the independent replay of each of its verdicts on another runner, rule 7), then the judge. The pass
// ends with its slowest lane, so a lane is not estimated at what it takes on average: its estimate is its mean plus
// `DISPERSION` standard deviations of what the plan cannot know. Three things spread a lane: the wait for its runners;
// the speed of each runner, which scales the whole of a job; and the few mutants that cost a run of the whole suite or
// a replay stopped at its limit, which a lane holds in a number the plan only knows the share of. A run of the whole
// suite is one piece of work: the workers of a runner and the processes of a replay share the mutants, never one run.
// The estimate was backtested on forty measured jobs (tools/test-gate/features/full-pass.feature): none took longer.

/** The bound of a full pass, from its dispatch to the verdict of its judge (the founder, 17 December 2026). */
export const HOUR_MS = 3_600_000;

/**
 * The standard deviations a lane is estimated above its mean. A pass waits for the slowest of its lanes; the slowest
 * of `n` independent lanes is expected about √(2 ln n) deviations above their mean, under three up to ninety lanes.
 * That is an expectation, not a bound: under the model's own law, independent Gaussian lanes with exact parameters,
 * each lane passes its estimate with probability 0.135 %, so at least one of 43 lanes does in about 5.6 % of passes.
 * This is neither an observed frequency nor the chance of passing the hour, and nothing stops a lane at the hour while
 * it runs (docs/design/journal/272.md, « Ce qui n'est pas prouvé »).
 */
export const DISPERSION = 3;

/** A share measured as `count` of `observed`: the planner cannot know which of its mutants it holds. */
export interface Share {
  readonly count: number;
  readonly observed: number;
}

/** A duration measured by its mean and its standard deviation. */
export interface Spread {
  readonly meanMs: number;
  readonly sdMs: number;
}

/** The numbers of tools/test-gate/full-pass-throughput.json the planner reads; in milliseconds but the counts. */
export interface Throughput {
  /** The simultaneous jobs of the account, and how many of them are left to the gates of pull requests. */
  readonly concurrentJobs: number;
  readonly reservedForGates: number;
  /** Stryker's workers on one runner (`concurrency` of stryker.config.mjs): they share the mutants, not a run. */
  readonly workersPerRunner: number;
  /** The processes that replay the verdicts of one lane at once: one today (infrastructure/replay.ts, `replayAll`). */
  readonly replayProcesses: number;
  /** The wait of each job for a runner: the plan, a lane's mutation, its replay, the judge. */
  readonly planPickupMs: number;
  readonly lanePickup: Spread;
  readonly replayPickup: Spread;
  readonly judgePickupMs: number;
  readonly planMs: number;
  /** A lane's job less its dry run and its mutants: before the first test, and after the last. */
  readonly laneSetupMs: number;
  /**
   * One run of the whole suite on the original code, on `suiteScenarios` scenarios: Stryker's dry run, and the
   * control and the recheck of a replay. Its deviation over its mean is the spread of the speed of a hosted runner.
   */
  readonly suiteRun: Spread;
  readonly suiteScenarios: number;
  /** A covered mutant, natively, on one worker. */
  readonly coveredMs: number;
  /** A static mutant natively when a scenario detects it; one that survives runs the whole suite. */
  readonly staticMs: number;
  readonly staticWholeSuite: Share;
  /** The static mutants among all those of a lane, as Stryker marks them: the planner reads fewer. */
  readonly staticShare: Share;
  /** A replay job before its first verdict and after its last. */
  readonly replaySetupMs: number;
  /** The replay of the verdict of a covered mutant that is not stopped at its limit, and of one that is. */
  readonly replayVerdictMs: number;
  readonly replayTimeoutMs: number;
  readonly replayTimeout: Share;
  /** The replay of a static mutant on the scenarios that detect it; the others replay the whole suite. */
  readonly replayStaticMs: number;
  readonly replayStaticWholeSuite: Share;
  readonly judgeMs: number;
  /** The terms whose value is only a lower bound: a plan they estimate under the hour is not admitted. */
  readonly lowerBounds: readonly string[];
}

/**
 * What one lane holds, as the planner reads it. A covered mutant runs the tests that cover it; a static one (it runs
 * when its module loads) runs the suite until a scenario fails, the whole of it when it survives; an Ignored one is
 * not run natively, and its replay runs the whole suite against its claim of equivalence (domain/replay.ts,
 * `coveringIds`).
 */
export interface ShardLoad {
  readonly covered: number;
  readonly statics: number;
  readonly ignored: number;
}

/** A duration the plan does not know exactly: its mean, and its variance in squared milliseconds. */
export interface Estimate {
  readonly meanMs: number;
  readonly varianceMs2: number;
}

/** The jobs a full pass may hold at once: the account's, less what the gates of pull requests keep. */
export function freeJobs(throughput: Throughput): number {
  return throughput.concurrentJobs - throughput.reservedForGates;
}

const part = ({ count, observed }: Share) => count / observed;

/** A run of the whole suite of `scenarios` scenarios on a runner of mean speed: it grows with their number. */
function suiteRunMs(throughput: Throughput, scenarios: number): number {
  return (throughput.suiteRun.meanMs * scenarios) / throughput.suiteScenarios;
}

/** What one mutant of each class costs on average, natively on one worker and in replay on one process. */
function classCosts(throughput: Throughput, scenarios: number) {
  const suiteMs = suiteRunMs(throughput, scenarios);
  const survives = part(throughput.staticWholeSuite);
  const stopped = part(throughput.replayTimeout);
  const whole = part(throughput.replayStaticWholeSuite);
  return {
    native: {
      covered: throughput.coveredMs,
      statics: (1 - survives) * throughput.staticMs + survives * suiteMs,
    },
    replay: {
      covered: (1 - stopped) * throughput.replayVerdictMs + stopped * throughput.replayTimeoutMs,
      statics: (1 - whole) * throughput.replayStaticMs + whole * suiteMs,
      ignored: suiteMs,
    },
  };
}

/**
 * What one mutant of each class adds to the mean of a lane, on the workers of a runner and the processes of a replay:
 * the weight by which the lanes are balanced (infrastructure/hosted-lots.ts, `planFullSlices`).
 */
export function mutantWeights(throughput: Throughput, scenarios: number): ShardLoad {
  const { native, replay } = classCosts(throughput, scenarios);
  return {
    covered: native.covered / throughput.workersPerRunner + replay.covered / throughput.replayProcesses,
    statics: native.statics / throughput.workersPerRunner + replay.statics / throughput.replayProcesses,
    ignored: replay.ignored / throughput.replayProcesses,
  };
}

/**
 * The two jobs of a lane, each by its mean and its variance.
 *
 * The planner reads a static mutant from the text (no function body encloses it); Stryker marks more of them, those
 * a function called when the module loads holds. A lane is charged the larger of what the planner read and the share
 * Stryker marked in the lanes of a full pass.
 *
 * Natively: the set-up, the dry run, then the mutants shared by the workers; a static mutant costs what a detected one
 * was measured to cost, or a run of the whole suite in the share of those that survive. In replay: the set-up, then the
 * verdicts shared by the processes; a covered verdict costs its mean, or that of a replay stopped at its limit in their
 * share; a static one the scenarios that detect it, or the whole suite in the share of those no scenario detects, with
 * the one run of the whole suite on the original code that comes before the first of them (its control, kept for every
 * later verdict of the same selection: infrastructure/replay.ts, `replayAll`); an Ignored one the whole suite.
 *
 * A run of the whole suite is not shared: on `p` workers a job ends within its work over `p` plus (1 − 1/p) times its
 * longest piece (Graham's bound of list scheduling), natively the run of a static mutant that survives, in replay the
 * control then the run that follows it.
 *
 * The variance of a job: the speed of its runner scales all of it but the set-up; and the mutants that cost a whole
 * run, or a replay stopped at its limit, come in a number whose mean is their share and whose variance is binomial.
 */
export function laneJobs(
  throughput: Throughput,
  scenarios: number,
  { covered, statics, ignored }: ShardLoad,
): { readonly mutation: Estimate; readonly replay: Estimate } {
  const suiteMs = suiteRunMs(throughput, scenarios);
  const speed = throughput.suiteRun.sdMs / throughput.suiteRun.meanMs;
  const { native, replay } = classCosts(throughput, scenarios);
  const loaded = Math.max(statics, (covered + statics) * part(throughput.staticShare));
  const plain = covered + statics - loaded;
  const workers = throughput.workersPerRunner;
  const processes = throughput.replayProcesses;

  const survives = part(throughput.staticWholeSuite);
  const longestNative = loaded > 0 ? suiteMs : 0;
  const nativeMs =
    suiteMs +
    (plain * native.covered + loaded * native.statics) / workers +
    (1 - 1 / workers) * longestNative;
  const survivors = loaded * survives * (1 - survives);

  const stopped = part(throughput.replayTimeout);
  const whole = part(throughput.replayStaticWholeSuite);
  const wholeRuns = loaded * whole;
  const control = Math.min(1, wholeRuns);
  const longestReplay = loaded > 0 ? 2 * suiteMs : ignored > 0 ? suiteMs : 0;
  const replayMs =
    (plain * replay.covered + loaded * replay.statics + control * suiteMs + ignored * replay.ignored) /
      processes +
    (1 - 1 / processes) * longestReplay;
  // The runs of the whole suite, in deviations of one run: their number, and whether the control runs at all.
  const wholeSd = Math.sqrt(wholeRuns * (1 - whole)) + Math.sqrt(control * (1 - control));
  const stops = plain * stopped * (1 - stopped);

  return {
    mutation: {
      meanMs: throughput.laneSetupMs + nativeMs,
      varianceMs2: (speed * nativeMs) ** 2 + survivors * (suiteMs / workers) ** 2,
    },
    replay: {
      meanMs: throughput.replaySetupMs + replayMs,
      varianceMs2:
        (speed * replayMs) ** 2 +
        (stops * throughput.replayTimeoutMs ** 2 + (wholeSd * suiteMs) ** 2) / processes ** 2,
    },
  };
}

/** What a duration is estimated at: its mean plus `DISPERSION` standard deviations, in whole milliseconds. */
export function upperMs({ meanMs, varianceMs2 }: Estimate): number {
  return Math.ceil(meanMs + DISPERSION * Math.sqrt(varianceMs2));
}

/**
 * A lane from the wait of its first job to the end of its replay: two waits and two jobs, on two runners, independent
 * of one another, so their means add and their variances add.
 */
export function laneEstimate(throughput: Throughput, scenarios: number, load: ShardLoad): Estimate {
  const { mutation, replay } = laneJobs(throughput, scenarios, load);
  return {
    meanMs: throughput.lanePickup.meanMs + mutation.meanMs + throughput.replayPickup.meanMs + replay.meanMs,
    varianceMs2:
      throughput.lanePickup.sdMs ** 2 +
      mutation.varianceMs2 +
      throughput.replayPickup.sdMs ** 2 +
      replay.varianceMs2,
  };
}

/**
 * The wall clock of a pass whose lanes hold `loads`: the plan, the lanes, then the judge, each job after its wait. A
 * pass opens at most as many lanes as it has free jobs (`laneCount`), so they all run at once and the slowest bounds it.
 */
export function wallClockMs(throughput: Throughput, scenarios: number, loads: readonly ShardLoad[]): number {
  const slowest = Math.max(...loads.map((load) => upperMs(laneEstimate(throughput, scenarios, load))));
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
  scenarios: number,
  loads: readonly ShardLoad[],
): { readonly estimateMs: number } | Refusal {
  const estimateMs = wallClockMs(throughput, scenarios, loads);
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
export function laneCount({
  throughput,
  scenarios,
  total,
  groups,
  plan,
}: {
  readonly throughput: Throughput;
  readonly scenarios: number;
  readonly total: ShardLoad;
  readonly groups: number;
  readonly plan: (count: number) => readonly ShardLoad[];
}): number {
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
        scenarios,
        Array.from({ length: count }, () => share),
      )
    )
      continue;
    if (!('failure' in admitFullPass(throughput, scenarios, plan(count)))) return count;
  }
  return most;
}
