# Plan: `launcher-checkout-compiled`

The plan the operator reads and approves before any work starts. Architect OS laid out this page without a model. Each text the plan quotes is shown as written, in an indented code block, and an invisible character shows as a code.

The requirements, criteria and work items, the goal, how it will be checked, the files and the risks on this page were drafted by the model `anthropic claude-fable-5-2` and reviewed by the model `anthropic claude-opus-5-5`; no model reviewed a text it drafted.

The questions for the scouts and the settings of how the work is carried out, the skills of the target apart, come from the operator's policy file, or the host's defaults where the file sets nothing; no review receipt binds them.

- Plan fingerprint (SHA-256): `8083f7f92cfa9f42f75270739d89eeda9e0966b1430cf377625e5a89e7fbe129`
- Planning run: `run_my7vs5ue_l5psup`

## What will be done

The goal of the change, in the words of the plan.

    Make LAUNCHER_CHECKOUT in packages/sandbox/src/step-admission.ts independent of the depth of the module, so that the source file and the compiled file both give the root of the checkout. Parts and their relations: (1) the anchor: the manifest packages/sandbox/package.json, found with findPackageJSON of node:module exactly as packages/sandbox/src/code-tool.ts::PKG does; it sits at the same place whether the module is loaded from src or from dist/src, which is the force that removes the fault. (2) the constant: LAUNCHER_CHECKOUT becomes the directory two levels above the directory of that manifest; the former three-levels-up expression is deleted; only the initialiser and its import change; no branch, fallback or message for a missing manifest, at most the same narrowing as PKG. (3) the consumer: readStepAdmission keeps its parameters, refusals and codes and still uses the constant to refuse an authority inside the launcher checkout. (4) the independent witness: features/repository/launcher-checkout.feature (exactly one scenario) and features/steps/launcher-checkout.ts, which find the root from the location of the steps file itself, import the module from its source path and from packages/sandbox/dist/src/step-admission.js as written by npm run typecheck, and compare each value with the root; no build, no skip, no substitution of the source for the compiled file. (5) the record: docs/design/journal/485.md, in French. Order of work follows the tickets: TICKET-001 add the two test files and observe the red state; TICKET-002 change the constant and observe green; TICKET-003 replay authority-floor; TICKET-004 write the journal; TICKET-005 audit the diff. Unaffected areas: cucumber.mjs selects features and steps by directory, so it needs no edit; both package.json files and the package exports are untouched because node:module is built in; step-tool.ts and scripts/hosted-build-result.mjs keep the default and already get the root from the source file, so their behaviour is unchanged.

## How it will be checked

How the team will know that the change works.

    AC-001: read the diff of packages/sandbox/src/step-admission.ts next to code-tool.ts::PKG; the initialiser of LAUNCHER_CHECKOUT calls findPackageJSON imported from node:module with the same call form as PKG and resolves the directory two levels above the directory of the manifest found. AC-002: search the changed module for the former expression going up three directories from the module (import.meta.url or dirname with three parent segments feeding the constant) and for process.env, settings reads or marker-file searches; all are absent from the computation of the constant. AC-003: after the change and npm run typecheck, run npm run test:files features/repository/launcher-checkout.feature; the step that imports packages/sandbox/src/step-admission.ts asserts strict equality of LAUNCHER_CHECKOUT with the root and passes. AC-004: in the same run, the step that imports packages/sandbox/dist/src/step-admission.js asserts strict equality with the root and passes; confirm the value is not the path ending in /packages. AC-005: read every changed line of the diff of step-admission.ts; each is in the initialiser of the constant or in an import line; the name LAUNCHER_CHECKOUT, its export form, the signature of readStepAdmission, the refusals and their codes show no changed line. AC-006: read the same diff for the missing-manifest case; no if, try, ?? fallback, throw or message is added, and at most the same narrowing of the findPackageJSON result as PKG appears. AC-007: open features/repository/launcher-checkout.feature and count exactly one Scenario (no Scenario Outline, no second scenario); its steps load the module from the source file and from the compiled file and compare each value with the root of the checkout. AC-008: read features/steps/launcher-checkout.ts; it defines every step of that scenario, derives the root from its own import.meta.url, and neither reads LAUNCHER_CHECKOUT nor packages/sandbox/package.json nor findPackageJSON to obtain the expected root. AC-009: after npm run typecheck, run npm run test:files features/repository/launcher-checkout.feature; the report shows the scenario as played with zero undefined steps; grep the two new files for npm, tsc, exec, spawn, child_process and build calls and find none; if the scenario is not reported or a step is undefined, stop and do not accept, without editing cucumber.mjs or the root package.json. AC-010: temporarily move away packages/sandbox/dist/src/step-admission.js, play the scenario, and observe a failure on the import of that file (module not found), with no build triggered, no skipped or pending status and no use of the source file in its place; then restore with npm run typecheck. AC-011: with only the two new test files on the present code (step-admission.ts not yet changed) and npm run typecheck run, play the scenario; it fails on the compiled-file comparison, the actual value being the directory packages, while the source-file comparison is equal; record this output for the journal. AC-012: apply the change to step-admission.ts, run npm run typecheck again, play the scenario; it passes with both comparisons equal. AC-013: run npm run test:files packages/sandbox/features/authority-floor.feature; zero scenarios fail, including The reader of a receipt takes as its launcher the checkout this package is read from and the scenarios refusing an authority inside the launcher checkout; git diff --name-only does not list that feature file. AC-014: open docs/design/journal/485.md; it exists, its prose is French, and it describes this change (fault, manifest anchor, new scenario, red then green). AC-015: git diff --name-status against the base shows exactly M packages/sandbox/src/step-admission.ts and A features/repository/launcher-checkout.feature, A features/steps/launcher-checkout.ts, A docs/design/journal/485.md, and nothing else. AC-016: in the same list, packages/sandbox/package.json, the root package.json and cucumber.mjs are absent; hence no dependency, no setting and no export change. AC-017: in the same list, packages/sandbox/src/step-tool.ts, scripts/hosted-build-result.mjs, every other module and every user document are absent; the changed lines of step-admission.ts touch no command string and no message string.

## What is required

Each requirement the change must meet. Only what is listed here is part of the change: anything else is out of scope and will not be done.

- `FR-001`

      `packages/sandbox/src/step-admission.ts::LAUNCHER_CHECKOUT` is computed from the manifest of the sandbox package, `packages/sandbox/package.json`, found with findPackageJSON of the module node:module, in the same way as `packages/sandbox/src/code-tool.ts::PKG`. Its value is the directory two levels above the directory that holds this manifest.
- `FR-002`

      The former computation of `LAUNCHER_CHECKOUT`, going up three directories from the module, is removed. No computation of this constant from the depth of the module remains, and no other way to find the root is added.
- `FR-003`

      Loaded from the source file `packages/sandbox/src/step-admission.ts`, the module gives a `LAUNCHER_CHECKOUT` equal to the root of the checkout.
- `FR-004`

      Loaded from the compiled file `packages/sandbox/dist/src/step-admission.js`, the module gives a `LAUNCHER_CHECKOUT` equal to the root of the checkout, not the directory packages. This is the same value as in FR-003.
- `FR-005`

      In `packages/sandbox/src/step-admission.ts`, only the constant and the import it needs change. The name of the constant, the way it is exported, the parameters of `readStepAdmission`, the refusals and their codes stay as they are. `readStepAdmission` still uses the constant to refuse an authority that lies inside the launcher checkout.
- `FR-006`

      A missing manifest of the sandbox package is excluded. The change adds no branch, no fallback and no message for that case, and the computation takes the manifest as present, as `PKG` does.
- `FR-007`

      The file `features/repository/launcher-checkout.feature` is added and holds exactly one scenario. The scenario loads the module from its source file and from its compiled file, and compares each of the two values of `LAUNCHER_CHECKOUT` with the root of the checkout.
- `FR-008`

      The file `features/steps/launcher-checkout.ts` is added and holds the steps of the scenario of FR-007. The step finds the root of the checkout from the location of the steps file itself; it does not take it from `LAUNCHER_CHECKOUT` or from the manifest of the sandbox package.
- `FR-009`

      The scenario of FR-007 uses the compiled file that npm run typecheck writes. It adds no build step of its own. It is selected with its steps by directory through `cucumber.mjs`, which does not change, and it is played alone with npm run test:files followed by its path.
- `FR-010`

      The scenario of FR-007 fails on the present code, where the comparison for the compiled file fails because that file gives the directory packages. It passes after the change of FR-001, with both comparisons equal.
- `FR-011`

      `packages/sandbox/features/authority-floor.feature` does not change. All its scenarios still pass, including the scenario named The reader of a receipt takes as its launcher the checkout this package is read from, and the scenarios that refuse an authority inside the launcher checkout.
- `FR-012`

      The file `docs/design/journal/485.md` is added. It is the journal of this change and is written in French.
- `NFR-001`

      Scope: the change modifies exactly one file, `packages/sandbox/src/step-admission.ts`, and adds exactly three, those of FR-007, FR-008 and FR-012. Measurement: the list of files in the diff of the change equals these four paths.
- `NFR-002`

      No dependency and no setting is added. `packages/sandbox/package.json`, the `package.json` at the root, and `cucumber.mjs` are unchanged, and so are the exports of the package. Measurement: none of these three files appears in the diff of the change.
- `NFR-003`

      No command, message or document for users changes. The other modules are not modified, including the two callers that keep the default, `packages/sandbox/src/step-tool.ts` and `scripts/hosted-build-result.mjs`. Measurement: the diff of the change lists no file outside NFR-001.

## Work items

How the work is split: each item, its size, the items it waits for and the acceptance criteria it covers.

| Work item | Size (story points) | Waits for | Acceptance criteria it covers |
| --- | --- | --- | --- |
| `TICKET-001` | 3 | nothing | `AC-007`, `AC-008`, `AC-009`, `AC-010` and `AC-011` |
| `TICKET-002` | 2 | `TICKET-001` | `AC-001`, `AC-002`, `AC-003`, `AC-004`, `AC-005`, `AC-006` and `AC-012` |
| `TICKET-003` | 1 | `TICKET-002` | `AC-013` |
| `TICKET-004` | 1 | `TICKET-002` | `AC-014` |
| `TICKET-005` | 1 | `TICKET-001`, `TICKET-002`, `TICKET-003` and `TICKET-004` | `AC-015`, `AC-016` and `AC-017` |

## Acceptance criteria (17)

The statements a reviewer checks one by one before the change is accepted, each with the requirements it proves.

- `AC-001` (proves `FR-001`)

      Given the diff of `packages/sandbox/src/step-admission.ts`, when a maintainer reads the initialiser of `LAUNCHER_CHECKOUT`, then it calls findPackageJSON of node:module in the same way as `packages/sandbox/src/code-tool.ts::PKG` and resolves the directory two levels above the directory of the manifest it finds (FR-001).
- `AC-002` (proves `FR-002`)

      Given the same diff, when a maintainer searches the changed module for a computation of this constant, then the former expression that went up three directories from the module is absent, and no environment variable, setting or search by marker file takes its place (FR-002).
- `AC-003` (proves `FR-003`)

      Given the change applied and `npm run typecheck` run, when the new scenario loads the module from `packages/sandbox/src/step-admission.ts`, then the comparison of its `LAUNCHER_CHECKOUT` with the root of the checkout is equal (FR-003).
- `AC-004` (proves `FR-004`)

      Given the change applied and `npm run typecheck` run, when the new scenario loads the module from `packages/sandbox/dist/src/step-admission.js`, then the comparison of its `LAUNCHER_CHECKOUT` with the root of the checkout is equal, and the value is not the directory packages (FR-004).
- `AC-005` (proves `FR-005`)

      Given the diff of `packages/sandbox/src/step-admission.ts`, when a maintainer reads every changed line, then each one belongs to the initialiser of the constant or to its imports, and the name of the constant, its export, the parameters of `readStepAdmission`, the refusals and their codes are identical to the former text (FR-005).
- `AC-006` (proves `FR-006`)

      Given the same diff, when a maintainer looks for the case of a missing manifest, then the change holds no branch, no fallback and no message for it, and at most the same narrowing of the result of findPackageJSON as `PKG` uses (FR-006).
- `AC-007` (proves `FR-007`)

      Given the change applied, when a maintainer opens `features/repository/launcher-checkout.feature`, then it holds exactly one scenario, which loads the module from its source file and from its compiled file and compares each of the two values with the root of the checkout (FR-007).
- `AC-008` (proves `FR-008`)

      Given the change applied, when a maintainer reads `features/steps/launcher-checkout.ts`, then it holds the steps of that scenario, and it finds the root from its own location, without reading `LAUNCHER_CHECKOUT` or the manifest of the sandbox package for that purpose (FR-008).
- `AC-009` (proves `FR-009`)

      Given the change applied and `npm run typecheck` run, when a maintainer runs `npm run test:files features/repository/launcher-checkout.feature`, then the result reported for that file shows the new scenario as played and none of its steps as undefined, and the two new files hold no command and no call that builds. If the scenario is not reported or a step is reported undefined, the change is not accepted, and neither `cucumber.mjs` nor the `package.json` at the root is edited to select it (FR-009).
- `AC-010` (proves `FR-009`)

      Given the compiled file absent from `packages/sandbox/dist/src/step-admission.js`, when the new scenario is played, then it fails on the loading of that file; it does not build, does not skip and does not take the source file in its place (FR-009).
- `AC-011` (proves `FR-010`)

      Given only the two new test files added to the present code and `npm run typecheck` run, when the new scenario is played, then it fails on the comparison for the compiled file, whose value is the directory packages, and the comparison for the source file is equal (FR-010).
- `AC-012` (proves `FR-010`)

      Given the change of `packages/sandbox/src/step-admission.ts` then applied and `npm run typecheck` run again, when the new scenario is played, then it passes with both comparisons equal (FR-010).
- `AC-013` (proves `FR-011`)

      Given the change applied, when a maintainer runs `npm run test:files packages/sandbox/features/authority-floor.feature`, then no scenario fails, including the scenario named The reader of a receipt takes as its launcher the checkout this package is read from and those that refuse an authority inside the launcher checkout, and the diff of the change does not list that file (FR-011).
- `AC-014` (proves `FR-012`)

      Given the change applied, when a maintainer opens `docs/design/journal/485.md`, then the file exists, is written in French and describes this change (FR-012).
- `AC-015` (proves `NFR-001`)

      Given the diff of the change, when a maintainer lists its files, then one file is modified, `packages/sandbox/src/step-admission.ts`, three are added, `features/repository/launcher-checkout.feature`, `features/steps/launcher-checkout.ts` and `docs/design/journal/485.md`, and no other path appears (NFR-001).
- `AC-016` (proves `NFR-002`)

      Given the diff of the change, when a maintainer looks for `packages/sandbox/package.json`, the `package.json` at the root and `cucumber.mjs`, then none of the three appears, so no dependency and no setting is added and the exports of the package are unchanged (NFR-002).
- `AC-017` (proves `NFR-003`)

      Given the diff of the change, when a maintainer looks for `packages/sandbox/src/step-tool.ts`, `scripts/hosted-build-result.mjs`, any other module and any document for users, then none appears, and the changed lines of `packages/sandbox/src/step-admission.ts` alter no command and no message (NFR-003).

## Files that will change

The files the plan expects to change. The plan names each file but not its role: the reviewers judge every change against the acceptance criteria above.

- `packages/sandbox/src/step-admission.ts`
- `features/repository/launcher-checkout.feature`
- `features/steps/launcher-checkout.ts`
- `docs/design/journal/485.md`

## Risks

What could go wrong, in the words of the plan.

- `LAUNCHER_CHECKOUT guards a permission refusal in readStepAdmission; a wrong number of parent levels from the manifest would let an authority inside the checkout pass or refuse a legitimate one. Both new comparisons and authority-floor must be green.`
- `The findPackageJSON call form may differ from PKG (specifier or base argument) and resolve another manifest, for example the root package.json; copy the form of PKG exactly and check the value in both loads.`
- `If the steps file is executed from a compiled or transpiled location rather than features/steps, its own-location root would be wrong; confirm how cucumber.mjs loads steps before fixing the depth, without editing cucumber.mjs.`
- `Importing the .ts source file from a step depends on the loader the test run already uses; if it cannot import TypeScript from packages/sandbox/src the scenario fails for the wrong reason and AC-011 is not shown.`
- `A stale dist from an earlier typecheck can make the compiled comparison pass or fail misleadingly; rerun npm run typecheck after each edit of step-admission.ts as AC-011 and AC-012 require.`
- `The red state of AC-011 can only be observed before the production change; if the order of the tickets is inverted the proof that the scenario fails on the present code is lost.`
- `Path comparison may differ by trailing separator or symlinked worktree path; normalise both sides the same way with resolve only, without weakening the equality to a suffix or contains check.`
- `Removing the old import used only by the former expression may leave or drop an import still used elsewhere in the module; typecheck must pass and AC-005 limits changed lines to the constant and its imports.`
- `The dist-absent check of AC-010 moves a build output; if not restored by npm run typecheck, later scenarios of features/repository that rely on compiled files fail.`

## How the work is carried out

Who builds the change, which checks run on it and who reviews it, followed by the exact settings the host applies.

The change is written by the model `claude-sonnet-5-5` of `anthropic`, with `medium` effort, for at most 120 minutes.

Scouts before the build: none.

Checks after the build, each of which must pass:

- `compile`: runs `node '${launcher}/change-check.mjs' compile`, for at most 32 minutes.
- `scenarios`: runs `node '${launcher}/change-check.mjs' scenarios`, for at most 32 minutes.
- `witness`: runs `node '${launcher}/change-check.mjs' witness`, for at most 32 minutes.

Reviews after the checks:

- `acceptance`: the model `claude-opus-5-5` of `anthropic`, with `medium` effort, for at most 120 minutes.

A review reads the worktree, the change and what the checks printed, and it can change, compile and run a copy of the worktree, with no network. No review can find that a criterion is met when only a person, the network, a database, a sandbox or another machine can show it: the change is then refused.

At most 2 sessions of the same kind run at the same time.

The exact settings:

- `build`:
  - `model`: `claude-sonnet-5-5`
  - `effort`: `medium`
  - `limitSeconds`: 7200
  - `provider`: `anthropic`
- `scouts`: none
- `checks`:
  - item 1:
    - `name`: `compile`
    - `command`: `node '${launcher}/change-check.mjs' compile`
    - `limitSeconds`: 1920
  - item 2:
    - `name`: `scenarios`
    - `command`: `node '${launcher}/change-check.mjs' scenarios`
    - `limitSeconds`: 1920
  - item 3:
    - `name`: `witness`
    - `command`: `node '${launcher}/change-check.mjs' witness`
    - `limitSeconds`: 1920
- `reviews`:
  - item 1:
    - `model`: `claude-opus-5-5`
    - `effort`: `medium`
    - `limitSeconds`: 7200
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
