// Stryker configuration of the first run of the gate, `stryker run tools/test-gate/first-run.config.mjs`: one run on the
// original code, which says what scenarios run each mutant. It plays the part of the suite that `test-gate first-run` or
// `hosted-gate first <n>` wrote (tools/test-gate/src/infrastructure/first-run.ts), and the runner answers for no mutant:
// the gate runs each one itself, on its own text (tools/test-gate/src/infrastructure/mutant-judge.ts).
import { readFileSync } from 'node:fs';
import { common, report } from '../../stryker.config.mjs';
// From the build, as the plugin below: plain Node loads this file, and a source file that imports another by its
// `.js` name resolves only once compiled. The gate builds before it starts the mutation tool (tools/test-gate/gate.sh).
import { literalStrykerPattern } from './dist/src/infrastructure/stryker-pattern.js';

const { lots, features, limitMs } = JSON.parse(readFileSync(report('first-run/part.json'), 'utf8'));

export default {
  ...common,
  testRunner: 'gate-first-run',
  plugins: [
    '@stryker-mutator/cucumber-runner',
    './tools/test-gate/dist/src/infrastructure/first-run-plugin.js',
  ],
  ignorers: ['gate-lots'],
  // The `replay` profile of cucumber.mjs has no path: the run plays the scenarios of the part and no other.
  cucumber: { profile: 'replay', features },
  // Three times what a whole job is given to do, or what these scenarios cost when it is more (first-run.ts): a run past
  // it is stopped, and fails.
  dryRunTimeoutMinutes: limitMs / 60_000,
  mutate: lots.map(({ file }) => literalStrykerPattern(process.cwd(), file)),
  // The report alone: the text of the other reporters would call every mutant a survivor, none being run here.
  reporters: ['json'],
  jsonReporter: { fileName: report('first-run/native.json') },
};
