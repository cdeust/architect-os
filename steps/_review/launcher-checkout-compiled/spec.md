# Specification: `launcher-checkout-compiled`

The specification the plan was built from: what the change must do and how each part will be accepted. Architect OS laid out this page without a model. Each text it quotes is shown as written, in an indented code block, and an invisible character shows as a code.

The requirements, criteria and work items on this page were drafted by the model `anthropic claude-fable-5-2` and reviewed by the model `anthropic claude-opus-5-5`; no model reviewed a text it drafted.

- Specification fingerprint (SHA-256): `b824802e7aa993ce61c693c2da3bbad289ac18ac086e7bf47735540e82b1e8f4`
- Planning run: `run_my7vs5ue_l5psup`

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

## Words used on this page

- **Requirement**: Something the change must do. Its label starts with FR for a feature, or with NFR for a quality such as speed, safety or reliability.
- **Acceptance criteria**: Statements that are each either true or false once the work is done. Their labels start with AC.
- **Work item**: A part of the work with its own label, which starts with TICKET, its size and its acceptance criteria.
- **Story points**: The relative size of a work item, not a number of hours.
- **Check**: A command the host runs on the changed code, such as the tests. It passes or it fails.
- **Fingerprint**: A SHA-256 digest of the data this page was laid out from. Changing a single character of that data changes the fingerprint, so the fingerprint proves which data the page shows.
- **Planning run**: The label of the planning session that produced the specification.
