# Specification: `compiled-reader-root`

The specification the plan was built from: what the change must do and how each part will be accepted. Architect OS laid out this page without a model. Each text it quotes is shown as written, in an indented code block, and an invisible character shows as a code.

The requirements, criteria and work items on this page were drafted by the model `anthropic claude-fable-5-2` and reviewed by the model `anthropic claude-opus-5-5`; no model reviewed a text it drafted.

- Specification fingerprint (SHA-256): `dcae41f54c132e901f99e5c0207cbbcd2d382b5d1a78a58bceb4c01873a70f07`
- Planning run: `run_my216tsd_czm1uz`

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

## Words used on this page

- **Requirement**: Something the change must do. Its label starts with FR for a feature, or with NFR for a quality such as speed, safety or reliability.
- **Acceptance criteria**: Statements that are each either true or false once the work is done. Their labels start with AC.
- **Work item**: A part of the work with its own label, which starts with TICKET, its size and its acceptance criteria.
- **Story points**: The relative size of a work item, not a number of hours.
- **Check**: A command the host runs on the changed code, such as the tests. It passes or it fails.
- **Fingerprint**: A SHA-256 digest of the data this page was laid out from. Changing a single character of that data changes the fingerprint, so the fingerprint proves which data the page shows.
- **Planning run**: The label of the planning session that produced the specification.
