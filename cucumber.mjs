// Cucumber configuration. Options: node_modules/@cucumber/cucumber/lib/configuration/types.d.ts.
// tsx refuses to be a --loader (node_modules/tsx/dist/register-*.mjs), so it is registered here with its documented
// ESM API (node_modules/tsx/package.json exports './esm/api'); cucumber imports the support code after this file.
// tsx reads TSX_TSCONFIG_PATH: features/tsconfig.json carries, from tsconfig.base.json, the `paths` that map every
// `@architect-os/<package>[/<subpath>]` a workspace exports to its source in this tree. Without one, Node resolves the
// specifier through node_modules, which in the copy of the mutation tool is a link to the checkout: the scenario would
// load a second, unmutated instance of the module (features/descriptive/workspace-specifiers.feature; journal, §172).
import { gateReportPath } from './tools/test-gate/src/infrastructure/report-paths.ts';
import { register } from 'tsx/esm/api';
import { COMPONENTS, mutationPaths } from './cucumber-paths.mjs';

process.env['TSX_TSCONFIG_PATH'] ??= new URL('./features/tsconfig.json', import.meta.url).pathname;
register();

const config = {
  paths: ['features/**/*.feature', ...COMPONENTS.map((c) => `${c}/features/**/*.feature`)],
  import: [
    'features/support/**/*.ts',
    'features/steps/**/*.ts',
    ...COMPONENTS.map((c) => `${c}/features/steps/**/*.ts`),
  ],
  retry: 0,
  strict: true,
};

// Preflight loads this module even for the runs of a mutant. Resolve a report only when Cucumber
// selects the profile that writes it, so a mutant cannot invalidate selection of its own witness.
function withReport(options, report) {
  return {
    ...config,
    ...options,
    get format() {
      return ['message:' + gateReportPath(process.env, report), 'progress'];
    },
  };
}

export default withReport({}, 'reports/cucumber.ndjson');

// The gate-macos job (docs/design/platform-v3-srt.md §7) runs features/sandbox only: `cucumber-js --profile macos`.
// A scope by path, not a filter: tools/test-gate/gate.json scopes the static count of the job identically.
export const macos = withReport({ paths: ['features/sandbox/**/*.feature'] }, 'reports/cucumber.ndjson');

// The mutation profile is the part of the suite that judges a mutant: the gate lists its scenarios for the first run and
// for each mutant (tools/test-gate/src/infrastructure/gate-plan.ts), and a run of Stryker by hand plays it whole
// (stryker.config.mjs: cucumber.profile). It is a scope by area, and the
// two areas features/repository and features/arch are outside it as wholes. This comment is the one place that says
// why; every other file points here. The first run plays the scenarios in a copy of the tree with instrumented,
// unformatted sources. A feature that executes no production line in process can kill no mutant.
// - features/repository: two scenarios, each run in a child process (features/steps/repository.ts). The format check
//   (`prettier --check .`) fails on the copy by design: the instrumented sources are unformatted. The typecheck
//   (`tsc -b`) is not shown to fail on the copy; it kills no mutant because it executes no production line in process.
// - features/repository/launcher-target: `plan feature-request` from its entry in a child process, on the committed
//   target of this checkout, which only a git checkout holds; the copy has none, and the child executes no production
//   line in process (journal §286).
// - features/repository/intent-delivery: child processes run the compiled Git entry and the publisher shell. The
//   mutation copy has no compiled entry and neither process exercises a mutant in the Cucumber process (§354).
// - features/repository/hosted-target, target-environment, target-templates, hosted-passes-target and upstream-worktree: child
//   processes run the scripts of a hosted job beside a launcher whose commit they ask Git; the copy is no checkout, and the children
//   execute no production line in process. packages/sandbox/features/hosted-target.feature and
//   delivery-target-upstream.feature judge the decisions in process (journal §510).
// - features/repository/target-check-player: the command builds the sandbox of a check from its own process, whose canary
//   is a file of this package. In the copy that file is in the folder of the run, which the profile `checker` hides, so
//   srt cannot run it. What the player answers is judged in both by features/sandbox/checker.feature (journal §506).
// - features/arch/guard: dependency-cruiser in a child process on zz-fixture-* files it writes into the tree; no
//   production line in process. Workers that collide on those files made it fail: the configuration runs one worker
//   (stryker.config.mjs), and the collision is what happened when it ran several and would happen again if raised.
// - features/arch/architecture-diagram, overview-diagram, explanation-diagrams, playbook-diagram, hero-diagram and
//   diagram-model: read
//   the files of docs/diagrams/architecture/, the roadmap, the files of the tree their literal checks name, the views,
//   and the synthetic model of features/fixtures/diagram-model/, and call functions of features/support, which is not
//   production code; no production line in process.
// - features/arch/closed-git-environment-text: reads the text of three production files that Stryker instruments, so on
//   the copy it would judge another text; no production line in process.
// - features/arch/no-container-command: reads the text of the files git tracks or would track, outside Markdown, any
//   directory named results and the records of the steps, production sources included, so the same holds on the copy;
//   no production line in process.
// - features/arch/child-input: reads the calls of every TypeScript and JavaScript file git tracks or would track,
//   production sources included, which on the copy would be instrumented; no production line in process.
// - features/arch/isolation-diagram: reads six profile files and the views, and calls one production function, the
//   loader of the profiles, which the mutation judges elsewhere (packages/sandbox/features/profile.feature). It also
//   starts the two commands that write the views, in child processes. It is outside only because its area is.
// - features/arch/view-links: reads the Markdown git tracks and the views; no production line in process.
// - features/arch/runtime-entry: starts the shell entry `aos` as a host process, from a copy of the launcher whose
//   sources would be the instrumented ones on the copy; a child process executes no production line in process. The
//   decisions of the admission are judged in process by tools/runtime/features. It also reads the import specifiers of
//   tools/runtime/src as text, which on the copy would be another text.
// - features/arch/workflow-programs-entry: starts the programs of the merge chain with plain Node, as the workflow does,
//   from a copy of the files their jobs check out; a child process executes no production line in process. The decisions
//   are judged in process by tools/workflow-programs/features. It also reads the sources of that tool as text (§407).
// - features/arch/host-words: the type checker of TypeScript reads the production sources of every component and the
//   fixtures that import the contracts; on the copy those sources are instrumented (`any` from the counters of the tool),
//   so it would judge another text, and it executes no production line in process (journal §287).
// Both areas stay in the default profile (`npm test`, and the counted run of the gate's Linux job); the mutation
// profile lists the other four root areas, and the components' features.
// A scope by path, like `macos`: `features/**` is spelled as the root areas other than repository and arch;
// features/descriptive/cucumber-profiles.feature checks that no area is forgotten.
export const mutation = withReport({ paths: mutationPaths }, 'reports/mutation/cucumber.ndjson');

// The replay profile is the one of every run whose scenarios the gate names itself, as `<feature>:<line>`: the first run
// (tools/test-gate/first-run.config.mjs) and those of one mutant (tools/test-gate/src/infrastructure/replay.ts). A run of
// a mutant writes its report itself, and refuses a profile that has a format (replay-cucumber.ts). Cucumber adds the
// paths and formats it is given to those of the profile (lib/configuration/merge_configurations.js: ADDITIVE_ARRAYS), so
// this profile has none: with the default ones, a replay would run the whole suite and overwrite reports/cucumber.ndjson.
export const replay = { import: config.import, retry: 0, strict: true };

// The files profile is used only by `npm run test:files` (scripts/test-files.mjs), which gives Cucumber the
// files to run. It has no paths for the same reason as `replay` (the paths of the command line add to those of a
// profile, so `cucumber-js <file>` under the default profile runs the whole suite) and no format: the script sets
// the one format of every run itself (progress on stdout, no file, no publication) and never reads the profile's, so
// no report is written whatever this profile says: reports/cucumber.ndjson stays as it was. The script refuses zero
// paths, and never hands an argument to Cucumber as typed: it resolves each one to its scenarios first and lets only
// those run.
export const files = { import: config.import, retry: 0, strict: true };

// The live profile is a command of the owner, `npm run broker:live`, never the gate nor `npm test`: its one scenario
// spends on the real upstream with the owner's test key (T-04R), and gate.yml holds no secret (platform-v3-srt.md §7).
// modules/broker/live is outside every path above, so no other profile counts it.
export const live = {
  ...config,
  paths: ['modules/broker/live/**/*.feature'],
  import: [...config.import, 'modules/broker/live/steps/**/*.ts'],
  format: ['progress'],
};
