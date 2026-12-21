# Specification: `launcher-root-grounded-review`

The specification the plan was built from: what the change must do and how each part will be accepted. Architect OS laid out this page without a model. Each text it quotes is shown as written, in an indented code block, and an invisible character shows as a code.

The requirements, criteria and work items on this page were drafted by the model `anthropic claude-fable-5-2` and reviewed by the model `anthropic claude-opus-5-5`; no model reviewed a text it drafted.

- Specification fingerprint (SHA-256): `8e5fc7383a02390b20fd5983737afbcf979cee7c412f58c80fe33865665f806f`
- Planning run: `run_mxxi37l8_h69dg9`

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

## Words used on this page

- **Requirement**: Something the change must do. Its label starts with FR for a feature, or with NFR for a quality such as speed, safety or reliability.
- **Acceptance criteria**: Statements that are each either true or false once the work is done. Their labels start with AC.
- **Work item**: A part of the work with its own label, which starts with TICKET, its size and its acceptance criteria.
- **Story points**: The relative size of a work item, not a number of hours.
- **Check**: A command the host runs on the changed code, such as the tests. It passes or it fails.
- **Fingerprint**: A SHA-256 digest of the data this page was laid out from. Changing a single character of that data changes the fingerprint, so the fingerprint proves which data the page shows.
- **Planning run**: The label of the planning session that produced the specification.
