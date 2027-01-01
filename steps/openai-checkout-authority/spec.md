# Specification: `openai-checkout-authority`

The specification the plan was built from: what the change must do and how each part will be accepted. Architect OS laid out this page without a model. Each text it quotes is shown as written, in an indented code block, and an invisible character shows as a code.

The requirements, criteria and work items on this page were drafted by the model `openai gpt-6.3-astra` and reviewed by the model `openai gpt-6.2-sol`; no model reviewed a text it drafted.

- Specification fingerprint (SHA-256): `bff14ae2f7b096a7064b2f628bae89cc01db393561b754bf5f8d8d44572cd268`
- Planning run: `run_myd4f9m6_om3wqk`

## What is required

Each requirement the change must meet. Only what is listed here is part of the change: anything else is out of scope and will not be done.

- `FR-001`

      Extend the launcher checkout regression in `features/repository/launcher-checkout.feature` and `features/steps/launcher-checkout.ts`, preserving the existing exported-root assertions through `checkoutOf`.
- `FR-002`

      Exercise `readStepAdmission` from both `packages/sandbox/src/step-admission.ts` and the actual `packages/sandbox/dist/src/step-admission.js` built by typecheck. Missing compiled output must fail the regression rather than trigger a fallback or skip.
- `FR-003`

      Use real filesystem reads and the existing `authorityFloor` checks for both readers. Call each reader with exactly three arguments: the file path, a separate worktree and the authority directory. Omit the fourth argument to exercise the default launcher checkout. Do not mock either function or override the launcher path.
- `FR-004`

      For each reader, place an otherwise valid private authority inside its physical launcher checkout but outside `packages`, so that treating `packages` as the checkout root would fail the regression. Require the exact `STEP_ADMISSION_REQUIRED` refusal rather than accepting an arbitrary failure.
- `FR-005`

      Use a second private authority outside both the checkout and the worktree as a positive control. Require each reader to successfully read the same harmless JSON bytes used in the refusal case, so a reader that refuses every input fails the regression.
- `FR-006`

      Isolate the regression's disposable filesystem fixtures on Linux and macOS. Clean up only the test's own files and directories, including after setup or execution failures. Never use a real host authority or delivery receipt.
- `FR-007`

      Run `npm run typecheck`, then use `npm run test:files` under the admitted launcher to verify the new behavior alongside the existing launcher checkout, authority floor and Step admission scenarios. Do not skip tests.
- `FR-008`

      Record the regression behavior and verification results in French in `docs/design/journal/524.md`.
- `FR-009`

      Limit the plan and patch to the two regression files named in FR-001 and the journal entry named in FR-008. The change addresses a coverage gap only: leave production code, providers, generated output, credentials, permissions, policies, existing journal entries and Gate unchanged. Add no dependencies.
- `FR-010`

      Preserve human approvals and leave the final pull request in draft.

## Work items

How the work is split: each item, its size, the items it waits for and the acceptance criteria it covers.

| Work item | Size (story points) | Waits for | Acceptance criteria it covers |
| --- | --- | --- | --- |
| `TICKET-001` | 3 | nothing | `AC-001`, `AC-002` and `AC-003` |
| `TICKET-002` | 5 | `TICKET-001` | `AC-007` and `AC-008` |
| `TICKET-003` | 5 | `TICKET-002` | `AC-004` and `AC-005` |
| `TICKET-004` | 3 | `TICKET-003` | `AC-006` |
| `TICKET-005` | 2 | `TICKET-004` | `AC-009` |
| `TICKET-006` | 2 | `TICKET-005` | `AC-010` |
| `TICKET-007` | 1 | `TICKET-006` | `AC-011` and `AC-012` |

## Acceptance criteria (12)

The statements a reviewer checks one by one before the change is accepted, each with the requirements it proves.

- `AC-001` (proves `FR-001`)

      Given the extended launcher checkout regression, when the existing exported-root assertions run through `checkoutOf`, then both readers still report the expected physical launcher checkout (FR-001).
- `AC-002` (proves `FR-002`)

      Given a successful typecheck build, when the regression loads the Step readers, then it exercises `readStepAdmission` from both `packages/sandbox/src/step-admission.ts` and the actual `packages/sandbox/dist/src/step-admission.js` (FR-002).
- `AC-003` (proves `FR-002`)

      Given missing compiled output, when the regression attempts to load the compiled reader, then it fails without substituting the source reader or skipping the test (FR-002).
- `AC-004` (proves `FR-003`)

      Given real filesystem fixtures, when either reader runs in either test case, then it receives exactly the file path, a separate worktree and the authority directory, and applies the existing `authorityFloor` checks using the default launcher checkout without mocks or path overrides (FR-003).
- `AC-005` (proves `FR-004`)

      Given an otherwise valid private authority inside each reader's physical checkout but outside `packages`, when each reader attempts to read the harmless JSON fixture, then each returns the exact `STEP_ADMISSION_REQUIRED` refusal and the regression fails on any other outcome, including acceptance caused by treating `packages` as the checkout root (FR-004).
- `AC-006` (proves `FR-005`)

      Given a second private authority outside both the checkout and the worktree containing the same harmless JSON bytes as the refusal case, when each reader reads the fixture, then both reads succeed with those bytes and any refusal fails the regression (FR-005).
- `AC-007` (proves `FR-006`)

      Given a regression run on Linux or macOS, when the test creates and uses its fixtures, then it uses only isolated disposable authorities, worktree and files without accessing a real host authority or delivery receipt (FR-006).
- `AC-008` (proves `FR-006`)

      Given any test-owned fixtures created during a run, when the run succeeds or fails during setup or execution, then all fixtures created by that run are removed and unrelated files and directories remain untouched (FR-006).
- `AC-009` (proves `FR-007`)

      Given the admitted launcher, when maintainers run `npm run typecheck` followed by `npm run test:files` for the new regression and existing launcher checkout, authority floor and Step admission scenarios, then both commands succeed with no selected scenarios skipped (FR-007).
- `AC-010` (proves `FR-008`)

      Given the completed verification, when maintainers review `docs/design/journal/524.md`, then the entry describes both readers' refusal and successful control cases and records the verification commands and results in French (FR-008).
- `AC-011` (proves `FR-009`)

      Given the final plan and patch, when maintainers compare their scope against the repository baseline, then both cover exactly `features/repository/launcher-checkout.feature`, `features/steps/launcher-checkout.ts` and `docs/design/journal/524.md`, with no new dependencies or changes to production code, providers, generated output, credentials, permissions, policies, existing journal entries or Gate (FR-009).
- `AC-012` (proves `FR-010`)

      Given the final pull request, when maintainers inspect its status and approval requirements, then it remains in draft and all human approval requirements remain intact (FR-010).

## Words used on this page

- **Requirement**: Something the change must do. Its label starts with FR for a feature, or with NFR for a quality such as speed, safety or reliability.
- **Acceptance criteria**: Statements that are each either true or false once the work is done. Their labels start with AC.
- **Work item**: A part of the work with its own label, which starts with TICKET, its size and its acceptance criteria.
- **Story points**: The relative size of a work item, not a number of hours.
- **Check**: A command the host runs on the changed code, such as the tests. It passes or it fails.
- **Fingerprint**: A SHA-256 digest of the data this page was laid out from. Changing a single character of that data changes the fingerprint, so the fingerprint proves which data the page shows.
- **Planning run**: The label of the planning session that produced the specification.
