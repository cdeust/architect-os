import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { basename, extname, join, normalize } from 'node:path';
import { failureWitness, type RunResult } from '../domain/replay.js';
import { parseCucumberReport } from './cucumber-report.js';

const CUCUMBER = new URL('./replay-cucumber' + extname(fileURLToPath(import.meta.url)), import.meta.url).href;
const SELECTION_PREFIX = 'AOS_REPLAY_SELECTION: ';
const EXECUTION_PREFIX = 'AOS_REPLAY_EXECUTION: ';

/** The signal of a run stopped at its limit, and of its group once it is gone; nothing else sends it. */
const KILL = 'SIGKILL';

/**
 * The limit of a run whose scenarios lasted `originalMs` on the original: three times that, plus ten seconds of
 * start-up, in whole milliseconds (spawn refuses a fractional `timeout`).
 */
export function detectLimit(originalMs: number): number {
  return Math.ceil(originalMs * 3) + 10_000;
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** One timed run of cucumber-js. */
export interface Timed {
  readonly result: RunResult;
  readonly ms: number;
  /** The scenario it failed in, when the run proves it (`failureWitness`). */
  readonly witness: string | undefined;
  /** The last scenario the run started, when it started one: the one it was in when it was stopped. */
  readonly last: string | undefined;
}

/** What the gate needs of cucumber-js: the scenarios run to the end, or up to the first that fails. */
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
 * and PostgreSQL), each run with its own report and selection under `work`. Each run leads its own process group, killed
 * whole when the run ends or reaches its limit: a scenario's own children (a nested cucumber-js, srt, PostgreSQL) never
 * outlive it.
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

  // Bounded as a run to the end is: the first failure may lie anywhere in the selection.
  discover(tests: readonly string[], limitMs: number): Promise<Timed> {
    return this.execute(tests, limitMs, true);
  }

  private async execute(tests: readonly string[], limitMs: number, discover: boolean): Promise<Timed> {
    const expected = new Set(tests);
    if (expected.size === 0 || expected.size !== tests.length || !tests.every(scenarioLocation)) {
      const failure = 'sélection de scénarios de rejeu invalide';
      const result = { run: { failure }, timedOut: false, selectionFailure: failure };
      return { result, ms: 0, witness: undefined, last: undefined };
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
      'import { readFileSync } from "node:fs";' +
      'import { runReplayCucumber } from ' +
      JSON.stringify(pathToFileURL(selectorPath).href) +
      ';process.exitCode = await runReplayCucumber(JSON.parse(readFileSync(process.argv[1], "utf8")), ' +
      'process.stderr, cucumber, {}, ' +
      discover +
      ');';
    const args = ['--input-type=module', '--eval', entry, '--', selection];
    const stderr = openSync(errors, 'w');
    const started = performance.now();
    // child_process.spawn options detached, stdio, timeout and killSignal: node_modules/@types/node/child_process.d.ts.
    // Standard output is ignored, never piped: an unread pipe that fills blocks the run. At `timeout`, Node kills the
    // child with `killSignal`; the group is killed once the child is gone, its own children with it.
    // Candidate tests receive no lease capability. The host alone owns and restores a mutated source.
    const candidateEnv = { ...process.env };
    delete candidateEnv.AOS_GATE_LEASE_FD;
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
    return { result, ms, witness, last: executionReport?.locations.at(-1) ?? undefined };
  }
}
