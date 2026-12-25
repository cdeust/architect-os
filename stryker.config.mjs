// Stryker configuration of a run by hand (docs/design/platform-v3-srt.md §7). Options:
// node_modules/@stryker-mutator/api/dist/src-generated/stryker-core.d.ts; cucumber runner options:
// node_modules/@stryker-mutator/cucumber-runner/dist/src-generated/cucumber-runner-options.d.ts.
// `npx stryker run --mutate <file>` is a tool of whoever writes the scenarios: the `mutation` profile of cucumber.mjs,
// and a report that no command of the gate reads. The gate asks two things of Stryker: its instrumenter, which says what
// the mutants of a file are (tools/test-gate/src/infrastructure/mutation-inventory.ts), and one run of the suite on the
// original code, which has a file of its own (tools/test-gate/first-run.config.mjs) and takes `common` from here. No
// variable of the environment chooses between the two: every scenario inherits it, and those that load this file would
// read the other one.
import { existsSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { checkPrivateDirectory } from '@architect-os/sandbox/state-journal';
import { gateReportPath } from './tools/test-gate/src/infrastructure/report-paths.ts';
import { join } from 'node:path';

export const report = (name) => gateReportPath(process.env, 'reports/' + name);
// Stryker removes an empty tempDirName on success. Its parent remains part of the admission.
const scratch = join(process.env.TMPDIR, 'stryker');
mkdirSync(scratch, { recursive: true, mode: 0o700 });
checkPrivateDirectory(scratch, lstatSync(process.env.ARCHITECT_OS_RUN_DIR, { bigint: true }).dev);

/** What every run of Stryker has here. */
export const common = {
  tempDirName: scratch,
  coverageAnalysis: 'perTest',
  // One worker. The suite is not built to run in parallel: the workers share one sandbox and the machine (fixed ports of
  // the main.ts, files, PostgreSQL), so with several of them the status of a mutant depended on who collided with whom,
  // and the same commit gave different survivors from one run to the next. A verdict must be reproducible.
  concurrency: 1,
  thresholds: { high: 100, low: 100, break: null },
};

/** The files `test-gate plan` named, unless `--mutate` names others. */
const plan = report('gate-plan.json');

export default {
  ...common,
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
