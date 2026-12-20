# Plan: `launcher-root-from-package`

The plan the operator reads and approves before any work starts. Architect OS laid out this page without a model. Each text the plan quotes is shown as written, in an indented code block, and an invisible character shows as a code.

The requirements, criteria and work items, the goal, how it will be checked, the files and the risks on this page were drafted by the model `anthropic claude-fable-5-2` and reviewed by the model `anthropic claude-opus-5-5`; no model reviewed a text it drafted.

The questions for the scouts and the settings of how the work is carried out, the skills of the target apart, come from the operator's policy file, or the host's defaults where the file sets nothing; no review receipt binds them.

- Plan fingerprint (SHA-256): `ff1b9e8b9b55c40ccf0783167bacb6eebb13137883ccbb599059fce14ecf6b65`
- Planning run: `run_mxwfwlqd_f8vha2`

## What will be done

The goal of the change, in the words of the plan.

    Make both Step admission readers export the same physical launcher checkout root by anchoring the calculation on the sandbox package manifest, and guard it with one regression scenario. The work has three parts. Part 1, the derivation in packages/sandbox/src/step-admission.ts: call findPackageJSON(import.meta.url) as packages/sandbox/src/code-tool.ts does; if it returns nothing, throw at module top level before any export; otherwise take the manifest's directory (the sandbox package), then its parent (the packages directory), then that directory's parent, and pass the result through realpathSync to get an absolute path with symbolic links resolved. The anchor is the manifest, which sits at the same place for the source module and for the module emitted in packages/sandbox/dist/src, so the two readers can no longer differ; nothing counts directories from the module, and nothing reads the working directory, an environment variable or an option. Part 2, an independent oracle in the test harness: the expected root is the nearest ancestor of the test module's own directory that holds a .git entry, passed through realpathSync, computed with no call to either reader. Part 3, two loaders in the same scenario: each starts a child Node process whose working directory is a fresh temporary directory outside the expected root, one importing the source reader through the public ./step-admission export (specifier resolved from the test module, child started with the harness's own exec arguments), the other importing the emitted packages/sandbox/dist/src/step-admission.js after an assertion that the file exists. The scenario then makes two strict-equality assertions, one per reader, against the oracle. Order of work: write the scenario first and see the emitted-reader comparison fail on the directory-count derivation, then change the derivation and see both pass. Admission checks, refusal codes, export lists, authorization policy, package manifests, build configuration and existing test assertions are left untouched.

## How it will be checked

How the team will know that the change works.

    All checks use the sandbox package's normal build and its existing test command; base means the commit before this step. AC-001: the scenario imports the source reader through the public ./step-admission export in a child process and assert.strictEqual(sourceValue, expectedRoot) passes. AC-002: the scenario imports packages/sandbox/dist/src/step-admission.js in a child process, assert.strictEqual(emittedValue, expectedRoot) passes, and emittedValue is not equal to path.join(expectedRoot, 'packages'). AC-003: expectedRoot is the output of realpathSync and is asserted absolute with path.isAbsolute; the reader values are compared as returned, with no normalisation or realpath applied on the reader side, so a reader that returns an unresolved or relative path fails the strict comparison; a reviewer confirms no such normalisation is in the scenario. AC-004: in the diff of packages/sandbox/src/step-admission.ts the derivation calls findPackageJSON(import.meta.url) imported from node:module, and a search of the file finds no fileURLToPath(import.meta.url), import.meta.dirname or '..' chain that starts from the module location feeding LAUNCHER_CHECKOUT; the only upward steps start from the manifest path. AC-005: each child process is started with cwd set to a directory created by mkdtemp under os.tmpdir(); the scenario asserts that path.relative(expectedRoot, realpath of that cwd) starts with '..' or is absolute, and both strict comparisons pass from there. AC-006: a search of the changed lines of step-admission.ts finds no process.cwd, process.env, option parameter or setter involved in LAUNCHER_CHECKOUT, and the constant stays a module-level const with no way to override it. AC-007: a reviewer confirms in the diff that an undefined result of findPackageJSON leads to a throw at module top level placed before LAUNCHER_CHECKOUT is defined, with no ??, ||, default value, or catch that substitutes another directory; because a top-level throw rejects the import, no namespace and no export is produced. AC-008: a reviewer confirms that expectedRoot is computed from the test module's own location (nearest ancestor holding a .git entry, then realpathSync), that the computation appears before either reader is loaded and uses no reader value, and that the scenario asserts expectedRoot contains packages/sandbox/package.json. AC-009: after the normal build, the scenario output shows two child loads, one of the source reader and one of the emitted JavaScript, both with the outside working directory of AC-005, and the scenario passes. AC-010: rename or remove packages/sandbox/dist/src/step-admission.js, run the scenario and observe it reported as failed, not skipped or pending; a reviewer confirms the existence check is an assertion and that no skip, todo or conditional return guards it; rebuild afterwards. AC-011: the scenario contains exactly two assert.strictEqual calls on LAUNCHER_CHECKOUT, one with sourceValue and one with emittedValue, each against expectedRoot, and no assertion compares sourceValue with emittedValue in place of either; temporarily making the oracle return a different directory makes both comparisons fail although the readers agree. AC-012: with the scenario added and step-admission.ts still at base, build and run: the emitted-reader comparison fails and reports the packages directory while the source comparison passes; apply the derivation change, rebuild and run: both comparisons pass. AC-013: run the whole existing sandbox test suite and see it pass; git diff --numstat base shows zero deleted lines in every test file, so no existing assertion is edited; the existing test that submits an authority inside the launcher checkout still passes with its unchanged expected refusal code. AC-014: compare Object.keys of the imported module namespace, sorted, at base and after the change, for the source reader and for the emitted reader; the lists are identical, and the diff adds or removes no export statement. AC-015: git diff --name-only base lists no package.json, no lockfile, no tsconfig file and no build configuration file. AC-016: git diff --name-only base lists only packages/sandbox/src/step-admission.ts and the one test file holding the scenario; nothing under a workflow directory, no credential or environment file, no deployment file; within step-admission.ts the changed lines are limited to the import of findPackageJSON and the LAUNCHER_CHECKOUT derivation.

## What is required

Each requirement the change must meet. Only what is listed here is part of the change: anything else is out of scope and will not be done.

- `FR-001`

      `packages/sandbox/src/step-admission.ts` locates the sandbox package manifest with `findPackageJSON(import.meta.url)`, the convention of `packages/sandbox/src/code-tool.ts`, and derives `LAUNCHER_CHECKOUT` from that manifest's location. No derivation counts directories from the module location.
- `FR-002`

      `LAUNCHER_CHECKOUT` is the physical root of the launcher checkout: the parent of the `packages` directory that holds the sandbox package, as an absolute path with symbolic links resolved.
- `FR-003`

      The source reader, loaded through the public `./step-admission` export, and the emitted reader in `packages/sandbox/dist/src` export the same FR-002 value. The emitted reader no longer exports the `packages` directory.
- `FR-004`

      The value does not depend on the current working directory. The derivation reads no working directory, environment variable or configuration option; there is no configurable root.
- `FR-005`

      When the manifest cannot be resolved, module load stops with an error. No working directory or other directory is substituted.
- `FR-006`

      The existing test harness gains one regression scenario. It establishes the expected root from the test checkout, as a physical path, without using either reader's output.
- `FR-007`

      The scenario runs from a working directory outside the launcher checkout and loads both the source reader and the JavaScript emitted by the normal build. A missing emitted reader fails the scenario; it is not skipped.
- `FR-008`

      The scenario makes two strict-equality comparisons, one per reader, each of the exported `LAUNCHER_CHECKOUT` against the expected root. A comparison between the two readers does not replace either one.
- `FR-009`

      Admission checks, refusal codes, public exports and authorization policy are unchanged. An authority inside the launcher checkout is still rejected. Existing sandbox test assertions are not edited.
- `NFR-001`

      The change uses only existing Node APIs and the existing build process, and adds no dependency. Measurement: the diff shows no change to dependency lists in any package manifest and no change to build configuration.
- `NFR-002`

      The change stays low in scope. Measurement: the diff touches only the checkout calculation and its regression scenario, and no workflow, credential or deployment file.

## Work items

How the work is split: each item, its size, the items it waits for and the acceptance criteria it covers.

| Work item | Size (story points) | Waits for | Acceptance criteria it covers |
| --- | --- | --- | --- |
| `TICKET-001` | 3 | nothing | `AC-004`, `AC-006` and `AC-007` |
| `TICKET-002` | 5 | nothing | `AC-008`, `AC-009` and `AC-010` |
| `TICKET-003` | 2 | `TICKET-001` and `TICKET-002` | `AC-001`, `AC-002`, `AC-003`, `AC-005`, `AC-011` and `AC-012` |
| `TICKET-004` | 1 | `TICKET-001` and `TICKET-003` | `AC-013`, `AC-014`, `AC-015` and `AC-016` |

## Acceptance criteria (16)

The statements a reviewer checks one by one before the change is accepted, each with the requirements it proves.

- `AC-001` (proves `FR-001` and `FR-002`)

      Given the source reader loaded through the public `./step-admission` export, when `LAUNCHER_CHECKOUT` is read, then it strictly equals the expected root (FR-001, FR-002).
- `AC-002` (proves `FR-003`)

      Given the emitted reader in `packages/sandbox/dist/src`, when `LAUNCHER_CHECKOUT` is read, then it strictly equals the expected root and is not the `packages` directory (FR-003).
- `AC-003` (proves `FR-002`)

      Given either reader, when its value is compared strictly with the physical expected root, then it matches as an absolute path with symbolic links resolved, and an unresolved path fails (FR-002).
- `AC-004` (proves `FR-001`)

      Given the diff of `packages/sandbox/src/step-admission.ts`, when a reviewer inspects it, then the derivation uses `findPackageJSON(import.meta.url)` and nothing counts directories from the module location (FR-001).
- `AC-005` (proves `FR-004`)

      Given a process whose working directory is outside the launcher checkout, when either reader is loaded, then its value strictly equals the expected root (FR-004).
- `AC-006` (proves `FR-004`)

      Given the diff, when a reviewer inspects the derivation, then it reads no working directory, environment variable or configuration option, and no configurable root exists (FR-004).
- `AC-007` (proves `FR-005`)

      Given a manifest that cannot be resolved, when the module is loaded, then load stops with an error, nothing is exported, and the diff shows no fallback branch (FR-005).
- `AC-008` (proves `FR-006`)

      Given the existing test harness, when the regression scenario runs, then it establishes the expected root from the test checkout as a physical path without reading either reader's output (FR-006).
- `AC-009` (proves `FR-007`)

      Given the normal build has run, when the scenario runs, then it loads the source reader and the emitted JavaScript from a working directory outside the launcher checkout (FR-007).
- `AC-010` (proves `FR-007`)

      Given a missing emitted reader, when the scenario runs, then it fails and is not skipped (FR-007).
- `AC-011` (proves `FR-008`)

      Given both loaded values, when the scenario asserts, then it makes two strict-equality comparisons, one per reader, against the expected root, and readers that agree with each other but differ from that root fail (FR-008).
- `AC-012` (proves `FR-003` and `FR-008`)

      Given the scenario, when it runs on the directory-count derivation, then the emitted-reader comparison fails, and when it runs after the change, then both comparisons pass (FR-003, FR-008).
- `AC-013` (proves `FR-009`)

      Given the change, when the existing sandbox tests run with no assertion edited, then they pass and an authority inside the launcher checkout is rejected with the same refusal code (FR-009).
- `AC-014` (proves `FR-009`)

      Given the reader before and after the change, when a maintainer compares its export lists, then they are identical (FR-009).
- `AC-015` (proves `NFR-001`)

      Given the diff, when a reviewer inspects it, then no dependency list in any package manifest and no build configuration is changed (NFR-001).
- `AC-016` (proves `NFR-002`)

      Given the diff, when a reviewer inspects it, then it touches only the checkout calculation and its regression scenario, and no workflow, credential or deployment file (NFR-002).

## Files that will change

The files the plan expects to change. The plan names each file but not its role: the reviewers judge every change against the acceptance criteria above.

- `packages/sandbox/src/step-admission.ts`
- `packages/sandbox/test/step-admission.test.ts`

## Risks

What could go wrong, in the words of the plan.

- `The Define does not name the test harness file. packages/sandbox/test/step-admission.test.ts is the planner's expectation, not a confirmed path; confirm it against the existing harness before editing, and put the scenario where the harness really collects tests.`
- `step-admission is a public export. The emitted reader's value moves from the packages directory to the checkout root, so authorities under the root but outside packages are now rejected by it too. This is the intended fix, but consumers of the old emitted value see a change.`
- `findPackageJSON returns the nearest manifest. If a package.json is ever emitted or added under packages/sandbox/src or packages/sandbox/dist, the root shifts by a level for that reader; only the regression scenario would catch it.`
- `findPackageJSON exists only in recent Node releases. code-tool.ts already depends on it, but a runtime older than that floor now fails at load of step-admission as well.`
- `AC-007 has no automated check because FR-006 allows one regression scenario only; the unresolved-manifest stop is verified by diff review, so a later edit could add a fallback without a test failing.`
- `The child process that loads the TypeScript source reader needs the same loader or exec arguments as the harness. If they are not passed on, the source load fails for a reason unrelated to the checkout value.`
- `The scenario depends on build output. A stale packages/sandbox/dist from before the change fails the emitted comparison, and a run without a prior build fails by design; the test order in CI must build first.`
- `The oracle uses the nearest .git entry above the test file. A checkout exported without it makes the scenario fail, and a test file compiled or copied outside the checkout would find a different root or none.`
- `If the temporary directory setting points inside the checkout, the working directory is not outside it; the scenario must assert this and fail rather than run a weaker check.`
- `Physical path forms can differ by platform (drive letter case, short names). The reader and the oracle must use the same realpath function, or strict equality fails on such platforms for a reason other than the defect.`
- `If no existing sandbox test covers an authority inside the launcher checkout, AC-013 cannot be shown by the unchanged suite alone; report this gap instead of editing existing assertions.`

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
