# Specification: `launcher-root-delivered`

The specification the plan was built from: what the change must do and how each part will be accepted. Architect OS laid out this page without a model. Each text it quotes is shown as written, in an indented code block, and an invisible character shows as a code.

The requirements, criteria and work items on this page were drafted by the model `anthropic claude-fable-5-2` and reviewed by the model `anthropic claude-opus-5-5`; no model reviewed a text it drafted.

- Specification fingerprint (SHA-256): `c82e9b22c1c09a13142902712e56a353f4c6f6b8495f1a151900789fc8d4ea48`
- Planning run: `run_mya6wdj9_bjaxcb`

## What is required

Each requirement the change must meet. Only what is listed here is part of the change: anything else is out of scope and will not be done.

- `FR-001`

      `packages/sandbox/src/step-admission.ts` finds the manifest `packages/sandbox/package.json` with findPackageJSON of "node:module", in the same way as `packages/sandbox/src/code-tool.ts::PKG`.
- `FR-002`

      `LAUNCHER_CHECKOUT` is the directory two levels above the directory that holds the manifest of FR-001. The computation that goes up three directories from the module is removed, and no other way to find the root is added.
- `FR-003`

      Loaded from `packages/sandbox/src/step-admission.ts` and loaded from `packages/sandbox/dist/src/step-admission.js`, the module gives the same `LAUNCHER_CHECKOUT`: the root of the checkout.
- `FR-004`

      The edit of `step-admission.ts` is limited to the constant and its import. The name and the export of `LAUNCHER_CHECKOUT`, the parameters of `readStepAdmission`, its refusals and their codes, and the exports of the package stay identical.
- `FR-005`

      A missing manifest gets no handling: the change adds no guard, no fallback and no refusal code for it. The module then behaves as `PKG` does in that case, since both rest on the same call of findPackageJSON.
- `FR-006`

      `features/repository/launcher-checkout.feature` is added and holds exactly one scenario, which states that the source file and the compiled file both give the root of the checkout as `LAUNCHER_CHECKOUT`.
- `FR-007`

      `features/steps/launcher-checkout.ts` is added and holds the steps of FR-006. The steps load both `packages/sandbox/src/step-admission.ts` and `packages/sandbox/dist/src/step-admission.js`, and read `LAUNCHER_CHECKOUT` from each.
- `FR-008`

      The steps of FR-007 find the expected root from the location of the step file itself, never from `LAUNCHER_CHECKOUT` or from another export of the sandbox package. They compare each of the two values with this root separately, so that a failure names the file that gave the wrong value.
- `FR-009`

      The scenario of FR-006 fails on the unchanged `step-admission.ts`, on the compiled value only, which is the directory "packages". It passes once FR-002 is in place.
- `FR-010`

      The steps of FR-007 do not build. The scenario reads the compiled file that "npm run typecheck" has written. If that file is absent, the scenario fails when it loads the file; it is never skipped and never passes on the source value alone.
- `FR-011`

      `cucumber.mjs` is not edited. The files of FR-006 and FR-007 are found by its patterns "features//*.feature" and "features/steps//*.ts".
- `FR-012`

      `packages/sandbox/features/authority-floor.feature` is not edited and all its scenarios pass after the change. They include "The reader of a receipt takes as its launcher the checkout this package is read from" and the scenarios that refuse an authority inside the launcher checkout.
- `FR-013`

      `docs/design/journal/485.md` is added, written in French, and describes this change. No other file of `docs/design/journal` is modified.
- `FR-014`

      The change holds exactly four paths: `packages/sandbox/src/step-admission.ts` modified, and the files of FR-006, FR-007 and FR-013 added. `packages/sandbox/package.json`, the root `package.json`, `packages/sandbox/src/code-tool.ts`, `packages/sandbox/src/step-tool.ts`, `scripts/hosted-build-result.mjs` and `scripts/test-files.mjs` are not edited.
- `NFR-001`

      Build: "npm run typecheck" ("tsc -b") ends with exit code 0 and writes `packages/sandbox/dist/src/step-admission.js`. Measurement: the exit code of the command and the presence of the file after it.
- `NFR-002`

      Dependencies and settings: the change adds none. The only new import in `step-admission.ts` comes from "node:module", a module of Node. Measurement: the diff holds no manifest, no lockfile and no configuration file.
- `NFR-003`

      User surface: no command, no message and no document for users changes. Measurement: the list of paths of FR-014 holds no such file, and the diff of `step-admission.ts` changes no message text.
- `NFR-004`

      Determinism: the steps of FR-007 write no file, start no build and reach no network; two runs on the same tree give the same result. Measurement: "npm run test:files features/repository/launcher-checkout.feature" is run twice after one "npm run typecheck"; both runs give the same result, and "git status" shows no new or modified file after them.

## Work items

How the work is split: each item, its size, the items it waits for and the acceptance criteria it covers.

| Work item | Size (story points) | Waits for | Acceptance criteria it covers |
| --- | --- | --- | --- |
| `TICKET-001` | 3 | nothing | `AC-004` |
| `TICKET-002` | 1 | `TICKET-001` | `AC-003` |
| `TICKET-003` | 2 | `TICKET-002` | `AC-001` |
| `TICKET-004` | 2 | `TICKET-001` and `TICKET-003` | `AC-002`, `AC-005` and `AC-007` |
| `TICKET-005` | 1 | `TICKET-004` | `AC-006` |

## Acceptance criteria (7)

The statements a reviewer checks one by one before the change is accepted, each with the requirements it proves.

- `AC-001` (proves `FR-001`, `FR-002` and `FR-005`)

      Given the diff of `packages/sandbox/src/step-admission.ts` against the base commit, when a maintainer reviews it, then `LAUNCHER_CHECKOUT` is the directory two levels above the one that holds the manifest found with findPackageJSON of `node:module`, as `PKG` does, and no computation from the directory of the module, no other way to find the root, and no guard, fallback or refusal code for a missing manifest is present (FR-001, FR-002, FR-005).
- `AC-002` (proves `FR-003`, `FR-006`, `FR-007`, `FR-008`, `FR-011` and `NFR-001`)

      Given the changed constant, the two new files `features/repository/launcher-checkout.feature` and `features/steps/launcher-checkout.ts`, an unedited `cucumber.mjs`, and a build that ended with exit code 0 and wrote `packages/sandbox/dist/src/step-admission.js`, when a maintainer plays `features/repository/launcher-checkout.feature`, then its single scenario is found and passes: the value loaded from the source file and the value loaded from the compiled file each strictly equal the root that the step file computes from its own location (FR-003, FR-006, FR-007, FR-008, FR-011, NFR-001).
- `AC-003` (proves `FR-009`)

      Given the two new files added to a tree whose `step-admission.ts` is unchanged from the base commit, and a build, when a maintainer plays the new scenario file, then the step for the source file passes, the step for the compiled file fails, and the failure message names the compiled file and shows a value that ends in the directory `packages` (FR-009).
- `AC-004` (proves `FR-010`)

      Given a scratch tree with the change applied and `packages/sandbox/dist/src/step-admission.js` deleted, when a maintainer plays the new scenario file, then the scenario fails in its When step while loading the compiled file, no build is started, and the scenario is reported neither as skipped nor as passed (FR-010).
- `AC-005` (proves `FR-004`, `FR-012` and `NFR-003`)

      Given the change applied and a build, when a maintainer plays `packages/sandbox/features/authority-floor.feature` and reviews the diff, then that file is byte-identical to the base commit and all its scenarios pass, including `The reader of a receipt takes as its launcher the checkout this package is read from` and those that refuse an authority inside the launcher checkout; and the diff of `step-admission.ts` touches only the constant and its import, with the name and export of `LAUNCHER_CHECKOUT`, the parameters of `readStepAdmission`, its refusals, their codes and every message text unchanged (FR-004, FR-012, NFR-003).
- `AC-006` (proves `FR-013`, `FR-014` and `NFR-002`)

      Given the complete change, when a maintainer runs `git diff --name-status` against the base commit, then the list holds exactly four paths: `packages/sandbox/src/step-admission.ts` modified, and `features/repository/launcher-checkout.feature`, `features/steps/launcher-checkout.ts` and `docs/design/journal/485.md` added; no manifest, lockfile, configuration file or other journal file appears; the only new import in `step-admission.ts` comes from `node:module`; and `485.md` is written in French and describes this change (FR-013, FR-014, NFR-002).
- `AC-007` (proves `NFR-004`)

      Given the change applied and one build, when a maintainer plays the new scenario file twice in a row, then both runs give the same result, and `git status` after them shows no new or modified file beyond the four paths of the change (NFR-004).

## Words used on this page

- **Requirement**: Something the change must do. Its label starts with FR for a feature, or with NFR for a quality such as speed, safety or reliability.
- **Acceptance criteria**: Statements that are each either true or false once the work is done. Their labels start with AC.
- **Work item**: A part of the work with its own label, which starts with TICKET, its size and its acceptance criteria.
- **Story points**: The relative size of a work item, not a number of hours.
- **Check**: A command the host runs on the changed code, such as the tests. It passes or it fails.
- **Fingerprint**: A SHA-256 digest of the data this page was laid out from. Changing a single character of that data changes the fingerprint, so the fingerprint proves which data the page shows.
- **Planning run**: The label of the planning session that produced the specification.
