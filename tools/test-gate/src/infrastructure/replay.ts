import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import type { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { basename, extname, join, normalize } from 'node:path';
import type { Stop } from '../domain/finding.js';
import { brokeIn, failedScenarios, stopOf, type Begun, type RunResult } from '../domain/replay.js';
import { parseCucumberReport } from './cucumber-report.js';

const CUCUMBER = new URL('./replay-cucumber' + extname(fileURLToPath(import.meta.url)), import.meta.url).href;
const SELECTION_PREFIX = 'AOS_REPLAY_SELECTION: ';
const EXECUTION_PREFIX = 'AOS_REPLAY_EXECUTION: ';

/** The signal of a run that is stopped, and of its group once it is gone. */
const KILL = 'SIGKILL';

/**
 * What a run may take to start: Node, the configuration, the selection confirmed, then every step file loaded. It
 * follows the machine and not the scenarios, so it is outside their limit. Ten times the longest start measured, 28 s
 * for the 15 734 scenarios of the mutation profile on a machine with five times more work than processors, rounded up
 * to whole minutes (docs/design/journal/453.md).
 */
const START_LIMIT_MS = 300_000;

/** What a run says that was stopped before it confirmed its selection: no scenario ran, on any text. */
export const CUT_AT_START = 'run coupé avant d’avoir confirmé sa sélection : il ne dit rien du mutant';

/**
 * The limit of the scenarios of a run that lasted `originalMs` on the original: three times that, plus ten seconds for
 * what a run does around them, its hooks and its report, in whole milliseconds. It counts from their beginning.
 */
export function detectLimit(originalMs: number): number {
  return Math.ceil(originalMs * 3) + 10_000;
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** Calls `stop` after `ms` milliseconds, unless what it gives back is called first. */
export function processBound(ms: number, stop: () => void): () => void {
  const timer = setTimeout(stop, ms);
  return () => clearTimeout(timer);
}

/** One timed run of cucumber-js, with what it proves of its scenarios: those that failed, or the one it broke in. */
export interface Timed extends Stop {
  readonly result: RunResult;
  readonly ms: number;
  /** What it played, in its order, up to the scenario it stopped at (`stopOf`). All it was given when it began none. */
  readonly played: readonly string[];
}

/**
 * What the gate needs of cucumber-js: the scenarios run to the end, or up to the first that fails. `limitMs` is what they
 * may take from their beginning.
 */
export interface Runner {
  run(tests: readonly string[], limitMs: number): Promise<Timed>;
  discover(tests: readonly string[], limitMs: number): Promise<Timed>;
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
 * Runs the pinned Cucumber API with explicit feature locations in `root`, sequentially (the suite shares ports, files
 * and PostgreSQL), each run with its own report and selection under `work`. A run has a bound for its start and its
 * limit for its scenarios. It leads its own process group, killed whole when the run ends or is stopped: a scenario's own
 * children (a nested cucumber-js, srt, PostgreSQL) never outlive it.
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
    private readonly bound = processBound,
  ) {
    this.selector = readFileSync(selector);
  }

  run(tests: readonly string[], limitMs: number): Promise<Timed> {
    return this.execute(tests, limitMs, false);
  }

  // Bounded as a run to the end is: the first failure may lie anywhere in the selection.
  discover(tests: readonly string[], limitMs: number): Promise<Timed> {
    return this.execute(tests, limitMs, true);
  }

  private async execute(tests: readonly string[], limitMs: number, discover: boolean): Promise<Timed> {
    const expected = new Set(tests);
    if (expected.size === 0 || expected.size !== tests.length || !tests.every(scenarioLocation)) {
      const failure = 'sélection de scénarios de rejeu invalide';
      const result = { run: { failure }, timedOut: false, selectionFailure: failure };
      return { result, ms: 0, failed: [], began: false, brokeIn: undefined, played: tests };
    }
    this.runs++;
    const report = join(this.work, `run-${this.runs}.ndjson`);
    const errors = join(this.work, `run-${this.runs}.err`);
    mkdirSync(this.work, { recursive: true });
    const selectorPath = join(this.work, 'selector.mts');
    writeFileSync(selectorPath, this.selector);
    // A file, not the command line: the system bounds the length of a command line, and nothing bounds the scenarios.
    const selection = join(this.work, `run-${this.runs}.json`);
    writeFileSync(selection, JSON.stringify([this.profile, report, ...tests]));
    const entry =
      'import * as cucumber from ' +
      JSON.stringify(import.meta.resolve('@cucumber/cucumber/api')) +
      ';' +
      'import { closeSync, readFileSync } from "node:fs";' +
      'import { runReplayCucumber } from ' +
      JSON.stringify(pathToFileURL(selectorPath).href) +
      ';process.exitCode = await runReplayCucumber(JSON.parse(readFileSync(process.argv[1], "utf8")), ' +
      'process.stderr, cucumber, {}, ' +
      discover +
      // The runner reads the beginning of the scenarios there. Nothing writes in it, and no scenario finds it open.
      ', () => closeSync(3));';
    const args = ['--input-type=module', '--eval', entry, '--', selection];
    const stderr = openSync(errors, 'w');
    const started = performance.now();
    // child_process.spawn options detached and stdio: node_modules/@types/node/child_process.d.ts. Standard output is
    // ignored, never piped: an unread pipe that fills blocks the run. The group is killed once the child is gone, its own
    // children with it.
    // Candidate tests receive no lease capability. The host alone owns and restores a mutated source.
    const candidateEnv = { ...process.env };
    delete candidateEnv.AOS_GATE_LEASE_FD;
    const child = spawn(process.execPath, args, {
      cwd: this.root,
      env: candidateEnv,
      detached: true,
      stdio: ['ignore', 'ignore', stderr, 'pipe'],
    });
    closeSync(stderr);
    let timedOut = false;
    const held = (ms: number) =>
      this.bound(ms, () => {
        timedOut = child.kill(KILL);
      });
    let lift = held(START_LIMIT_MS);
    // This pipe ends when the scenarios begin, or with the child, and `close` waits for it.
    (child.stdio[3] as Readable)
      .once('end', () => {
        lift();
        lift = held(limitMs);
      })
      .resume();
    const code = await new Promise<number | null>((resolve) => {
      child.once('close', resolve);
    });
    lift();
    try {
      process.kill(-(child.pid as number), KILL);
    } catch {
      // ESRCH: the group has ended. EPERM: the number now leads a group that is not ours, left alone.
    }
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
    const unconfirmed = timedOut ? CUT_AT_START : 'précontrôle Cucumber non confirmé';
    let selectionFailure = diagnostics.includes('AOS_REPLAY_PLAN_VALID')
      ? undefined
      : (refused ?? unconfirmed);
    let executionReport: { begun: readonly Begun<string | null>[]; completed: boolean } | undefined;
    const observed = existsSync(report)
      ? parseCucumberReport(
          readFileSync(report, 'utf8'),
          () => true,
          false,
          (begun, completed) => {
            executionReport = { begun, completed };
            const remaining = new Set<string | null>(expected);
            for (const { location } of begun) {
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
    // A location that is null was given by nobody: the selection failed on it, and nothing reads what such a run played.
    const begun = (executionReport?.begun ?? []) as readonly Begun[];
    const locations = begun.map(({ location }) => location);
    const failed = code === 1 ? failedScenarios(result, locations) : [];
    const stop = stopOf(begun, failed);
    const played = stop === undefined ? tests : locations.slice(0, locations.indexOf(stop) + 1);
    return { result, ms, failed, began: begun.length > 0, brokeIn: brokeIn(begun), played };
  }
}
