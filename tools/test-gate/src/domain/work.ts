// How the hosted gate divides its work (docs/design/platform-v3-srt.md §7, « Lots hébergés »): the work of a change is
// cut by its measured size into jobs that each hold about the same duration, so the wall time of a run does not follow
// the size of the suite or of the change. A division decides where a scenario or a mutant runs, never whether it is
// judged.

/** The numbers of tools/test-gate/hosted-work.json, in milliseconds but the ratio and the count. */
export interface WorkPolicy {
  /** What a job is given to do. */
  readonly jobMs: number;
  /** What a job costs before it does anything: its checkout, its packages, its installation. */
  readonly jobStartMs: number;
  /** What a scenario of the whole suite was measured to cost on the slowest runner. */
  readonly scenarioMs: number;
  /** What the first look at a mutant is estimated to cost. */
  readonly mutantMs: number;
  /** What one run of cucumber-js costs before its first scenario. */
  readonly runStartMs: number;
  /** The slowest runner over the fastest, on the same commit. */
  readonly runnerRatio: number;
  /** The jobs GitHub runs at once for the account. */
  readonly runners: number;
  /** The jobs a matrix can hold. */
  readonly maxJobs: number;
}

/**
 * How many jobs hold `workMs`: as many as it fills, one at least, and never more than a matrix holds. Past the jobs
 * that run at once, the count goes up to a whole number of rounds of them: a last round of two jobs would last as long
 * as a full one, while the same work shared by all of them ends every round sooner.
 */
export function jobsFor(workMs: number, { jobMs, runners, maxJobs }: WorkPolicy): number {
  const filled = Math.ceil(workMs / jobMs);
  const rounds = Math.ceil(filled / runners);
  const asked = rounds > 1 ? rounds * runners : filled;
  return Math.max(1, Math.min(maxJobs, asked));
}

/**
 * What the plan says of a division, with the work each job holds: past the jobs of a matrix each one holds more than
 * it was meant to, and the sentence says how many the work asked for.
 */
export function divisionText(name: string, workMs: number, policy: WorkPolicy): string {
  const jobs = jobsFor(workMs, policy);
  const each = `${Math.ceil(workMs / jobs / 1000)} s chacun`;
  const asked = Math.ceil(workMs / policy.jobMs);
  return asked > policy.maxJobs
    ? `${name} : ${jobs} job(s), ${each} ; le travail en demandait ${asked}, une matrice en tient ${policy.maxJobs}`
    : `${name} : ${jobs} job(s), ${each}`;
}

/** The numbers of `count` jobs, from one, as a matrix names them. */
export function numbered(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index + 1);
}

/** A matrix of GitHub Actions holds at most 256 jobs. */
const MATRIX_JOBS = 256;

/**
 * The jobs of one division as every job of a run gives them to another: the numbers of its matrix, `[1,2,3]`. Nothing
 * else crosses, a count neither.
 */
export function listed(jobs: number): string {
  return JSON.stringify(numbered(jobs));
}

/** How many jobs `text` lists; undefined when it is not what `listed` writes for the jobs of a matrix. */
export function countedIn(text: string): number | undefined {
  const jobs = text.split(',').length;
  return jobs <= MATRIX_JOBS && text === listed(jobs) ? jobs : undefined;
}

/** Part `part` of `items` among `parts`: every item is in one part and one only, and neighbours are in different ones. */
export function partOf<T>(items: readonly T[], part: number, parts: number): T[] {
  return items.filter((_, index) => index % parts === part - 1);
}

/** What the first run of the suite, on the original code, said of one mutant. */
export interface Coverage {
  /** Whether the code of the mutant ran while a module loaded: any scenario may then see it. */
  readonly atLoad: boolean;
  /** The scenarios that ran it, `<feature>:<line>`. */
  readonly scenarios: ReadonlySet<string>;
}

/** The first run of the whole suite: what each scenario cost there, in the order of the suite. */
export type Durations = ReadonlyMap<string, number>;

/** What `scenarios` cost together in the first run. */
export function recorded(scenarios: readonly string[], durations: Durations): number {
  return scenarios.reduce((sum, scenario) => sum + (durations.get(scenario) as number), 0);
}

/** The scenarios of a mutant: those the first look runs, and those that are left. */
export interface Look {
  readonly first: readonly string[];
  readonly rest: readonly string[];
}

/** The scenarios that can see a mutant: all of them when it runs at load, the ones that ran it otherwise. */
export function candidates(coverage: Coverage, durations: Durations): string[] {
  const all = [...durations.keys()];
  return coverage.atLoad ? all : all.filter((scenario) => coverage.scenarios.has(scenario));
}

/** The directory of the component `file` belongs to, its last slash included, or null outside every component. */
export function componentOf(file: string): string | null {
  const directory = /^((?:packages|services|modules|tools)\/[^/]+|data|gateway)\//.exec(file);
  return directory === null ? null : (directory[0] as string);
}

/**
 * The first look at a mutant of `file`: the scenarios most likely to fail on it, until they hold what opening a job
 * costs (`jobStartMs`). Up to there, running them where the lane stands costs no more than a job of their own; past it,
 * the rest goes to one. So a mutant never costs more than twice what the better of the two would have (the ski rental
 * rule), whatever the size of the suite. `near` are the scenarios that ran the file at all. First those of the
 * component of the file that ran it, then the others that did, then the rest of the component, then the rest; the
 * fastest first in each, since they ask the most questions in the time given. One scenario at least, and both lists in
 * the order of the suite.
 */
export function look(
  file: string,
  coverage: Coverage,
  near: ReadonlySet<string>,
  durations: Durations,
  policy: WorkPolicy,
): Look {
  // A file of no component is a component of its own: no scenario is in it.
  const component = componentOf(file) ?? file;
  const rank = (scenario: string) => (near.has(scenario) ? 0 : 2) + (scenario.startsWith(component) ? 0 : 1);
  const cost = (scenario: string) => durations.get(scenario) as number;
  const all = candidates(coverage, durations);
  const chosen = new Set<string>();
  let held = 0;
  for (const scenario of [...all].sort((a, b) => rank(a) - rank(b) || cost(a) - cost(b))) {
    held += cost(scenario);
    if (chosen.size > 0 && held > policy.jobStartMs) break;
    chosen.add(scenario);
  }
  return {
    first: all.filter((scenario) => chosen.has(scenario)),
    rest: all.filter((scenario) => !chosen.has(scenario)),
  };
}

/** What is left to run on one mutant, and what a job of its own runs of it. */
export interface Remainder<Mutant> {
  readonly mutant: Mutant;
  readonly scenarios: readonly string[];
}

/**
 * What is left to run, cut into as many jobs as it fills (`jobsFor`), in order: a mutant whose scenarios fill more than
 * what a job still holds goes on in the next one. Every scenario of every remainder is in one job and one only. A job
 * closes once it holds its share, so it passes it by one scenario at most; since every job but the last holds a whole
 * share, there are never more of them than `jobsFor` gave. A mutant is counted for the three runs that detecting it
 * takes: its scenarios, then the one that failed, alone, on the original and on the mutant.
 *
 * There is one job at least, which holds nothing when nothing is left: a run has the same stages whatever the looks
 * found, so that a stage that did not run is always a failure.
 */
export function units<Mutant>(
  remainders: readonly Remainder<Mutant>[],
  durations: Durations,
  policy: WorkPolicy,
): Remainder<Mutant>[][] {
  const cost = (scenario: string) => durations.get(scenario) as number;
  const starts = 3 * policy.runStartMs;
  const left = remainders.filter(({ scenarios }) => scenarios.length > 0);
  const work = left.reduce((sum, { scenarios }) => sum + starts + recorded(scenarios, durations), 0);
  const share = work / jobsFor(work, policy);
  const jobs: Remainder<Mutant>[][] = [[]];
  let held = 0;
  for (const { mutant, scenarios } of left) {
    let part: string[] | null = null;
    for (const scenario of scenarios) {
      if (held >= share) {
        jobs.push([]);
        held = 0;
        part = null;
      }
      if (part === null) {
        part = [];
        (jobs.at(-1) as Remainder<Mutant>[]).push({ mutant, scenarios: part });
      }
      part.push(scenario);
      held += cost(scenario);
    }
    held += starts;
  }
  return jobs;
}
