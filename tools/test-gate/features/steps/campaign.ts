import { Instrumenter } from '@stryker-mutator/instrumenter';
import { noopLogger } from '@stryker-mutator/util';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'node:test';
import { brokeIn, failedScenarios, stopOf, type Begun, type RunResult } from '../../src/domain/replay.js';
import type { ExecutedPickle } from '../../src/domain/run.js';
import { numbered, partOf } from '../../src/domain/work.js';
import { CONFIG_PATH } from '../../src/infrastructure/config.js';
import { ANNOUNCEMENT } from '../../src/infrastructure/hosted-gate.js';
import { readPartIgnorer } from '../../src/infrastructure/first-run-plugin.js';
import { FIRST_RUN } from '../../src/infrastructure/first-run.js';
import type { GatePlan } from '../../src/infrastructure/gate-plan.js';
import { runHostedGate } from '../../src/infrastructure/hosted-gate.js';
import { PLAN } from '../../src/infrastructure/hosted-job.js';
import type { Runner, Timed } from '../../src/infrastructure/replay.js';
import { literalStrykerPattern } from '../../src/infrastructure/stryker-pattern.js';
import { HOSTED_WORK } from '../../src/infrastructure/work-policy.js';
import type { GateRepository } from './repository.js';

// A whole campaign of the gate over a model of a suite: the plan, the first run, the looks, the units and the judge are
// the gate's own commands on real files in a real repository, and the mutants are Stryker's. Only what plays the
// scenarios is a model: it says, from the text in the tree, which scenario fails on it and how long each takes, on a
// clock of its own. So a suite of twenty thousand scenarios, or a thousand mutants, is judged in seconds, and the
// duration of each job is the one its scenarios add up to.

/** A function of the change: the scenarios that run it, and those that fail once its text is another. */
export interface ModelFunction {
  readonly name: string;
  readonly runBy: readonly string[];
  readonly seenBy: readonly string[];
  /** What a scenario that sees the change does: its step fails, it never ends, or it breaks the whole run. */
  readonly how?: 'fails' | 'hangs' | 'breaks';
}

export interface ModelFile {
  readonly path: string;
  readonly functions: readonly ModelFunction[];
  /** The value the file sets as it loads: the scenarios that see it change, and the reason of a declared equivalence. */
  readonly atLoad?: { readonly seenBy: readonly string[]; readonly equivalent?: string };
}

export interface ModelSuite {
  readonly files: readonly ModelFile[];
  /** The files of the change that are no source. */
  readonly documents?: readonly string[];
  readonly scenarios: readonly string[];
  /** What a scenario lasts, and what a run of any takes before its first. */
  readonly scenarioMs: number;
  readonly runStartMs: number;
  /** What one lasts that sees a mutant of the change, on any text: as long as another, unless told. */
  readonly witnessMs?: number;
}

/** The text of a file of the model: `n`, the negation each function makes, is its only expression. */
function textOf({ functions, atLoad }: ModelFile): string {
  const value =
    atLoad === undefined
      ? ''
      : (atLoad.equivalent === undefined
          ? ''
          : `// Stryker disable next-line BooleanLiteral: ${atLoad.equivalent}\n`) +
        'export const flag = true;\n';
  return value + functions.map(({ name }) => `export function ${name}(n) {\n  return !n;\n}\n`).join('');
}

/** What the model answers for the text of a line: the function that holds it, or the value set at load. */
type Seen = Pick<ModelFunction, 'seenBy' | 'how'>;
interface Placed extends Seen {
  readonly start: number;
  readonly end: number;
  readonly runBy: readonly string[];
  readonly atLoad: boolean;
}

function placedIn(file: ModelFile): Placed[] {
  const lines = textOf(file).split('\n');
  const functions = file.functions.map((own) => {
    const start = lines.findIndex((text) => text.startsWith(`export function ${own.name}(`)) + 1;
    return { ...own, start, end: start + 2, atLoad: false };
  });
  if (file.atLoad === undefined) return functions;
  const line = lines.indexOf('export const flag = true;') + 1;
  return [{ start: line, end: line, runBy: [], seenBy: file.atLoad.seenBy, atLoad: true }, ...functions];
}

/** A scenario that ran one step, which had the status `status`. */
export const pickle = (location: string, status: string): ExecutedPickle => ({
  id: location,
  pickleSteps: 1,
  attempts: [{ attempt: 0, willBeRetried: false, steps: [{ name: 'step « holds »', status }] }],
});

/** A scenario that ran and passed. */
export const passed = (location: string): ExecutedPickle => pickle(location, 'PASSED');

/** A run the model played, in order: what it was given, and the mutated file when there was one. */
export interface ModelRun {
  readonly discover: boolean;
  readonly tests: readonly string[];
  readonly mutated: { readonly path: string; readonly text: string } | null;
}

class ModelRunner implements Runner {
  readonly runs: ModelRun[] = [];
  /** The clock of the campaign, in milliseconds. */
  clock = 0;

  constructor(
    private readonly repo: GateRepository,
    private readonly suite: ModelSuite,
    private readonly lasts: (scenario: string) => number,
  ) {}

  run(tests: readonly string[], limitMs: number): Promise<Timed> {
    return this.play(tests, limitMs, false);
  }

  discover(tests: readonly string[], limitMs: number): Promise<Timed> {
    return this.play(tests, limitMs, true);
  }

  private mutated(): { path: string; text: string; seen: Seen } | null {
    for (const file of this.suite.files) {
      const text = this.repo.read(file.path);
      const original = textOf(file);
      if (text === original) continue;
      const lines = text.split('\n');
      const changed = original.split('\n').findIndex((line, index) => line !== lines[index]) + 1;
      const seen = placedIn(file).find(({ start, end }) => start <= changed && changed <= end);
      assert.ok(seen, `${file.path}:${changed} is in no function of the model`);
      return { path: file.path, text, seen };
    }
    return null;
  }

  private async play(tests: readonly string[], limitMs: number, discover: boolean): Promise<Timed> {
    const found = this.mutated();
    this.runs.push({ discover, tests, mutated: found });
    const seenBy = new Set(found?.seen.seenBy);
    const how = found?.seen.how ?? 'fails';
    const pickles: ExecutedPickle[] = [];
    let ms = this.suite.runStartMs;
    let failed = false;
    const begun: Begun[] = [];
    const ended = (result: RunResult, elapsed: number): Timed => {
      this.clock += elapsed;
      const locations = begun.map(({ location }) => location);
      const named = failedScenarios(result, locations);
      const played = locations.slice(0, locations.indexOf(stopOf(begun, named) as string) + 1);
      return { result, ms: elapsed, failed: named, began: true, brokeIn: brokeIn(begun), played };
    };
    for (const test of tests) {
      ms += this.lasts(test);
      const sees = seenBy.has(test);
      begun.push({ location: test, passed: sees && how !== 'fails' ? null : !sees });
      if (sees && how === 'hangs')
        return ended({ run: { pickles, runHooks: [] }, timedOut: true, incomplete: true }, limitMs);
      if (sees && how === 'breaks')
        return ended({ run: { failure: 'Error: the module is broken' }, timedOut: false, badExit: true }, ms);
      pickles.push(pickle(test, sees ? 'FAILED' : 'PASSED'));
      failed ||= sees;
      if (failed && discover) break;
    }
    const run = { pickles, runHooks: [] };
    return ended({ run, timedOut: false, ...(failed ? { badExit: true } : {}) }, ms);
  }
}

export const PROBE = 'modules/probe/src/probe.mjs';
const PROBE_SCENARIO = 'modules/probe/features/probe.feature:3';
const ONLY_RAN = 'modules/probe/features/probe.feature:6';

/** The canary of a campaign: a function a scenario asserts, one it only runs, and one no scenario runs. */
const probe: ModelFile = {
  path: PROBE,
  functions: [
    { name: 'asserted', runBy: [PROBE_SCENARIO], seenBy: [PROBE_SCENARIO] },
    { name: 'ran', runBy: [ONLY_RAN], seenBy: [] },
    { name: 'unreached', runBy: [], seenBy: [] },
  ],
};
const PROBE_STATUSES = { asserted: 'Killed', ran: 'Survived', unreached: 'NoCoverage' };

/** What a command of the gate answered, and how long the scenarios it played lasted. */
export interface Answer {
  readonly code: number;
  readonly output: string;
  readonly ms: number;
}

/** The files of the gate repository in `directory`, by number. */
export const filesOf = {
  first: (part: number) => `reports/first-runs/${part}`,
  lane: (lane: number) => `reports/lanes/${lane}`,
  unit: (unit: number) => `reports/units/${unit}`,
};

export class Campaign {
  readonly suite: ModelSuite;
  readonly runner: ModelRunner;
  /** The answer of each command, by its words. */
  readonly answers = new Map<string, Answer>();
  /** What a scenario lasts in the model. */
  private readonly lasts: (scenario: string) => number;
  private readonly lists: Record<string, string> = {};
  private rows: { file: string; row: object; line: number }[] | undefined;

  /** Commits, on a first parent that holds the canary alone, the files of `suite` and the policy `policy`. */
  constructor(
    readonly repo: GateRepository,
    suite: ModelSuite,
    policy: Record<string, number> = {},
  ) {
    this.suite = {
      ...suite,
      files: [probe, ...suite.files],
      scenarios: [...suite.scenarios, PROBE_SCENARIO, ONLY_RAN],
    };
    const { scenarioMs, witnessMs = scenarioMs } = suite;
    const witnesses = new Set(
      suite.files.flatMap(({ functions }) => functions.flatMap(({ seenBy }) => seenBy)),
    );
    this.lasts = (scenario) => (witnesses.has(scenario) ? witnessMs : scenarioMs);
    this.runner = new ModelRunner(repo, this.suite, this.lasts);
    const config = JSON.parse(repo.read(CONFIG_PATH)) as Record<string, unknown>;
    config['production'] = { include: ['modules/*/src/**/*.mjs'], exclude: [] };
    config['canary'] = { file: PROBE, functions: PROBE_STATUSES };
    config['mutants'] = { profile: 'replay', work: 'reports/mutants' };
    repo.write(CONFIG_PATH, JSON.stringify(config));
    const committed = JSON.parse(readFileSync(new URL('../../hosted-work.json', import.meta.url), 'utf8'));
    repo.write(HOSTED_WORK, JSON.stringify({ ...committed, ...policy }));
    repo.write(PROBE, textOf(probe));
    repo.commit('first parent');
    for (const file of suite.files) repo.write(file.path, textOf(file));
    for (const path of suite.documents ?? []) repo.write(path, 'A document.\n');
    repo.commit('head');
  }

  /** The scenarios of a profile: the functional suite holds one that may see no mutant. */
  private scenariosOf(profile: 'default' | 'mutation'): readonly string[] {
    const { scenarios } = this.suite;
    if (profile === 'default') return [...scenarios, 'features/of-no-mutant.feature:3'];
    assert.equal(profile, 'mutation');
    return scenarios;
  }

  /** What every command of the campaign is given: the model in the place of Cucumber. */
  job(out: { write(text: string): unknown }) {
    return {
      root: this.repo.dir,
      out,
      workspace: this.repo.workspace(),
      scenarios: async (_root: string, profile: 'default' | 'mutation') => this.scenariosOf(profile),
      runner: () => this.runner,
    };
  }

  /** Runs one command, `performance.now()` reading the clock of the model while it does. */
  async timed(name: string, command: (job: ReturnType<Campaign['job']>) => Promise<number>): Promise<Answer> {
    let output = '';
    const started = this.runner.clock;
    const now = mock.method(performance, 'now', () => this.runner.clock);
    try {
      const code = await command(this.job({ write: (text) => (output += text) }));
      const answer = { code, output, ms: this.runner.clock - started };
      this.answers.set(name, answer);
      return answer;
    } finally {
      now.mock.restore();
    }
  }

  hosted(...args: readonly string[]): Promise<Answer> {
    return this.timed(args.join(' '), (job) => runHostedGate(args, job));
  }

  /** A hosted command that must succeed. What it announces to the jobs after it is kept, as the workflow does. */
  async done(...args: readonly string[]): Promise<Answer> {
    const answer = await this.hosted(...args);
    assert.equal(answer.code, 0, answer.output);
    if (args[0] === 'plan' || args[0] === 'units')
      Object.assign(this.lists, JSON.parse(this.repo.read(ANNOUNCEMENT)));
    return answer;
  }

  plan(): GatePlan {
    return JSON.parse(this.repo.read(PLAN)) as GatePlan;
  }

  /** The mutants as the plugin of the first run leaves them, positions from one as a report gives them. */
  private async instrumented(): Promise<{ file: string; row: object; line: number }[]> {
    const { repo } = this;
    const { lots } = JSON.parse(repo.read(FIRST_RUN)) as GatePlan;
    const { mutants } = await new Instrumenter(noopLogger).instrument(
      lots.map(({ file }) => ({ name: repo.path(file), content: repo.read(file), mutate: true })),
      { plugins: null, excludedMutations: [], ignorers: [readPartIgnorer(repo.dir, repo.path(FIRST_RUN))] },
    );
    const files = new Map(lots.map(({ file }) => [repo.path(file), file]));
    return mutants.map(({ id, fileName, mutatorName, replacement, status, statusReason, location }) => {
      const point = ({ line, column }: { line: number; column: number }) => ({
        line: line + 1,
        column: column + 1,
      });
      const { start, end } = location;
      const placed = { start: point(start), end: point(end) };
      const row = { id, mutatorName, replacement, status, statusReason, location: placed };
      return { file: files.get(fileName) as string, row, line: placed.start.line };
    });
  }

  /** What Stryker and the plugin leave of a run of `scenarios`: its report, and what each of them lasted. */
  async recorded(scenarios: readonly string[]): Promise<{ native: string; times: string }> {
    const { repo, suite } = this;
    this.rows ??= await this.instrumented();
    const ids = new Map(scenarios.map((scenario, index) => [scenario, `t${index}`]));
    const placed = new Map(suite.files.map((file) => [file.path, placedIn(file)]));
    const { lots } = JSON.parse(repo.read(FIRST_RUN)) as GatePlan;
    const files = Object.fromEntries(
      lots.map(({ file }) => [file, { source: repo.read(file), mutants: [] as object[] }]),
    );
    for (const { file, row, line } of this.rows) {
      const own = placed.get(file)?.find(({ start, end }) => start <= line && line <= end) as Placed;
      const coveredBy = own.runBy.flatMap((scenario) => ids.get(scenario) ?? []);
      const { status = coveredBy.length > 0 || own.atLoad ? 'Survived' : 'NoCoverage' } = row as {
        status?: string;
      };
      files[file]?.mutants.push({ ...row, status, static: own.atLoad, coveredBy, killedBy: [] });
    }
    const testFiles: Record<string, { tests: object[] }> = {};
    for (const [scenario, id] of ids) {
      const [feature, line] = scenario.split(':') as [string, string];
      const start = { line: Number(line), column: 1 };
      (testFiles[feature] ??= { tests: [] }).tests.push({ id, name: scenario, location: { start } });
    }
    const config = { mutate: lots.map(({ file }) => literalStrykerPattern(repo.dir, file)) };
    return {
      native: JSON.stringify({ files, testFiles, config }),
      times: JSON.stringify({
        elapsedMs: scenarios.reduce((sum, scenario) => sum + this.lasts(scenario), suite.runStartMs),
        scenarios: Object.fromEntries(scenarios.map((scenario) => [scenario, this.lasts(scenario)])),
      }),
    };
  }

  /** Part `part` of the first run: the command that writes it, then what Stryker leaves of it, where its job puts it. */
  async first(part: number): Promise<void> {
    const { scenarios, jobs } = this.plan();
    await this.done('first', String(part));
    const { native, times } = await this.recorded(partOf(scenarios, part, jobs.first));
    this.repo.write(filesOf.first(part) + '/native.json', native);
    this.repo.write(filesOf.first(part) + '/times.json', times);
  }

  /** The plan, the first run and its evidence. */
  async known(): Promise<void> {
    await this.done('plan');
    for (const part of numbered(this.plan().jobs.first)) await this.first(part);
    await this.done('evidence');
  }

  async lanes(): Promise<void> {
    for (const lane of numbered(this.plan().jobs.lanes)) await this.done('lane', String(lane));
  }

  /** The units, planned then judged; how many there are. */
  async units(): Promise<number> {
    await this.done('units');
    const { units } = JSON.parse(this.repo.read('reports/mutant-units.json')) as { units: unknown[] };
    for (const unit of numbered(units.length)) await this.done('unit', String(unit));
    return units.length;
  }

  /** The lists the plan job and the job of the units announced, in the order the judge takes them. */
  announced(): string[] {
    return ['suite', 'first', 'lanes', 'units'].map((list) => this.lists[list] as string);
  }

  /** The judge, told what the jobs of the campaign announced. */
  async judge(): Promise<Answer> {
    await this.done('plan');
    return this.hosted('collect', ...this.announced());
  }

  async whole(): Promise<Answer> {
    await this.known();
    await this.lanes();
    await this.units();
    return this.judge();
  }

  /** The status of each mutant of the change in the report the judge wrote, with the scenarios that killed it. */
  statuses(): {
    id: string;
    file: string;
    line: number;
    mutator: string;
    status: string;
    reason: string;
    killedBy: string[];
  }[] {
    const report = JSON.parse(this.repo.read('reports/mutation/mutation.json'));
    const tests = new Map<string, string>();
    for (const { tests: own } of Object.values<{ tests: { id: string; name: string }[] }>(report.testFiles))
      for (const { id, name } of own) tests.set(id, name);
    return Object.entries<{ mutants: Record<string, never>[] }>(report.files)
      .filter(([file]) => file !== PROBE)
      .flatMap(([file, { mutants }]) =>
        mutants.map((mutant) => {
          const { id, location, mutatorName, status, statusReason, killedBy } = mutant as unknown as {
            id: string;
            location: { start: { line: number } };
            mutatorName: string;
            status: string;
            statusReason?: string;
            killedBy: string[];
          };
          return {
            id,
            file,
            line: location.start.line,
            mutator: mutatorName,
            status,
            reason: statusReason ?? '',
            killedBy: killedBy.map((id) => tests.get(id) as string),
          };
        }),
      );
  }
}
