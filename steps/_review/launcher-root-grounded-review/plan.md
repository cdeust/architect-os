# Plan: `launcher-root-grounded-review`

The plan the operator reads and approves before any work starts. Architect OS laid out this page without a model. Each text the plan quotes is shown as written, in an indented code block, and an invisible character shows as a code.

The requirements, criteria and work items, the goal, how it will be checked, the files and the risks on this page were drafted by the model `anthropic claude-fable-5-2` and reviewed by the model `anthropic claude-opus-5-5`; no model reviewed a text it drafted.

The questions for the scouts and the settings of how the work is carried out, the skills of the target apart, come from the operator's policy file, or the host's defaults where the file sets nothing; no review receipt binds them.

- Plan fingerprint (SHA-256): `2ef32ba2a8c16a37c91763f9429582ab8df06bfa9d0df9c0149025a9ef42614e`
- Planning run: `run_mxxi37l8_h69dg9`

## What will be done

The goal of the change, in the words of the plan.

    Replace the directory count in packages/sandbox/src/step-admission.ts with a derivation anchored on the sandbox manifest, and prove it with one regression scenario in the existing harness. The work has four parts. Part 1, root derivation: call findPackageJSON(import.meta.url) from node:module as code-tool.ts does. If it returns nothing, throw at module load. Otherwise take the directory holding the manifest, go two levels up with path.dirname, and pass the result through fs.realpathSync with no catch, so a failure propagates. Assign the result to the existing module-level constant LAUNCHER_CHECKOUT. The derivation reads only import.meta.url and the file system: no process.cwd, no environment value, no option, no argument, no default. Because the anchor is the manifest and not the module depth, the source reader in src and the emitted reader in dist/src both reach packages/sandbox/package.json and the same repository root. Part 2, containment check: it keeps consuming LAUNCHER_CHECKOUT exactly as before; its logic, refusal codes, exported names and the package export map are not edited. Part 3, regression scenario, parent side: one new scenario file using the same runner and assertion API as the existing Step admission scenarios. The scenario file never imports either reader, statically or dynamically, so the state of the harness module cache does not matter and process.chdir is never called in the harness process. It finds the expected root by walking up from its own file location until a directory contains packages/sandbox/package.json, then resolves that directory with fs.realpathSync. It creates a fresh temporary directory with fs.mkdtempSync under os.tmpdir, resolves it with fs.realpathSync and asserts it is not inside the expected root. It asserts that packages/sandbox/dist/src/step-admission.js exists under the expected root, with no skip branch. It resolves the public ./step-admission specifier to a URL with import.meta.resolve, which resolves through the export map without evaluating the module. Part 4, isolation mechanism that answers the AC-009 finding: the scenario starts one child process with spawnSync from node:child_process, using process.execPath, the forwarded process.execArgv, an inline ES module script and the cwd option set to the outside directory. The child is a new operating-system process with an empty module cache whose working directory is already the outside directory when it starts. So the first evaluation of each reader happens after the working directory is set, whatever the harness cache or thread pool does, and no configuration is edited. The inline script first records process.cwd, then dynamically imports the source reader from the resolved public-export URL, then the emitted reader from the file URL of dist/src/step-admission.js, and prints one JSON line with the recorded cwd and both LAUNCHER_CHECKOUT values. The parent asserts exit status 0, parses the line, and makes two separate strict-equality assertions, each reported value against the expected root. It removes the temporary directory afterwards. No other file is touched: code-tool.ts, manifests, lockfiles, build configuration, workflows, credentials and deployment settings stay as they are.

## How it will be checked

How the team will know that the change works.

    Run the existing sandbox build, then the existing test command, and review the change-set diff. AC-001: the scenario assertion on the source reader value passes. That value is reported by the child, which imported the URL resolved from the public ./step-admission specifier, and it is strictly equal to the physical repository root above packages/sandbox. Review confirms the URL comes from resolving the public specifier, not from a hard-coded src path. The diff of step-admission.ts shows findPackageJSON(import.meta.url) in use and the directory count removed. AC-002: the scenario assertion on the value of the reader in packages/sandbox/dist/src passes against the same expected root. A check that path.basename of the emitted value is not packages confirms it is not the packages directory. AC-003: one-off check, not committed. Create a symbolic link to the checkout in a temporary directory and load each reader through the link with symlink preservation enabled. Each printed LAUNCHER_CHECKOUT equals fs.realpathSync of the checkout and does not contain the link path. Review confirms the value passes through fs.realpathSync. AC-004: a search of the derivation finds 0 uses of process.cwd and 0 relative path resolutions. Running the scenario with the harness started from the repository root and from packages/sandbox gives the same passing values, while the child runs from the outside directory each time. One-off check: run the same child command by hand with cwd set to the repository root and to packages/sandbox; the printed values are identical to those from the outside directory. AC-005: review shows an explicit throw when findPackageJSON returns nothing and a realpathSync call not wrapped in any catch. One-off check, not committed: copy the emitted dist/src tree to a temporary directory with no package.json in any ancestor and import it. The import rejects with the manifest error and yields no namespace. AC-006: review of the derivation finds 0 references to process.cwd, process.env, function parameters, options or default values, and 0 fallback operators or catch blocks around it. LAUNCHER_CHECKOUT is still a module-level constant. AC-007: the diff adds exactly one scenario file and 0 runner, harness, fixture or configuration files. The scenario imports only the test API already used by the existing Step admission scenarios and Node built-ins, including node:child_process. The child script is inline in that file and runs with process.execPath, so no new runner exists. Manifests and lockfile show 0 dependency changes. AC-008: review of the scenario file shows 0 static and 0 dynamic imports of either reader in the harness process. The expected root is computed by the upward walk and passed through fs.realpathSync before the child is spawned, and no value reported by the child is used to compute it. AC-009: the mechanism is confirmed in four ways. First, review shows the only place a reader is imported is the inline child script, and the spawn call passes the cwd option set to the outside directory. Second, review shows the child script records process.cwd in its first statement, before any import expression. Third, the scenario asserts that the cwd reported by the child is strictly equal to the physical path of the outside directory, which proves the directory was set before either reader was evaluated in that fresh process. Fourth, review finds 0 process.chdir calls in the scenario and 0 edited configuration files. The scenario also asserts the outside directory is not inside the expected root. For each reader it asserts the value is not equal to the outside directory and that path.relative from the outside directory to the value starts with the parent segment or is absolute. AC-010: the scenario contains two separate strict-equality assertions, source value against expected root and emitted value against expected root, and both pass. Review finds 0 assertions comparing one reader to the other, in the parent and in the child script. AC-011: temporarily remove packages/sandbox/dist/src/step-admission.js and run the scenario. The runner reports it as failed, not skipped or pending. Review finds 0 skip calls or conditional returns around the existence assertion, and the assertion on child exit status 0 is a second failure path. Rebuild afterwards. AC-012: temporarily restore the pre-change step-admission.ts, run the normal build and the scenario. The emitted-reader assertion fails with a value ending in the packages directory. Reapply the change, rebuild and rerun: both assertions pass. Record both outputs. AC-013: the existing Step admission scenario for an authority inside the launcher checkout passes unedited. The diff shows 0 changes to the containment check and to refusal code literals. If no existing scenario covers this case, run a one-off admission call with an authority path under the expected root and confirm the same refusal code as before. AC-014: run all pre-existing Step admission scenarios. 0 fail, and the diff shows 0 changed lines in pre-existing test files. AC-015: list the sorted exported names of ./step-admission before and after the change and confirm the lists are identical. The diff of packages/sandbox/package.json is empty, so the export map is unchanged. AC-016: the change-set diff shows 0 added dependency entries in any manifest or lockfile, 0 modified build configuration files, and packages/sandbox/src/code-tool.ts is absent from the changed file list. AC-017: the changed file list contains only the two listed files: 0 workflow files, 0 credential or secret files, 0 deployment files.

## What is required

Each requirement the change must meet. Only what is listed here is part of the change: anything else is out of scope and will not be done.

- `FR-001`

      `packages/sandbox/src/step-admission.ts` derives `LAUNCHER_CHECKOUT` from the manifest path returned by `findPackageJSON(import.meta.url)`, as `packages/sandbox/src/code-tool.ts` does. The directory count from the module location is removed.
- `FR-002`

      The value is the absolute physical path, with symbolic links resolved, of the directory two levels above the directory that holds the sandbox manifest. That directory is the repository root above `packages/sandbox`.
- `FR-003`

      The source reader loaded through the public `./step-admission` export and the emitted reader in `packages/sandbox/dist/src` both resolve the manifest `packages/sandbox/package.json` and export the same FR-002 value. Neither exports the `packages` directory.
- `FR-004`

      The calculation never reads the current working directory. The value is identical for every working directory the process starts in or changes to.
- `FR-005`

      When the manifest lookup returns nothing, or the physical path cannot be resolved, loading the module throws an error. No other root is substituted: not the working directory, not an environment value, not a default.
- `FR-006`

      The existing containment check uses the FR-002 value. An authority inside the launcher checkout is still rejected with the refusal code used before the change.
- `FR-007`

      One regression scenario is added to the existing test harness. No new harness, runner or test dependency is created.
- `FR-008`

      The scenario establishes the expected root from the test checkout without importing or calling either reader, and resolves it to its physical path.
- `FR-009`

      The scenario sets the working directory to a directory outside the launcher checkout before either reader is loaded.
- `FR-010`

      The scenario loads the source reader through the public `./step-admission` export and the emitted reader from the output of the normal build. A missing emitted file fails the scenario; it is never skipped.
- `FR-011`

      The scenario makes two separate assertions: each reader's `LAUNCHER_CHECKOUT` is strictly equal to the FR-008 expected root. A reader-to-reader comparison is not a pass condition.
- `NFR-001`

      Admission checks, refusal codes and authorization policy are unchanged. Measurement: the Step admission scenarios that exist before the change run unedited; 0 fail and 0 are edited.
- `NFR-002`

      The public exports of `./step-admission` are unchanged. Measurement: the exported names and the package export map are compared before and after; 0 are added, removed or renamed.
- `NFR-003`

      Only existing Node APIs and the existing build process are used. Measurement: the change-set diff shows 0 dependency entries added and 0 build configuration files modified.
- `NFR-004`

      The root is not configurable. Measurement: review of the change set finds 0 options, arguments or environment variables feeding the calculation.
- `NFR-005`

      Workflows, credentials and deployment settings are unchanged. Measurement: the change-set file list contains 0 workflow, credential or deployment files.

## Work items

How the work is split: each item, its size, the items it waits for and the acceptance criteria it covers.

| Work item | Size (story points) | Waits for | Acceptance criteria it covers |
| --- | --- | --- | --- |
| `TICKET-001` | 3 | nothing | `AC-001`, `AC-002`, `AC-003` and `AC-004` |
| `TICKET-002` | 2 | `TICKET-001` | `AC-005` and `AC-006` |
| `TICKET-003` | 5 | `TICKET-001` | `AC-007`, `AC-008`, `AC-009`, `AC-010`, `AC-011` and `AC-012` |
| `TICKET-004` | 2 | `TICKET-001` | `AC-013`, `AC-014` and `AC-015` |
| `TICKET-005` | 1 | `TICKET-001`, `TICKET-002`, `TICKET-003` and `TICKET-004` | `AC-016` and `AC-017` |

## Acceptance criteria (17)

The statements a reviewer checks one by one before the change is accepted, each with the requirements it proves.

- `AC-001` (proves `FR-001` and `FR-002`)

      Given the source reader loaded through the public `./step-admission` export, when `LAUNCHER_CHECKOUT` is read, then it is the absolute path of the repository root above `packages/sandbox`, derived from the manifest found by `findPackageJSON(import.meta.url)` with no directory count (FR-001, FR-002).
- `AC-002` (proves `FR-003`)

      Given the reader emitted by the normal build into `packages/sandbox/dist/src`, when its value is read, then it is the same repository root and not the `packages` directory (FR-003).
- `AC-003` (proves `FR-002`)

      Given a checkout reached through a symbolic link, when either reader is loaded, then its value is the physical path with links resolved (FR-002).
- `AC-004` (proves `FR-004`)

      Given any working directory the process starts in or changes to, when either reader is loaded, then its value is the same (FR-004).
- `AC-005` (proves `FR-005`)

      Given a manifest lookup that returns nothing, or a physical path that cannot be resolved, when the module is loaded, then loading throws an error and nothing is exported (FR-005).
- `AC-006` (proves `FR-005` and `NFR-004`)

      Given a root that cannot be derived, when the module is loaded, then no working directory, environment value or default replaces it, and no option, argument or environment variable feeds the calculation (FR-005, NFR-004).
- `AC-007` (proves `FR-007` and `NFR-003`)

      Given the existing test harness, when the regression scenario is added, then no new harness, runner or test dependency exists (FR-007, NFR-003).
- `AC-008` (proves `FR-008`)

      Given the test checkout, when the scenario establishes the expected root, then neither reader is imported or called and the root is resolved to its physical path (FR-008).
- `AC-009` (proves `FR-004` and `FR-009`)

      Given a working directory outside the launcher checkout, set before either reader is loaded, when both readers are loaded, then neither value equals nor lies under that directory (FR-004, FR-009).
- `AC-010` (proves `FR-003`, `FR-010` and `FR-011`)

      Given the source reader loaded through the public export and the emitted reader loaded from the normal build output, when the scenario asserts, then two separate assertions pass, each reader's `LAUNCHER_CHECKOUT` strictly equal to the expected root, and no reader-to-reader comparison is a pass condition (FR-003, FR-010, FR-011).
- `AC-011` (proves `FR-010`)

      Given the emitted file is missing, when the scenario runs, then it fails and is never skipped (FR-010).
- `AC-012` (proves `FR-003` and `FR-011`)

      Given the regression scenario, when it runs against the directory-count code from before the change, then the emitted-reader assertion fails, and when it runs against the changed code, both assertions pass (FR-003, FR-011).
- `AC-013` (proves `FR-006`)

      Given an authority inside the launcher checkout, when admission runs, then it is rejected with the refusal code used before the change (FR-006).
- `AC-014` (proves `NFR-001`)

      Given the Step admission scenarios that exist before the change, when they run unedited, then 0 fail (NFR-001).
- `AC-015` (proves `NFR-002`)

      Given the exported names of `./step-admission` and the package export map, when they are compared before and after the change, then 0 are added, removed or renamed (NFR-002).
- `AC-016` (proves `NFR-003`)

      Given the change-set diff, when it is reviewed, then it shows 0 dependency entries added, 0 build configuration files modified and `code-tool.ts` unedited (NFR-003).
- `AC-017` (proves `NFR-005`)

      Given the change-set file list, when it is reviewed, then it contains 0 workflow, credential or deployment files (NFR-005).

## Files that will change

The files the plan expects to change. The plan names each file but not its role: the reviewers judge every change against the acceptance criteria above.

- `packages/sandbox/src/step-admission.ts`
- `packages/sandbox/test/step-admission-launcher-checkout.test.ts`

## Risks

What could go wrong, in the words of the plan.

- `Define does not state the test directory or file-name pattern of the existing harness. The listed test path is provisional and must match the existing runner glob without any configuration edit.`
- `Define does not state how the harness loads TypeScript. If the runner transforms it itself and not through Node flags, forwarding process.execArgv will not let the child load the source reader. No configuration edit is allowed: the step stops and reports.`
- `If the existing runner does not support import.meta.resolve, the parent cannot resolve the public export without evaluating it. The child must then resolve the specifier itself from a parent URL inside the checkout.`
- `Forwarded process.execArgv may carry runner flags that change the child's behaviour or add output. The parent must parse only the one JSON line and fail clearly on anything else.`
- `If the build emits or copies a package.json into packages/sandbox/dist, findPackageJSON finds it first and the emitted reader resolves a wrong root. Confirm no nested manifest exists in dist.`
- `If the existing test command does not run the normal build first, the scenario fails on a clean checkout by design. Workflows may not be changed, so the operator must confirm the order.`
- `If the temporary directory variable points inside the checkout, the outside-directory assertion fails. This is a correct failure, but it would look like a defect in the fix.`
- `Starting a child process is slower than an in-process import. A short default timeout in the existing runner could fail the scenario on a loaded machine.`
- `findPackageJSON exists only in recent Node versions. code-tool.ts already relies on it, but an older runtime loading step-admission would now fail at load.`
- `Applying realpath after going two levels up differs from applying it before when packages/sandbox is itself a symbolic link. The plan follows the literal FR-002 order.`
- `Outside the monorepo layout, two levels above the manifest is not a launcher checkout, so the containment check would guard an unrelated directory or loading would throw.`
- `The emitted reader's root moves from the packages directory to the repository root. Consumers of dist will see more authorities rejected: intended, but a visible behaviour change.`
- `Throwing at module load makes every consumer of the public ./step-admission export fail to import when the manifest cannot be found, instead of failing at admission time.`
- `The AC-012 pre-change run and the AC-011 file removal are temporary manipulations. Committing either state by mistake would break the build output or revert the fix.`

## How the work is carried out

Who builds the change, which checks run on it and who reviews it, followed by the exact settings the host applies.

The change is written by the model `claude-sonnet-5-5` of `anthropic`, with `medium` effort, for at most 15 minutes.

Scouts before the build: none.

Checks after the build: none.

Reviews after the checks:

- `acceptance`: the model `claude-opus-5-5` of `anthropic`, with `medium` effort, for at most 10 minutes.

At most 2 sessions of the same kind run at the same time.

The exact settings:

- `build`:
  - `model`: `claude-sonnet-5-5`
  - `effort`: `medium`
  - `limitSeconds`: 900
  - `provider`: `anthropic`
- `scouts`: none
- `checks`: none
- `reviews`:
  - item 1:
    - `model`: `claude-opus-5-5`
    - `effort`: `medium`
    - `limitSeconds`: 600
    - `name`: `acceptance`
    - `provider`: `anthropic`
- `parallel`: 2

## Questions answered before building

Each question a scout answers from the code before the build starts, without changing anything.

None stated in the plan.

## Independent review of this plan

Which model drafted the specification and the plan's own text, and which other model reviewed each of them, as the receipt of their review records it.

- The requirements, criteria and work items were drafted by `anthropic claude-fable-5-2` and reviewed by `anthropic claude-opus-5-5`: clear, no finding left open.
- The goal, how it will be checked, the files and the risks were drafted by `anthropic claude-fable-5-2` and reviewed by `anthropic claude-opus-5-5`: clear, no finding left open.

## Words used on this page

- **Requirement**: Something the change must do. Its label starts with FR for a feature, or with NFR for a quality such as speed, safety or reliability.
- **Acceptance criteria**: Statements that are each either true or false once the work is done. Their labels start with AC.
- **Work item**: A part of the work with its own label, which starts with TICKET, its size and its acceptance criteria.
- **Story points**: The relative size of a work item, not a number of hours.
- **Scout**: A model session that reads the code and answers one question before the build. It changes nothing.
- **Build**: The model session that writes the change, inside an isolated copy of the repository.
- **Check**: A command the host runs on the changed code, such as the tests. It passes or it fails.
- **Review**: A model session, other than the one that built the change, that reads it and judges each acceptance criterion.
- **Effort**: How much reasoning a model session may spend, from low to max.
- **Host**: The Architect OS program that runs on the operator's machine, starts every session and commits the result. No model can change what it does.
- **Fingerprint**: A SHA-256 digest of the data this page was laid out from. Changing a single character of that data changes the fingerprint, so the fingerprint proves which data the page shows.
- **Planning run**: The label of the planning session that produced the specification.
- **Exact settings**: The same choices written field by field, as the host reads them. A field named limitSeconds is a time limit in seconds.
