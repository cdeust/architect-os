// Stryker configuration of the CI gate (docs/design/platform-v3-srt.md §7). Options:
// node_modules/@stryker-mutator/api/dist/src-generated/stryker-core.d.ts; cucumber runner options:
// node_modules/@stryker-mutator/cucumber-runner/dist/src-generated/cucumber-runner-options.d.ts.
// The gate asks two things of Stryker: its instrumenter, which says what the mutants of a file are
// (tools/test-gate/src/infrastructure/mutation-inventory.ts), and, here, one run of the suite on the original code,
// which says what scenarios run each mutant. With AOS_FIRST_RUN=1, that run plays the part of the suite that
// `test-gate first-run` or `hosted-gate first <n>` wrote, and the runner answers for no mutant: the gate runs each one
// itself, on its own text (tools/test-gate/src/infrastructure/mutant-judge.ts).
// Without it, `npx stryker run --mutate <file>` is a tool of whoever writes the scenarios: the `mutation` profile of
// cucumber.mjs, and a report that no command of the gate reads.
import { existsSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { checkPrivateDirectory } from '@architect-os/sandbox/state-journal';
import { gateReportPath } from './tools/test-gate/src/infrastructure/report-paths.ts';
import { join } from 'node:path';
// From the build, as the plugin below: plain Node loads this file, and a source file that imports another by its
// `.js` name resolves only once compiled. The gate builds before it starts the mutation tool (tools/test-gate/gate.sh).
import { literalStrykerPattern } from './tools/test-gate/dist/src/infrastructure/stryker-pattern.js';

const report = (name) => gateReportPath(process.env, 'reports/' + name);
// Stryker removes an empty tempDirName on success. Its parent remains part of the admission.
const scratch = join(process.env.TMPDIR, 'stryker');
mkdirSync(scratch, { recursive: true, mode: 0o700 });
checkPrivateDirectory(scratch, lstatSync(process.env.ARCHITECT_OS_RUN_DIR, { bigint: true }).dev);

/** The part of the first run, as tools/test-gate/src/infrastructure/first-run.ts writes it, and its plugins. */
function firstRun() {
  const { lots, features, limitMs } = JSON.parse(readFileSync(report('first-run/part.json'), 'utf8'));
  return {
    testRunner: 'gate-first-run',
    plugins: [
      '@stryker-mutator/cucumber-runner',
      './tools/test-gate/dist/src/infrastructure/first-run-plugin.js',
    ],
    ignorers: ['gate-lots'],
    // The `replay` profile of cucumber.mjs has no path: the run plays the scenarios of the part and no other.
    cucumber: { profile: 'replay', features },
    // Three times what these scenarios take on the slowest runner measured: a run past it is stopped, and fails.
    dryRunTimeoutMinutes: limitMs / 60_000,
    mutate: lots.map(({ file }) => literalStrykerPattern(process.cwd(), file)),
    // The report alone: the text of the other reporters would call every mutant a survivor, none being run here.
    reporters: ['json'],
    jsonReporter: { fileName: report('first-run/native.json') },
  };
}

/** A run by hand: the files `test-gate plan` named, or those of `--mutate`. */
function byHand() {
  const plan = report('gate-plan.json');
  return {
    testRunner: 'cucumber',
    plugins: ['@stryker-mutator/cucumber-runner'],
    ignorers: [],
    // The reasons for what the `mutation` profile leaves out are in cucumber.mjs, at the profile.
    cucumber: { profile: 'mutation' },
    // The longest delay a timer of Node takes, 2^31 - 1 ms (nodejs.org/api/timers.html), in whole minutes: whoever
    // started the run watches it, and the suite cannot outgrow it.
    dryRunTimeoutMinutes: Math.floor((2 ** 31 - 1) / 60_000),
    mutate: existsSync(plan) ? JSON.parse(readFileSync(plan, 'utf8')).mutate : [],
    reporters: ['json', 'clear-text', 'progress'],
    jsonReporter: { fileName: report('by-hand/mutation.json') },
  };
}

export default {
  ...(process.env['AOS_FIRST_RUN'] === '1' ? firstRun() : byHand()),
  tempDirName: scratch,
  coverageAnalysis: 'perTest',
  // One worker. The suite is not built to run in parallel: the workers share one sandbox and the machine (fixed ports of
  // the main.ts, files, PostgreSQL), so with several of them the status of a mutant depended on who collided with whom,
  // and the same commit gave different survivors from one run to the next. A verdict must be reproducible.
  concurrency: 1,
  thresholds: { high: 100, low: 100, break: null },
};
