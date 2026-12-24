# Plan: `compiled-reader-root`

The plan the operator reads and approves before any work starts. Architect OS laid out this page without a model. Each text the plan quotes is shown as written, in an indented code block, and an invisible character shows as a code.

The requirements, criteria and work items, the goal, how it will be checked, the files and the risks on this page were drafted by the model `anthropic claude-fable-5-2` and reviewed by the model `anthropic claude-opus-5-5`; no model reviewed a text it drafted.

The questions for the scouts and the settings of how the work is carried out, the skills of the target apart, come from the operator's policy file, or the host's defaults where the file sets nothing; no review receipt binds them.

- Plan fingerprint (SHA-256): `02f1ec94f4c714263ed61321ff7528589029e40b3f9fb8ff3023762487118537`
- Planning run: `run_my216tsd_czm1uz`

## What will be done

The goal of the change, in the words of the plan.

    Make the manifest of the sandbox package the single anchor of LAUNCHER_CHECKOUT, so that the source file and the compiled file of the reader give the same checkout root. The work has four parts, done in ticket order. Part 1, the proof (TICKET-001, TICKET-002): add features/repository/launcher-checkout.feature with exactly one scenario and features/steps/launcher-checkout.ts with its steps. The steps find the expected root from their own location, two levels above features/steps, independently of the sandbox module and its manifest. They import packages/sandbox/src/step-admission.ts and packages/sandbox/dist/src/step-admission.js each by a file URL built from its path, and compare each LAUNCHER_CHECKOUT with the root in its own assertion, whose message names the loaded file. They contain no build call, existence check, try or skip, because the compiled file is the one npm run typecheck writes before the features/repository scenarios run. The proof run is played red on the base code. Part 2, the constant (TICKET-003): in packages/sandbox/src/step-admission.ts, replace the three-directories-up computation with the directory two levels above the one holding packages/sandbox/package.json, found with findPackageJSON of node:module in the same call form as packages/sandbox/src/code-tool.ts::PKG. Only the import lines and the declaration change; the name, export and string type stay; readStepAdmission is untouched; a missing manifest is handled exactly as PKG handles it (FR-007). Then the proof run is played green and the authority-floor scenarios are replayed (TICKET-004). Part 3, the journal (TICKET-005): add docs/design/journal/448.md in French. Part 4, the scope check (TICKET-006): the diff holds exactly these four paths. Unaffected: packages/sandbox/package.json, authority-floor.feature, repository.feature and cucumber.mjs, since the new scenario and steps are selected by directory and the refusal logic only reads the constant.

## How it will be checked

How the team will know that the change works.

    AC-001: read the declaration of LAUNCHER_CHECKOUT in packages/sandbox/src/step-admission.ts and compare it side by side with code-tool.ts::PKG; confirm findPackageJSON is imported from node:module, is called in the same form as PKG, and the value is the directory two levels above the directory of the manifest found. || AC-002: search the changed module for the former three-levels-up expression and for process.env, any settings read, git or other version-control lookups and any second root computation; confirm zero matches for each. || AC-003: after the change, run npm run typecheck then npm run test:files features/repository/launcher-checkout.feature; confirm the step for packages/sandbox/src/step-admission.ts passes with a value strictly equal to the checkout root. || AC-004: in the same run, confirm the step for packages/sandbox/dist/src/step-admission.js passes with a value strictly equal to the checkout root and not ending in packages. || AC-005: run git diff against the base commit on packages/sandbox/src/step-admission.ts; confirm the only hunks are import lines and the declaration of LAUNCHER_CHECKOUT, still written as an exported const of that name with type string. || AC-006: in the same diff, confirm no added or removed line lies in the signature or body of readStepAdmission and that no refusal or refusal code appears. || AC-007: read the code around the manifest lookup; confirm there is no existence check, try, fallback value, refusal or message for a missing manifest and that the lookup result is handled as PKG handles it. || AC-008: open features/repository/launcher-checkout.feature; count exactly one Scenario and no Scenario Outline; confirm it states that the reader, loaded from its source file and from its compiled file, gives the root of the checkout as its launcher checkout. || AC-009: read features/steps/launcher-checkout.ts; confirm each of the two files is loaded by a dynamic import of a file URL built from its path (pathToFileURL or equivalent), that no import specifier uses the ./step-admission export of the sandbox package, and that LAUNCHER_CHECKOUT is read from each loaded module. || AC-010: in the steps file, confirm the expected root is computed from the location of the steps file as the directory two levels above its directory, and that neither the sandbox module nor packages/sandbox/package.json takes part in it. || AC-011: in the steps file, confirm there are two separate assertions, one per loaded file, each comparing its value with the root and each carrying a message that names the loaded file path. || AC-012: on the base commit with only the feature file and the steps file added, run npm run typecheck then npm run test:files features/repository/launcher-checkout.feature; confirm a non-zero exit code, the source-file step passed, and the compiled-file step failed with a reported value ending in packages. || AC-013: from that state, apply the change to the constant and run the same two commands again; confirm exit code 0 and both steps passed. || AC-014: with the change applied, delete packages/sandbox/dist/src/step-admission.js by hand and run npm run test:files features/repository/launcher-checkout.feature without npm run typecheck; confirm the scenario is reported failed (not skipped, pending or passed) and that the compiled file is still absent after the run. || AC-015: search features/steps/launcher-checkout.ts for a build or typecheck call (child_process, exec, spawn, npm, tsc), an existence check (existsSync, access, stat), try and skip or pending; confirm zero matches. || AC-016: list docs/design/journal and filter on 448; confirm exactly one entry, named 448.md; read it and confirm the text is in French and describes this change (manifest anchor, the two load paths, the proof scenario). || AC-017: run git diff --name-status against the base commit; confirm packages/sandbox/package.json, packages/sandbox/features/authority-floor.feature, features/repository/repository.feature and cucumber.mjs are absent, and that the AC-013 run found and executed the new scenario and its steps (no undefined step). || AC-018: confirm the same output is exactly four lines: M packages/sandbox/src/step-admission.ts, A features/repository/launcher-checkout.feature, A features/steps/launcher-checkout.ts, A docs/design/journal/448.md. || AC-019: confirm none of those four paths is a package.json, a lock file or a configuration file. || AC-020: run npm run test:files packages/sandbox/features/authority-floor.feature; confirm exit code 0 and zero failed scenarios, including the one that takes as its launcher the checkout the package is read from and those that refuse an authority inside the launcher checkout. || AC-021: confirm none of the four paths of AC-018 is a user document and that the AC-005 diff of the module changes no command and no message string.

## What is required

Each requirement the change must meet. Only what is listed here is part of the change: anything else is out of scope and will not be done.

- `FR-001`

      `packages/sandbox/src/step-admission.ts::LAUNCHER_CHECKOUT` is computed from the manifest of the sandbox package, found with findPackageJSON of `node:module` in the way `packages/sandbox/src/code-tool.ts::PKG` finds it. Its value is the directory two levels above the directory that holds `packages/sandbox/package.json`.
- `FR-002`

      The computation that goes up three directories from the module is removed. The manifest is the only anchor: no environment variable, no setting, no version-control lookup and no second computation of the root is added.
- `FR-003`

      When the module is loaded from `packages/sandbox/src/step-admission.ts`, `LAUNCHER_CHECKOUT` is the root of the checkout.
- `FR-004`

      When the module is loaded from `packages/sandbox/dist/src/step-admission.js`, `LAUNCHER_CHECKOUT` is the same root of the checkout, and no longer the directory `packages`.
- `FR-005`

      In `packages/sandbox/src/step-admission.ts`, only the constant and the import it needs change. `LAUNCHER_CHECKOUT` keeps its name, its export and its type (an absolute directory path as a string).
- `FR-006`

      `readStepAdmission` keeps its parameters, its refusals and their codes. It still refuses an authority that lies inside `LAUNCHER_CHECKOUT`.
- `FR-007`

      A missing manifest of the sandbox package is excluded from the change. In that case the constant does what `PKG` does, and no refusal, fallback or message is added for it.
- `FR-008`

      `features/repository/launcher-checkout.feature` is added with exactly one scenario. It states that the module, loaded from its source file and from its compiled file, gives the root of the checkout as `LAUNCHER_CHECKOUT`.
- `FR-009`

      `features/steps/launcher-checkout.ts` is added with the steps of FR-008. The steps load each of the two files by its file path, not through the export `./step-admission` (which opens only the source file), and read `LAUNCHER_CHECKOUT` from each.
- `FR-010`

      The step finds the root of the checkout from its own location, as the directory two levels above `features/steps`. It does not use the sandbox module or its manifest for this. It compares each of the two values with that root separately, so a failure names the load path at fault.
- `FR-011`

      The scenario of FR-008 fails on the code of the base commit, on the value of the compiled file, and passes once FR-001 is in place.
- `FR-012`

      The steps do not run the build. They rely on the compiled file that `npm run typecheck` writes before the scenarios of `features/repository` run. If the compiled file is absent, the scenario fails; it is neither skipped nor passed.
- `FR-013`

      `docs/design/journal/448.md` is added, written in French, as the journal of this change. It is the only file numbered 448 in `docs/design/journal`.
- `FR-014`

      These files are not modified: `packages/sandbox/package.json` (its exports included), `packages/sandbox/features/authority-floor.feature`, `features/repository/repository.feature` and `cucumber.mjs`. The new scenario and its steps are selected by directory, with no change to the selection.
- `NFR-001`

      Scope: the change modifies 1 file (`packages/sandbox/src/step-admission.ts`) and adds 3 (those of FR-008, FR-009 and FR-013). Measurement: `git diff --name-status` against the base commit lists exactly these 4 paths.
- `NFR-002`

      Dependencies and settings: 0 dependency and 0 setting is added. Measurement: `git diff` against the base commit shows no change to any `package.json` or lock file, and no new configuration file.
- `NFR-003`

      Regression: 0 scenario of `packages/sandbox/features/authority-floor.feature` fails, including the one that takes as launcher the checkout the package is read from and those that refuse an authority inside it. Measurement: `npm run test:files packages/sandbox/features/authority-floor.feature` exits with code 0 after the change.
- `NFR-004`

      Proof run: `npm run typecheck` followed by `npm run test:files features/repository/launcher-checkout.feature` is run once on the base commit with only the files of FR-008 and FR-009 added, and once after FR-001. Measurement: the exit code is non-zero in the first run and 0 in the second.
- `NFR-005`

      User surface: no command, no message and no document for users changes. Measurement: the list of paths of NFR-001 holds no user document, and the diff of `packages/sandbox/src/step-admission.ts` touches no message text.

## Work items

How the work is split: each item, its size, the items it waits for and the acceptance criteria it covers.

| Work item | Size (story points) | Waits for | Acceptance criteria it covers |
| --- | --- | --- | --- |
| `TICKET-001` | 3 | nothing | `AC-008`, `AC-009`, `AC-010`, `AC-011` and `AC-015` |
| `TICKET-002` | 1 | `TICKET-001` | `AC-012` |
| `TICKET-003` | 2 | `TICKET-002` | `AC-001`, `AC-002`, `AC-005`, `AC-006` and `AC-007` |
| `TICKET-004` | 2 | `TICKET-003` | `AC-003`, `AC-004`, `AC-013`, `AC-014` and `AC-020` |
| `TICKET-005` | 1 | `TICKET-004` | `AC-016` |
| `TICKET-006` | 1 | `TICKET-004` and `TICKET-005` | `AC-017`, `AC-018`, `AC-019` and `AC-021` |

## Acceptance criteria (21)

The statements a reviewer checks one by one before the change is accepted, each with the requirements it proves.

- `AC-001` (proves `FR-001`)

      Given the changed `packages/sandbox/src/step-admission.ts`, when the maintainer reads the declaration of `LAUNCHER_CHECKOUT`, then it is computed from the manifest found with findPackageJSON of `node:module`, with the same call form as `packages/sandbox/src/code-tool.ts::PKG`, and resolves to the directory two levels above the one that holds `packages/sandbox/package.json` (FR-001).
- `AC-002` (proves `FR-002`)

      Given the changed module, when the maintainer searches it for ways to find the root, then the expression that goes up three directories from the module is absent, and no environment variable, setting, version-control lookup or second computation of the root is present (FR-002).
- `AC-003` (proves `FR-003`)

      Given the change applied and the compiled file written by `npm run typecheck`, when the maintainer plays the proof run, then the step for the source file passes, the value loaded from `packages/sandbox/src/step-admission.ts` being exactly equal to the root of the checkout (FR-003).
- `AC-004` (proves `FR-004`)

      Given the same state, when the maintainer plays the proof run, then the step for the compiled file passes, the value loaded from `packages/sandbox/dist/src/step-admission.js` being exactly equal to the root of the checkout and not ending in `packages` (FR-004).
- `AC-005` (proves `FR-005`)

      Given the diff of `packages/sandbox/src/step-admission.ts` against the base commit, when the maintainer reads it, then its only hunks are the import lines and the declaration of `LAUNCHER_CHECKOUT`, which is still exported under the same name with the type string (FR-005).
- `AC-006` (proves `FR-006`)

      Given the same diff, when the maintainer looks for changes to `readStepAdmission`, then no line of its signature or body, no refusal and no refusal code appears in the diff (FR-006).
- `AC-007` (proves `FR-007`)

      Given the changed module, when the maintainer reads the code around the manifest lookup, then no existence check, `try`, fallback value, refusal or message for a missing manifest is present, and the lookup result is handled as `PKG` handles it (FR-007).
- `AC-008` (proves `FR-008`)

      Given the change applied, when the maintainer opens `features/repository/launcher-checkout.feature`, then it holds exactly one scenario, which states that the reader loaded from its source file and from its compiled file gives the root of the checkout as its launcher checkout (FR-008).
- `AC-009` (proves `FR-009`)

      Given `features/steps/launcher-checkout.ts`, when the maintainer reads how the steps load the module, then each of the two files is imported by a file URL built from its path, neither import uses the export `./step-admission`, and `LAUNCHER_CHECKOUT` is read from each loaded module (FR-009).
- `AC-010` (proves `FR-010`)

      Given the same steps file, when the maintainer reads how the expected root is found, then it is the directory two levels above the directory of the steps file, and neither the sandbox module nor its manifest takes part in finding it (FR-010).
- `AC-011` (proves `FR-010`)

      Given the same steps file, when the maintainer reads the comparisons, then each of the two values is compared with the root in its own assertion, whose message names the loaded file (FR-010).
- `AC-012` (proves `FR-011` and `NFR-004`)

      Given the base commit with only the scenario file and the steps file added, when the maintainer plays the proof run, then the exit code is non-zero, the step for the source file passes and the step for the compiled file fails on a value that ends in `packages` (FR-011, NFR-004).
- `AC-013` (proves `FR-011` and `NFR-004`)

      Given the state of AC-012 with the change to the constant then applied, when the maintainer plays the proof run again, then the exit code is 0 and both steps pass (FR-011, NFR-004).
- `AC-014` (proves `FR-012`)

      Given the change applied and `packages/sandbox/dist/src/step-admission.js` deleted by hand, when the maintainer runs `npm run test:files features/repository/launcher-checkout.feature` without `npm run typecheck`, then the scenario is reported as failed, not skipped and not passed, and the compiled file is still absent after the run (FR-012).
- `AC-015` (proves `FR-012`)

      Given the steps file, when the maintainer searches it for a build call, an existence check, a `try` or a skip, then none is found (FR-012).
- `AC-016` (proves `FR-013`)

      Given the change applied, when the maintainer lists `docs/design/journal`, then exactly one file carries the number 448, it is `448.md`, and its text is written in French and describes this change (FR-013).
- `AC-017` (proves `FR-014`)

      Given the change applied, when the maintainer runs `git diff --name-status` against the base commit, then `packages/sandbox/package.json`, `packages/sandbox/features/authority-floor.feature`, `features/repository/repository.feature` and `cucumber.mjs` are absent from the output, and the proof run still finds the new scenario and its steps (FR-014).
- `AC-018` (proves `NFR-001`)

      Given the change applied, when the maintainer runs `git diff --name-status` against the base commit, then the output is exactly four lines: `packages/sandbox/src/step-admission.ts` as modified, and `features/repository/launcher-checkout.feature`, `features/steps/launcher-checkout.ts` and `docs/design/journal/448.md` as added (NFR-001).
- `AC-019` (proves `NFR-002`)

      Given the same output, when the maintainer looks for dependencies and settings, then no `package.json`, no lock file and no configuration file is among the four paths (NFR-002).
- `AC-020` (proves `FR-006` and `NFR-003`)

      Given the change applied, when the maintainer runs `npm run test:files packages/sandbox/features/authority-floor.feature`, then the exit code is 0 and no scenario fails, including the one that takes as its launcher the checkout the package is read from and those that refuse an authority inside the launcher checkout (FR-006, NFR-003).
- `AC-021` (proves `NFR-005`)

      Given the four paths of AC-018 and the diff of AC-005, when the maintainer looks for a change visible to users, then none of the four paths is a user document, and the diff of the module touches no command and no message text (NFR-005).

## Files that will change

The files the plan expects to change. The plan names each file but not its role: the reviewers judge every change against the acceptance criteria above.

- `packages/sandbox/src/step-admission.ts`
- `features/repository/launcher-checkout.feature`
- `features/steps/launcher-checkout.ts`
- `docs/design/journal/448.md`

## Risks

What could go wrong, in the words of the plan.

- `LAUNCHER_CHECKOUT is an exported constant feeding an authority refusal: a wrong level count or call form would widen or narrow what readStepAdmission refuses; AC-003, AC-004 and AC-020 guard it.`
- `The call form of PKG must be copied exactly; a specifier that resolves from the source file only would leave the compiled file wrong or give undefined.`
- `Strict equality of paths can fail on a trailing separator or a symlinked worktree path if the step and the module normalize differently.`
- `A stale packages/sandbox/dist/src/step-admission.js from an earlier build can falsify the red run of AC-012 or the green run of AC-013; npm run typecheck must precede each proof run.`
- `If npm run test:files triggers a build by itself, AC-014 cannot be observed as written; this must be checked on the root package.json script without changing it.`
- `Importing the source .ts file by file URL depends on the TypeScript loader the cucumber run already uses; if it does not cover dynamic file URL imports, the source step fails for the wrong reason.`
- `The steps file is loaded for every scenario run that selects features/steps; a step text matching an existing definition would make steps ambiguous in other features.`
- `The compiled module pulls its own compiled imports; a load-time side effect or a missing compiled sibling would fail the step before the comparison.`
- `The red run of AC-012 needs a state with only the two test files added; if the constant change lands in the same working state first, the non-zero exit is never observed.`
- `Another change may take journal number 448 concurrently, breaking the uniqueness asked by AC-016.`
- `An editor or formatter touching other lines of step-admission.ts would add hunks and break AC-005 and AC-006.`

## How the work is carried out

Who builds the change, which checks run on it and who reviews it, followed by the exact settings the host applies.

The change is written by the model `claude-sonnet-5-5` of `anthropic`, with `medium` effort, for at most 120 minutes.

Scouts before the build: none.

Checks after the build: none.

Reviews after the checks:

- `acceptance`: the model `claude-opus-5-5` of `anthropic`, with `medium` effort, for at most 120 minutes.

At most 2 sessions of the same kind run at the same time.

The exact settings:

- `build`:
  - `model`: `claude-sonnet-5-5`
  - `effort`: `medium`
  - `limitSeconds`: 7200
  - `provider`: `anthropic`
- `scouts`: none
- `checks`: none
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
