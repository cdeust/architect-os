// The detection (journal, §406): the runs of the gate become points, the points become readings, and the readings
// open breaches. No model takes part. Every fact is recorded as it is found, before anything acts on it.
import { dayAfter, type Bands, type Metric } from '../domain/bands.js';
import { breachesOf, choose, type Breach, type Choice, type Invocation } from '../domain/breach.js';
import { readChart, type Reading } from '../domain/control-chart.js';
import {
  judgeConclusion,
  judgeJobs,
  madeBy,
  pointsOf,
  rateOf,
  type GateJob,
  type GateRun,
  type Judged,
  type Judgement,
} from '../domain/gate-runs.js';
import type { CiRuns } from '../domain/ports.js';
import { evalOwed, type Triage } from '../domain/triage.js';

/** One line of the log: a kind, and facts the host computed or GitHub typed. */
export type Log = (event: string, facts: Readonly<Record<string, unknown>>) => void;

export interface DetectRun {
  readonly ci: CiRuns;
  readonly bands: Bands;
  readonly metric: Metric;
  /** The current UTC day. It is not complete, so it is never judged. */
  readonly today: string;
  readonly log: Log;
}

/** The first attempt that judged the commit: a rerun that passes later does not undo what the gate first said. */
async function judge(ci: CiRuns, run: GateRun, metric: Metric): Promise<Judgement & { attempt: number }> {
  let jobs: readonly GateJob[] | undefined;
  for (let attempt = 1; ; attempt++) {
    const latest = attempt === run.attempts;
    const conclusion = latest ? run.conclusion : await ci.conclusion(run.id, attempt);
    let judgement = judgeConclusion(conclusion);
    if (judgement === undefined) {
      jobs ??= await ci.jobs(run.id);
      const own = jobs.filter((job) => job.attempt === attempt);
      judgement = judgeJobs(own, metric);
    }
    if (judgement.kind !== 'unjudged' || latest) return { ...judgement, attempt };
  }
}

/** The commits the gate judged from one day to another. A commit is counted once, by the first run that judged it. */
async function judgedCommits({ ci, metric, log }: DetectRun, from: string, to: string): Promise<Judged[]> {
  const runs = (await ci.runs(metric.workflow, from, to)).filter((run) => madeBy(run, metric, metric.events));
  const judged = new Map<string, Judged>();
  const aside: Record<string, number> = {
    pending: 0,
    repeated: 0,
    cancelled: 0,
    'no-runner': 0,
    'other-commit': 0,
  };
  const count = (name: string) => void (aside[name] = aside[name]! + 1);
  for (const run of [...runs].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (run.status !== 'completed') count('pending');
    else if (judged.has(run.sha)) count('repeated');
    else {
      const judgement = await judge(ci, run, metric);
      const commit = { day: run.createdAt.slice(0, 10), run: run.id, sha: run.sha };
      if (judgement.kind === 'unjudged') count(judgement.reason);
      else if (judgement.kind === 'passed') judged.set(run.sha, commit);
      else {
        const { attempt, completedAt } = judgement;
        judged.set(run.sha, { ...commit, failure: { run: run.id, attempt, sha: run.sha, completedAt } });
      }
    }
  }
  log('runs', { workflow: metric.workflow, from, to, read: runs.length, judged: judged.size, ...aside });
  return [...judged.values()];
}

const rounded = (value: number): number => Number(value.toFixed(4));

/** What the log says of a reading: the measure, and what it was measured against. */
export function readingFacts(reading: Reading): Record<string, unknown> {
  const { point, baselinePoints, kind } = reading;
  const facts = {
    day: point.day,
    kind,
    failed: point.failures.length,
    judged: point.commits.length,
    rate: rounded(rateOf(point)),
    baselinePoints,
  };
  switch (kind) {
    case 'insufficient-history':
      return facts;
    case 'flat-baseline':
      return { ...facts, mean: rounded(reading.mean), departed: reading.departed };
    case 'measured': {
      const { mean, deviation, distance, signals, tier } = reading;
      return {
        ...facts,
        mean: rounded(mean),
        deviation: rounded(deviation),
        distance: rounded(distance),
        signals,
        tier: tier ?? 'none',
      };
    }
  }
}

/** When the breach opened: the last failure of its day was known then. */
export const breachedAt = ({ reading }: Breach): string =>
  reading.point.failures
    .map(({ completedAt }) => completedAt)
    .sort()
    .at(-1)!;

export interface Detection {
  readonly breaches: readonly Breach[];
  /** The reading of the last complete day, or undefined when the gate judged nothing that day. */
  readonly latest: Reading | undefined;
}

/** Reads twice the baseline: the oldest days are only the baseline of the later ones. */
export async function detect(run: DetectRun): Promise<Detection> {
  const { bands, metric, today, log } = run;
  const yesterday = dayAfter(today, -1);
  const commits = await judgedCommits(run, dayAfter(today, -2 * bands.baselineDays), yesterday);
  const readings = readChart(pointsOf(commits), bands.baselineDays, metric.minimumPoints);
  for (const reading of readings) log('reading', readingFacts(reading));
  const latest = readings.find(({ point }) => point.day === yesterday);
  if (latest === undefined) log('no-measure', { day: yesterday });
  const breaches = breachesOf(metric.metric, readings, dayAfter(today, -metric.lookBackDays));
  for (const breach of breaches) {
    const { action } = bands.tiers[breach.tier];
    log('breach', { breach: breach.id, tier: breach.tier, action, breachedAt: breachedAt(breach) });
  }
  return { breaches, latest };
}

/** The names of the jobs and of the step of `bands.yml` that the budget is counted from. */
export const DIAGNOSE = 'Diagnose ';
export const HOLD = 'Hold ';
export const MODEL_STEP = 'Ask Claude for a read-only diagnosis';

/** The calls the workflow made since the look-back began. A read that fails throws: no count, no call. */
async function invocationsOf({ ci, metric, today }: DetectRun): Promise<Invocation[]> {
  const { workflow, events } = metric.diagnoses;
  const runs = (await ci.runs(workflow, dayAfter(today, 1 - metric.lookBackDays), today)).filter((run) =>
    madeBy(run, metric, events),
  );
  const calls: Invocation[] = [];
  for (const run of runs) {
    const jobs = await ci.jobs(run.id);
    // "Re-run failed jobs" lists again, under the new attempt, the jobs it did not run: a copy ended when a job of an
    // earlier attempt did, and it called nobody. A job that has not ended is no copy.
    const isCopy = ({ attempt, completedAt }: GateJob) =>
      completedAt !== null && jobs.some((job) => job.attempt < attempt && job.completedAt === completedAt);
    for (const job of jobs) {
      if (isCopy(job)) continue;
      const { name, attempt, steps } = job;
      // A step that never started, or that a failed one before it skipped, called nobody.
      const step = steps.find((candidate) => candidate.name === MODEL_STEP);
      if (!name.startsWith(DIAGNOSE) || step === undefined || step.conclusion === 'skipped') continue;
      const breach = name.slice(DIAGNOSE.length);
      // In any attempt of the run: a rerun of the failed job holds the answer an earlier attempt paid for.
      const held = jobs.some((other) => other.name === HOLD + breach && other.conclusion === 'success');
      calls.push({ breach, run: run.id, attempt, held });
    }
  }
  return calls;
}

/** Which breach the model is asked about, once every call already made and every triage owed is on the log. */
export async function decide(
  run: DetectRun,
  breaches: readonly Breach[],
  ledger: readonly Triage[],
): Promise<Choice> {
  const invocations = await invocationsOf(run);
  for (const invocation of invocations) run.log('invocation', { ...invocation });
  for (const { breach, held } of invocations)
    if (held && !ledger.some((entry) => entry.breach === breach)) run.log('triage-owed', { breach });
  for (const { breach } of ledger.filter(evalOwed)) run.log('eval-owed', { breach });
  const choice = choose(breaches, invocations, run.bands, run.metric.diagnoses);
  run.log('choice', {
    choice: choice.kind,
    ...(choice.kind === 'nothing-due' ? {} : { breach: choice.breach.id }),
    calls: invocations.length,
  });
  return choice;
}
