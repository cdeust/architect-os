# Plan: `openai-checkout-authority`

The plan the operator reads and approves before any work starts. Architect OS laid out this page without a model. Each text the plan quotes is shown as written, in an indented code block, and an invisible character shows as a code.

The original inputs to the revised instructions on this page were drafted by the model `openai gpt-6.3-astra` and reviewed by the model `openai gpt-6.2-sol`; no model reviewed a text it drafted.

The questions for the scouts and the settings of how the work is carried out, the skills of the target apart, come from the operator's policy file, or the host's defaults where the file sets nothing; no review receipt binds them.

- Plan fingerprint (SHA-256): `8edcb0ecda9f3b5e6d2c9207bd2c581157b6b2ff4c19450f722880dc182e9f41`
- Planning run: `run_myd4f9m6_om3wqk`

## What will be done

The goal of the change, in the words of the plan.

    Close the Step admission coverage gap without changing production behavior. First preserve the exported-root assertions through checkoutOf and load the source and actual compiled readers independently, making missing compiled output fatal. Next establish isolated private filesystem fixtures with failure-safe cleanup. Exercise each reader against an authority inside its physical checkout but outside packages and a positive control outside both the checkout and the separate worktree. Use identical harmless JSON bytes and exactly three arguments so the existing authorityFloor checks apply the default launcher checkout. Verify the regression alongside the existing scenarios, document the observed results in French, and review the patch scope and draft pull request. Production components and approval mechanisms remain unaffected because the change is confined to regression coverage and a new journal entry.

## How it will be checked

How the team will know that the change works.

    1. Run the existing exported-root assertions through checkoutOf for both readers and compare each result with the independently determined physical launcher checkout, not merely with the other reader's result.

    2. After a successful npm run typecheck, confirm that the regression loads and invokes readStepAdmission from packages/sandbox/src/step-admission.ts and the actual built packages/sandbox/dist/src/step-admission.js. Verify that the compiled module resolves to the physical JavaScript artifact rather than the TypeScript source.

    3. In an isolated environment without the compiled artifact, attempt to load the compiled reader and confirm that the regression fails explicitly, with no source substitution, fallback or skipped scenario. Do not remove or modify existing generated output to perform this check.

    4. Inspect both readers' refusal and control invocation sites and confirm that each passes exactly the fixture file path, a separate worktree and the authority directory, in that order. Confirm that the fourth argument is absent, filesystem reads are real, and the existing authorityFloor implementation runs without mocks or launcher path overrides.

    5. For each reader, resolve the fixture's physical location and verify that its otherwise valid private authority is inside the expected physical checkout, outside packages and separate from the worktree. Check that reading the harmless JSON produces exactly STEP_ADMISSION_REQUIRED. Assert that success, any different refusal or an unrelated exception fails the regression. Confirm that the fixture would lie outside an incorrectly selected packages root, so acceptance under that incorrect root would fail the assertion.

    6. Resolve the second private authority outside both the physical checkout and the worktree. Write the same harmless JSON object with spaces and a trailing newline to both fixtures. First compare the file bytes with assert.deepStrictEqual(readFileSync(positiveFile), readFileSync(negativeFile)). Then, for each real source and compiled reader, use assert.deepStrictEqual(reader(positiveFile, worktree, positiveRoot), expectedObject). The reader parses JSON. Any refusal, unequal input bytes or wrong decoded value must fail the test. Keep the existing API and pass exactly three arguments.

    7. On Linux and macOS, inspect the resolved paths and ownership of the uniquely created disposable authorities, worktree and files. Confirm that only test-created fixtures are used and that no real host authority or delivery receipt is accessed.

    8. Check cleanup after a successful run, a setup failure following partial fixture creation and an execution failure following completed setup. Confirm that every successfully created test-owned fixture is registered for cleanup immediately, that cleanup runs on every exit path, that all registered fixtures disappear and that unrelated neighboring files and directories remain unchanged.

    9. Under the admitted launcher, run npm run typecheck followed by npm run test:files selecting the extended launcher checkout regression and existing launcher checkout, authority floor and Step admission scenarios. Confirm successful exit statuses, execution of both readers and both cases, and zero skipped selected scenarios.

    10. Review docs/design/journal/524.md for a French description of the exact refusal and successful identical-byte control for both readers. Compare the recorded verification commands and results with the actual run outcomes.

    11. Compare the plan's file list and final patch against the repository baseline. Require exactly features/repository/launcher-checkout.feature, features/steps/launcher-checkout.ts and docs/design/journal/524.md, with no dependency additions or changes to production code, providers, generated output, credentials, permissions, policies, existing journal entries or Gate.

    12. Before delivery, check AC-012 locally. Compare the patch to the baseline and cite evidence that the approved configuration, draft-only delivery path and human review requirements are unchanged. Verify that publication rejects a ready PR or a different commit. Do not query GitHub during Build or report a live PR as verified before it exists.

    After publication only, the delivery host must verify the open draft against the expected repository, base, branch and exact Build commit. Maintainers must verify the approval requirements before proceeding. The original delivery obligation for AC-012 remains mandatory. Given the final pull request, when maintainers inspect its status and approval requirements, then it remains in draft and all human approval requirements remain intact (FR-010).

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

      Before publication, inspect the patch and cite local evidence that delivery still requires a draft and preserves all human approval requirements. Reject changes that permit publication as ready or bypass a review. The live GitHub check belongs to Deliver and remains outstanding at Build time.

## Files that will change

The files the plan expects to change. The plan names each file but not its role: the reviewers judge every change against the acceptance criteria above.

- `features/repository/launcher-checkout.feature`
- `features/steps/launcher-checkout.ts`
- `docs/design/journal/524.md`

## Risks

What could go wrong, in the words of the plan.

- `Module resolution could silently substitute TypeScript source for missing compiled JavaScript, leaving the compiled admission boundary untested.`
- `Deriving the expected checkout solely from the readers could conceal a shared incorrect packages root.`
- `A fixture inside packages or an authority invalid for an unrelated reason could produce a misleading refusal.`
- `An explicit fourth argument, mock or launcher override could bypass the default checkout behavior that the regression must exercise.`
- `An unconditional refusal can pass the negative case. Check both the identical fixture bytes and the decoded object returned by each reader in the positive case.`
- `Linux and macOS temporary directory aliases or symlinks could invalidate containment checks unless physical paths are compared.`
- `Fixture setup failures could leave private test data behind, while overly broad cleanup could remove unrelated checkout files.`
- `Accidental use of a host authority or delivery receipt could expose sensitive data or make the regression depend on operator state.`
- `Missing admitted-launcher access or incomplete scenario selection could prevent valid verification; record actual outcomes rather than claiming success or skipping tests.`
- `Build artifacts or unrelated changes could enter the patch unless its final scope is compared with the baseline.`
- `Changing pull request readiness or approval requirements could bypass the intended human review process.`

## How the work is carried out

Who builds the change, which checks run on it and who reviews it, followed by the exact settings the host applies.

The change is written by the model `gpt-6.3-astra` of `openai`, with `medium` effort, for at most 15 minutes.

Scouts before the build: none.

Checks after the build, each of which must pass:

- `compile`: runs `node '${launcher}/change-check.mjs' compile`, for at most 32 minutes.
- `scenarios`: runs `node '${launcher}/change-check.mjs' scenarios`, for at most 32 minutes.
- `witness`: runs `node '${launcher}/change-check.mjs' witness`, for at most 32 minutes.

Reviews after the checks:

- `acceptance`: the model `gpt-6.2-sol` of `openai`, with `high` effort, for at most 10 minutes.

A review reads the worktree, the change and what the checks printed, and it can change, compile and run a copy of the worktree, with no network. No review can find that a criterion is met when only a person, the network, a database, a sandbox or another machine can show it: the change is then refused.

At most 2 sessions of the same kind run at the same time.

The exact settings:

- `build`:
  - `model`: `gpt-6.3-astra`
  - `effort`: `medium`
  - `limitSeconds`: 900
  - `provider`: `openai`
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
    - `model`: `gpt-6.2-sol`
    - `effort`: `high`
    - `limitSeconds`: 600
    - `name`: `acceptance`
    - `provider`: `openai`
- `parallel`: 2
- `grounding`:
  - `commit`: `984a86bdb5ef37e02474ee36293a135ac84332e0`
  - `tree`: `fe40c6aac1182b8f3b0a5ec22923d9723dfdb5a5`
  - `target_sha256`: `7d0b0f6c63ca00fbf18f67ecef7ec75cce06031ae5ea0759d31aa1f7fd98cc0b`
  - `define_grounding_sha256`: `478ab566e636aa4da216170e4a50ee8b6871deeaf6bf484e4b46d37628aa8eff`

## Questions answered before building

Each question a scout answers from the code before the build starts, without changing anything.

None stated in the plan.

## Independent review of this plan

Which model drafted the specification and the plan's own text, and which other model reviewed each of them, as the receipt of their review records it.

- The original specification texts were drafted by `openai gpt-6.3-astra` and reviewed by `openai gpt-6.2-sol`: clear, no finding left open.
- The original plan texts were drafted by `openai gpt-6.3-astra` and reviewed by `openai gpt-6.2-sol`: clear, no finding left open.
- The host clarified verification, risks and the timing of evidence after those reviews. The model reviews cover the original inputs only. The new human decision covers this page and its revised Build brief.
- Original execution manifest (SHA-256) `8f3fff50e0aa4cd0b3923b2e927a1a687542e34e97216295be285bd0fe13b5d3`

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
