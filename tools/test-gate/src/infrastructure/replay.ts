import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { basename, extname, join, normalize } from 'node:path';
import {
  cleanSingleton,
  controlDivergence,
  failureWitness,
  isGherkinStep,
  judgeReplay,
  recheckDivergence,
  type FailureWitness,
  type ReplayCase,
  type ReplayEntry,
  type RunResult,
} from '../domain/replay.js';
import { parseCucumberReport } from './cucumber-report.js';
import type { Workspace } from './workspace.js';

const CUCUMBER = new URL('./replay-cucumber' + extname(fileURLToPath(import.meta.url)), import.meta.url).href;
const SELECTION_PREFIX = 'AOS_REPLAY_SELECTION: ';
const EXECUTION_PREFIX = 'AOS_REPLAY_EXECUTION: ';

/** The signal of a run stopped at its limit, and of its group once it is gone; nothing else sends it. */
const KILL = 'SIGKILL';

// A direct Cucumber fixture with the same witness measured higher discovery cost at 2 scenarios and lower
// cost at 24 and 96. Keep the extra processes off short selections.
const DISCOVERY_MIN_SCENARIOS = 24;

/**
 * The limit of a run with a control: three times the run on the original, plus ten seconds of start-up, in whole
 * milliseconds (spawn refuses a fractional `timeout`).
 */
export function detectLimit(controlMs: number): number {
  return Math.ceil(controlMs * 3) + 10_000;
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** One timed run of cucumber-js. */
export interface Timed {
  readonly result: RunResult;
  readonly ms: number;
  readonly witness?: FailureWitness;
}

/** What the replay needs of cucumber-js. */
export interface Runner {
  run(tests: readonly string[], limitMs: number): Promise<Timed>;
  discover?(tests: readonly string[], limitMs: number): Promise<Timed>;
}

// Stryker's pinned Cucumber formatter names the scenario line or the exact Examples row.
function scenarioLocation(value: string): boolean {
  const match = /^([^:\\]+\.feature):([1-9][0-9]*)$/.exec(value);
  if (match === null) return false;
  const file = match[1] as string;
  return (
    file === normalize(file) &&
    !file.startsWith('/') &&
    !file.startsWith('../') &&
    !file.startsWith('-') &&
    !basename(file).startsWith('@') &&
    !/[*?{}()\[\]\u0000\r\n]/.test(file) &&
    Number.isSafeInteger(Number(match[2]))
  );
}

/**
 * Runs the pinned Cucumber API with explicit feature locations in `root`, sequentially (the
 * suite shares ports, files and PostgreSQL, as for Stryker's single worker), each run with its own report under `work`
 * (cucumber-js creates the directory). Each run leads its own process group, killed whole when the run ends or reaches
 * its limit: a scenario's own children (a nested cucumber-js, srt, PostgreSQL) never outlive it.
 */
export class CucumberRunner implements Runner {
  private runs = 0;
  // The selector is also a mutation target. Capture its original bytes before mutating the worktree.
  private readonly selector: Buffer;

  constructor(
    private readonly root: string,
    private readonly profile: string,
    private readonly work: string,
    selector = new URL(CUCUMBER),
  ) {
    this.selector = readFileSync(selector);
  }

  run(tests: readonly string[], limitMs: number): Promise<Timed> {
    return this.execute(tests, limitMs, false);
  }

  // A discovery is a run without a control, bounded as one: its first failure may lie anywhere in the selection, and
  // a bound of start-up alone left no time to reach it (run 46603466474: the witness of a static mutant 5 s into the
  // suite, never reached, then two runs of the whole suite).
  discover(tests: readonly string[], limitMs: number): Promise<Timed> {
    return this.execute(tests, limitMs, true);
  }

  private async execute(tests: readonly string[], limitMs: number, discover: boolean): Promise<Timed> {
    const expected = new Set(tests);
    if (expected.size === 0 || expected.size !== tests.length || !tests.every(scenarioLocation)) {
      const failure = 'sélection de scénarios de rejeu invalide';
      return { result: { run: { failure }, timedOut: false, selectionFailure: failure }, ms: 0 };
    }
    this.runs++;
    const report = join(this.work, `run-${this.runs}.ndjson`);
    const errors = join(this.work, `run-${this.runs}.err`);
    mkdirSync(this.work, { recursive: true });
    const selectorPath = join(this.work, 'selector.mts');
    writeFileSync(selectorPath, this.selector);
    const entry =
      'import * as cucumber from ' +
      JSON.stringify(import.meta.resolve('@cucumber/cucumber/api')) +
      ';' +
      'import { runReplayCucumber } from ' +
      JSON.stringify(pathToFileURL(selectorPath).href) +
      ';process.exitCode = await runReplayCucumber(process.argv.slice(1), process.stderr, cucumber, {}, ' +
      discover +
      ');';
    const args = ['--input-type=module', '--eval', entry, '--', this.profile, report, ...tests];
    const stderr = openSync(errors, 'w');
    const started = performance.now();
    // child_process.spawn options detached, stdio, timeout and killSignal: node_modules/@types/node/child_process.d.ts.
    // Standard output is ignored, never piped: an unread pipe that fills blocks the run. At `timeout`, Node kills the
    // child with `killSignal`; the group is killed once the child is gone, its own children with it.
    // Candidate tests receive no lease capability. The host alone owns and restores a mutated source. Nor do they
    // receive the scope of the campaign (AOS_MUTATION_SCOPE, docs/design/journal/268.md): it is an input of the hosted
    // commands, and a test of the suite that plans a lane would otherwise plan the full pass inside one.
    const candidateEnv = { ...process.env };
    delete candidateEnv.AOS_GATE_LEASE_FD;
    delete candidateEnv.AOS_MUTATION_SCOPE;
    const child = spawn(process.execPath, args, {
      cwd: this.root,
      env: candidateEnv,
      detached: true,
      stdio: ['ignore', 'ignore', stderr],
      timeout: limitMs,
      killSignal: KILL,
    });
    closeSync(stderr);
    const { code, signal } = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolve) => {
        child.once('close', (code, signal) => resolve({ code, signal }));
      },
    );
    try {
      process.kill(-(child.pid as number), KILL);
    } catch {
      // ESRCH: the group has ended. EPERM: the number now leads a group that is not ours, left alone.
    }
    const timedOut = signal === KILL;
    const ms = performance.now() - started;
    // Without a report, the first error line of its standard error says why (a stack frame names no error).
    const diagnostics = readFileSync(errors, 'utf8').split('\n');
    const execution = diagnostics
      .find((line) => line.startsWith(EXECUTION_PREFIX))
      ?.slice(EXECUTION_PREFIX.length);
    const why = execution ?? diagnostics.find((line) => line.includes('Error')) ?? 'aucun diagnostic';
    const refused =
      code === 2
        ? diagnostics.find((line) => line.startsWith(SELECTION_PREFIX))?.slice(SELECTION_PREFIX.length)
        : undefined;
    let selectionFailure = diagnostics.includes('AOS_REPLAY_PLAN_VALID')
      ? undefined
      : (refused ?? 'précontrôle Cucumber non confirmé');
    let executionReport: { locations: readonly (string | null)[]; completed: boolean } | undefined;
    const observed = existsSync(report)
      ? parseCucumberReport(
          readFileSync(report, 'utf8'),
          () => true,
          false,
          (locations, completed) => {
            executionReport = { locations, completed };
            const remaining = new Set<string | null>(expected);
            for (const location of locations) {
              if (!remaining.delete(location)) {
                selectionFailure = 'scénario de rejeu inattendu : ' + String(location);
                return;
              }
            }
            if (completed && remaining.size > 0) {
              selectionFailure = 'scénario de rejeu manquant : ' + [...remaining].join(', ');
            }
          },
        )
      : { failure: `cucumber-js n’a écrit aucun rapport : ${why}` };
    const run = execution === undefined ? observed : { failure: execution };
    const result: RunResult = {
      run,
      timedOut,
      ...(executionReport?.completed ? {} : { incomplete: true }),
      ...(code === 0 ? {} : { badExit: true }),
      ...(selectionFailure === undefined ? {} : { selectionFailure }),
    };
    const witness =
      code === 1 && executionReport?.completed && (discover || tests.length === 1)
        ? failureWitness(result, executionReport.locations)
        : undefined;
    return { result, ms, ...(witness === undefined ? {} : { witness }) };
  }
}

/**
 * Replays each case in the working tree: the control on the original first (cached per set of scenarios), then the
 * mutant written over the file and the file written back, whatever happens. A file that differs from the text of the
 * report (another tree, or a replay interrupted before it wrote it back) is a divergence, never mutated. When the named
 * killers of a Killed mutant pass on it, its fallback scenarios decide; a detection by a broken run needs a fresh
 * control after it (Judgement.recheck). A control that is not a clean pass ends the attempt: the mutant is neither
 * written nor run after it, on the selection of that control (after such a control of a discovered candidate, the
 * whole selection decides, under its own control). `limitMs` bounds the controls and the runs without a control, a
 * discovery included; a run with a control is bounded by detectLimit.
 */
export interface ReplayOptions {
  readonly discoverRuntimeErrors?: boolean;
  readonly onTiming?: (entry: ReplayEntry, elapsedMs: number) => void;
  /** Each run of cucumber-js the replay starts, as it ended. Recorded for whoever refreshes the limit, never judged. */
  readonly onRun?: (run: ReplayRun) => void;
}

/** A run as the receipts of timings record it: its duration in whole milliseconds, under `elapsedMs`. */
export function recordedRun({
  ms,
  ...run
}: ReplayRun): Omit<ReplayRun, 'ms'> & { readonly elapsedMs: number } {
  return { ...run, elapsedMs: Math.round(ms) };
}

/**
 * The record of the runs of a replay, for the next measure of replay-limit.json: `onRun` keeps each run as it ends and
 * hands the whole list to `write`, so a replay that throws, or is cut off by its job, keeps on disk what it ran (that
 * the upload of a job cut off carries it is unobserved). It is recorded, never judged.
 */
export function runRecorder(write: (runs: readonly ReturnType<typeof recordedRun>[]) => void) {
  const runs: ReturnType<typeof recordedRun>[] = [];
  return {
    runs,
    onRun(run: ReplayRun): void {
      runs.push(recordedRun(run));
      write(runs);
    },
  };
}

/** What a run was for: the discovery of a candidate, a control, the mutant, or the fresh control that follows it. */
export type RunKind = 'discovery' | 'control' | 'mutant' | 'recheck';

/** One run of cucumber-js, for the mutant `file` `id` that asked for it (a control a mutant shares is the first's). */
export interface ReplayRun {
  readonly file: string;
  readonly id: string;
  readonly kind: RunKind;
  readonly scenarios: number;
  readonly limitMs: number;
  readonly ms: number;
  readonly timedOut: boolean;
}

export async function replayAll(
  cases: readonly ReplayCase[],
  workspace: Workspace,
  runner: Runner,
  limitMs: number,
  options: ReplayOptions = {},
): Promise<ReplayEntry[]> {
  const controls = new Map<string, Timed>();
  const entries: ReplayEntry[] = [];
  for (const replay of cases) {
    const run = async (
      kind: RunKind,
      tests: readonly string[],
      limit: number,
      start: () => Promise<Timed>,
    ) => {
      const timed = await start();
      const { file, mutant } = replay;
      options.onRun?.({
        file,
        id: mutant.id,
        kind,
        scenarios: tests.length,
        limitMs: limit,
        ms: timed.ms,
        timedOut: timed.result.timedOut,
      });
      return timed;
    };
    const control = async (tests: readonly string[]) => {
      const key = JSON.stringify(tests);
      const cached =
        controls.get(key) ?? (await run('control', tests, limitMs, () => runner.run(tests, limitMs)));
      controls.set(key, cached);
      return cached;
    };
    const started = performance.now();
    const entry = (divergence: string | null) => {
      const completed = { file: replay.file, id: replay.mutant.id, status: replay.mutant.status, divergence };
      entries.push(completed);
      options.onTiming?.(completed, performance.now() - started);
    };
    if (replay.problem !== null) {
      entry(replay.problem);
      continue;
    }
    if (workspace.read(replay.file) !== replay.source) {
      entry('le fichier du dépôt diffère de celui du rapport de mutation');
      continue;
    }
    const runMutant = async (run: () => Promise<Timed>) => {
      const replacement = workspace.replacement;
      if (!replacement) throw new Error('GATE_ACTIVE_LEASE_REQUIRED');
      replacement.begin(replay.file, replay.source, replay.mutated);
      try {
        return await run();
      } finally {
        replacement.restore();
      }
    };
    if (
      options.discoverRuntimeErrors === true &&
      replay.mutant.status === 'RuntimeError' &&
      replay.tests.length >= DISCOVERY_MIN_SCENARIOS &&
      runner.discover !== undefined
    ) {
      const discover = runner.discover.bind(runner);
      const candidate = (
        await runMutant(() => run('discovery', replay.tests, limitMs, () => discover(replay.tests, limitMs)))
      ).witness;
      if (candidate !== undefined && replay.tests.includes(candidate.location)) {
        const only = [candidate.location];
        // The control of the candidate is a control like another: run once per scenario, and when it is not a clean
        // pass the candidate is not run on the mutant; the whole selection decides, below.
        const original = await control(only);
        const clean = original.result;
        if (cleanSingleton(clean)) {
          const limit = detectLimit(original.ms);
          const reproduced = await runMutant(() => run('mutant', only, limit, () => runner.run(only, limit)));
          const verdict = judgeReplay(replay, only.length, clean, reproduced.result);
          const found = reproduced.witness;
          const [scenario] = clean.run.pickles;
          const [attempted] = scenario.attempts;
          if (
            verdict.divergence === null &&
            !verdict.recheck &&
            found?.location === candidate.location &&
            found.pickle === candidate.pickle &&
            found.step === candidate.step &&
            found.name === candidate.name &&
            scenario.id === candidate.pickle &&
            attempted.steps.filter(isGherkinStep)[candidate.step]?.name === candidate.name
          ) {
            entry(null);
            continue;
          }
        }
      }
    }
    // A run with a control is bounded by it: a mutant that hangs costs three times the control, not `limitMs`.
    const attempt = async (tests: readonly string[]) => {
      const witness = replay.expectation.survives ? null : await control(tests);
      if (witness !== null) {
        const broken = controlDivergence(witness.result, tests.length);
        if (broken !== null) return { divergence: broken, retry: false };
      }
      const limit = witness === null ? limitMs : detectLimit(witness.ms);
      const ran = await runMutant(() => run('mutant', tests, limit, () => runner.run(tests, limit)));
      const judgement = judgeReplay(replay, tests.length, witness?.result ?? null, ran.result);
      if (!judgement.recheck) return judgement;
      const fresh = await run('recheck', tests, limitMs, () => runner.run(tests, limitMs));
      return { ...judgement, divergence: recheckDivergence(fresh.result, tests.length) };
    };
    const named = await attempt(replay.tests);
    entry(
      named.retry && replay.fallback.length > 0
        ? (await attempt(replay.fallback)).divergence
        : named.divergence,
    );
  }
  return entries;
}
