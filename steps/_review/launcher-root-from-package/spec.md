# Specification: `launcher-root-from-package`

The specification the plan was built from: what the change must do and how each part will be accepted. Architect OS laid out this page without a model. Each text it quotes is shown as written, in an indented code block, and an invisible character shows as a code.

The requirements, criteria and work items on this page were drafted by the model `anthropic claude-fable-5-2` and reviewed by the model `anthropic claude-opus-5-5`; no model reviewed a text it drafted.

- Specification fingerprint (SHA-256): `fe85dba55ca2c0b8c4efa6d9eb0f083367d7e9af37648f695c1190cd3f5a3966`
- Planning run: `run_mxwfwlqd_f8vha2`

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

## Words used on this page

- **Requirement**: Something the change must do. Its label starts with FR for a feature, or with NFR for a quality such as speed, safety or reliability.
- **Acceptance criteria**: Statements that are each either true or false once the work is done. Their labels start with AC.
- **Work item**: A part of the work with its own label, which starts with TICKET, its size and its acceptance criteria.
- **Story points**: The relative size of a work item, not a number of hours.
- **Check**: A command the host runs on the changed code, such as the tests. It passes or it fails.
- **Fingerprint**: A SHA-256 digest of the data this page was laid out from. Changing a single character of that data changes the fingerprint, so the fingerprint proves which data the page shows.
- **Planning run**: The label of the planning session that produced the specification.
