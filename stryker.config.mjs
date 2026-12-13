// Stryker configuration of the CI gate (docs/design/platform-v3-srt.md §7). Options:
// node_modules/@stryker-mutator/api/dist/src-generated/stryker-core.d.ts; cucumber runner options:
// node_modules/@stryker-mutator/cucumber-runner/dist/src-generated/cucumber-runner-options.d.ts.
// `mutate` comes from reports/gate-plan.json, written by `test-gate plan` (the perimeter of rule 5); a
// `--mutate` on the command line overrides it. The runner reads cucumber.mjs (profile `mutation`, below): every
// feature but features/repository and features/arch runs in the dry run; perTest coverage runs only the tests of a mutant.
import { existsSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { checkPrivateDirectory } from '@architect-os/sandbox/state-journal';
import { gateReportPath } from './tools/test-gate/src/infrastructure/report-paths.ts';
import { join } from 'node:path';
// From the build, as the plugin below: plain Node loads this file, and a source file that imports another by its
// `.js` name resolves only once compiled. The gate builds before it starts the mutation tool (tools/test-gate/gate.sh).
import { literalStrykerPattern } from './tools/test-gate/dist/src/infrastructure/stryker-pattern.js';
import { parseGateConfig } from './tools/test-gate/dist/src/infrastructure/config.js';
import { mutationFeaturesFor } from './cucumber-paths.mjs';

const report = (name) => gateReportPath(process.env, 'reports/' + name);
const PLAN = report('gate-plan.json');
// Stryker removes an empty tempDirName on success. Its parent remains part of the admission.
const scratch = join(process.env.TMPDIR, 'stryker');
mkdirSync(scratch, { recursive: true, mode: 0o700 });
checkPrivateDirectory(scratch, lstatSync(process.env.ARCHITECT_OS_RUN_DIR, { bigint: true }).dev);
const legacyPlan = existsSync(PLAN) ? JSON.parse(readFileSync(PLAN, 'utf8')) : { mutate: [] };
const native = process.env['AOS_NATIVE_MUTATION_LOTS'] === '1';
const inventory = native ? JSON.parse(readFileSync(report('mutation-inventory.json'), 'utf8')) : null;
// The first run is a run of the whole suite on the original code, as a witness of the replay is: it is stopped at the
// same ceiling, `replay.limitMs` of tools/test-gate/gate.json, which the alarm of tools/test-gate/replay-limit.json
// guards as the suite grows (journal, §208).
const gate = parseGateConfig(readFileSync(new URL('./tools/test-gate/gate.json', import.meta.url), 'utf8'));
if ('failure' in gate || gate.replay === undefined)
  throw new Error('tools/test-gate/gate.json : replay.limitMs illisible, la borne du premier run en vient');
const mutate =
  inventory === null
    ? legacyPlan.mutate
    : (inventory.patterns ?? inventory.lots.map(({ file }) => literalStrykerPattern(process.cwd(), file)));

export default {
  testRunner: 'cucumber',
  tempDirName: scratch,
  plugins: [
    '@stryker-mutator/cucumber-runner',
    ...(native ? ['./tools/test-gate/dist/src/infrastructure/stryker-lot-plugin.js'] : []),
  ],
  ignorers: native ? ['gate-native-lots'] : [],
  // The `mutation` profile of cucumber.mjs: the default profile minus features/repository and features/arch; the
  // reasons are written in cucumber.mjs, at the profile.
  // Option `cucumber.profile`: node_modules/@stryker-mutator/cucumber-runner/dist/src-generated/cucumber-runner-options.d.ts.
  cucumber: {
    profile: 'mutation',
    ...(inventory?.patterns === undefined
      ? {}
      : {
          features: mutationFeaturesFor(
            inventory.lots.map(({ file }) => literalStrykerPattern(process.cwd(), file)),
          ),
        }),
  },
  coverageAnalysis: 'perTest',
  // One worker. The suite is not built to run in parallel: the workers share one sandbox and the machine (fixed ports of
  // the main.ts, files, PostgreSQL), so with several of them the status of a mutant depended on who collided with whom,
  // and the same commit gave different survivors from one run to the next. A verdict must be reproducible.
  concurrency: 1,
  // A fuse against a first run that never ends, not a way to manage the duration of the suite. It is set explicitly so
  // that the suite cannot outgrow a default (5 minutes) without anyone deciding: on 18 November 2026, with 2,896
  // scenarios, that default was reached silently (journal §101). A constant is outgrown the same way: at 20 minutes,
  // with 10,061 scenarios, a hosted runner slower than the others reached it on 9 December 2026 (run 48342824438,
  // lane 16). The bound is the ceiling of a whole-suite run, in minutes.
  dryRunTimeoutMinutes: gate.replay.limitMs / 60_000,
  mutate,
  reporters: ['json', 'clear-text', 'progress'],
  jsonReporter: { fileName: report(native ? 'mutation/native.json' : 'mutation/mutation.json') },
  thresholds: { high: 100, low: 100, break: null },
};
