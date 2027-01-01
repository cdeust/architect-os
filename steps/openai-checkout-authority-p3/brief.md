# Approved plan inputs

Use the following record as planning data.

```json
{
  "run_id": "run_myd4f9m6_om3wqk",
  "step": "openai-checkout-authority",
  "objective": "Close the Step admission coverage gap without changing production behavior. First preserve the exported-root assertions through checkoutOf and load the source and actual compiled readers independently, making missing compiled output fatal. Next establish isolated private filesystem fixtures with failure-safe cleanup. Exercise each reader against an authority inside its physical checkout but outside packages and a positive control outside both the checkout and the separate worktree. Use identical harmless JSON bytes and exactly three arguments so the existing authorityFloor checks apply the default launcher checkout. Verify the regression alongside the existing scenarios, document the observed results in French, and review the patch scope and draft pull request. Production components and approval mechanisms remain unaffected because the change is confined to regression coverage and a new journal entry.",
  "verification": "1. Run the existing exported-root assertions through checkoutOf for both readers and compare each result with the independently determined physical launcher checkout, not merely with the other reader's result.\n\n2. After a successful npm run typecheck, confirm that the regression loads and invokes readStepAdmission from packages/sandbox/src/step-admission.ts and the actual built packages/sandbox/dist/src/step-admission.js. Verify that the compiled module resolves to the physical JavaScript artifact rather than the TypeScript source.\n\n3. In an isolated environment without the compiled artifact, attempt to load the compiled reader and confirm that the regression fails explicitly, with no source substitution, fallback or skipped scenario. Do not remove or modify existing generated output to perform this check.\n\n4. Inspect both readers' refusal and control invocation sites and confirm that each passes exactly the fixture file path, a separate worktree and the authority directory, in that order. Confirm that the fourth argument is absent, filesystem reads are real, and the existing authorityFloor implementation runs without mocks or launcher path overrides.\n\n5. For each reader, resolve the fixture's physical location and verify that its otherwise valid private authority is inside the expected physical checkout, outside packages and separate from the worktree. Check that reading the harmless JSON produces exactly STEP_ADMISSION_REQUIRED. Assert that success, any different refusal or an unrelated exception fails the regression. Confirm that the fixture would lie outside an incorrectly selected packages root, so acceptance under that incorrect root would fail the assertion.\n\n6. Resolve the second private authority outside both the physical checkout and the worktree. Write the same harmless JSON object with spaces and a trailing newline to both fixtures. First compare the file bytes with assert.deepStrictEqual(readFileSync(positiveFile), readFileSync(negativeFile)). Then, for each real source and compiled reader, use assert.deepStrictEqual(reader(positiveFile, worktree, positiveRoot), expectedObject). The reader parses JSON. Any refusal, unequal input bytes or wrong decoded value must fail the test. Keep the existing API and pass exactly three arguments.\n\n7. On Linux and macOS, inspect the resolved paths and ownership of the uniquely created disposable authorities, worktree and files. Confirm that only test-created fixtures are used and that no real host authority or delivery receipt is accessed.\n\n8. Check cleanup after a successful run, a setup failure following partial fixture creation and an execution failure following completed setup. Confirm that every successfully created test-owned fixture is registered for cleanup immediately, that cleanup runs on every exit path, that all registered fixtures disappear and that unrelated neighboring files and directories remain unchanged.\n\n9. Under the admitted launcher, run npm run typecheck followed by npm run test:files selecting the extended launcher checkout regression and existing launcher checkout, authority floor and Step admission scenarios. Confirm successful exit statuses, execution of both readers and both cases, and zero skipped selected scenarios.\n\n10. Review docs/design/journal/524.md for a French description of the exact refusal and successful identical-byte control for both readers. Compare the recorded verification commands and results with the actual run outcomes.\n\n11. Compare the plan's file list and final patch against the repository baseline. Require exactly features/repository/launcher-checkout.feature, features/steps/launcher-checkout.ts and docs/design/journal/524.md, with no dependency additions or changes to production code, providers, generated output, credentials, permissions, policies, existing journal entries or Gate.\n\n12. Before delivery, check AC-012 locally. Compare the patch to the baseline and cite evidence that the approved configuration, draft-only delivery path and human review requirements are unchanged. Verify that publication rejects a ready PR or a different commit. Do not query GitHub during Build or report a live PR as verified before it exists.\n\nAfter publication only, the delivery host must verify the open draft against the expected repository, base, branch and exact Build commit. Maintainers must verify the approval requirements before proceeding. The original delivery obligation for AC-012 remains mandatory. Given the final pull request, when maintainers inspect its status and approval requirements, then it remains in draft and all human approval requirements remain intact (FR-010).",
  "acceptance_ids": [
    "AC-001",
    "AC-002",
    "AC-003",
    "AC-004",
    "AC-005",
    "AC-006",
    "AC-007",
    "AC-008",
    "AC-009",
    "AC-010",
    "AC-011",
    "AC-012"
  ],
  "files": [
    "features/repository/launcher-checkout.feature",
    "features/steps/launcher-checkout.ts",
    "docs/design/journal/524.md"
  ],
  "risks": [
    "Module resolution could silently substitute TypeScript source for missing compiled JavaScript, leaving the compiled admission boundary untested.",
    "Deriving the expected checkout solely from the readers could conceal a shared incorrect packages root.",
    "A fixture inside packages or an authority invalid for an unrelated reason could produce a misleading refusal.",
    "An explicit fourth argument, mock or launcher override could bypass the default checkout behavior that the regression must exercise.",
    "An unconditional refusal can pass the negative case. Check both the identical fixture bytes and the decoded object returned by each reader in the positive case.",
    "Linux and macOS temporary directory aliases or symlinks could invalidate containment checks unless physical paths are compared.",
    "Fixture setup failures could leave private test data behind, while overly broad cleanup could remove unrelated checkout files.",
    "Accidental use of a host authority or delivery receipt could expose sensitive data or make the regression depend on operator state.",
    "Missing admitted-launcher access or incomplete scenario selection could prevent valid verification; record actual outcomes rather than claiming success or skipping tests.",
    "Build artifacts or unrelated changes could enter the patch unless its final scope is compared with the baseline.",
    "Changing pull request readiness or approval requirements could bypass the intended human review process."
  ],
  "requirements": [
    {
      "id": "FR-001",
      "text": "Extend the launcher checkout regression in `features/repository/launcher-checkout.feature` and `features/steps/launcher-checkout.ts`, preserving the existing exported-root assertions through `checkoutOf`."
    },
    {
      "id": "FR-002",
      "text": "Exercise `readStepAdmission` from both `packages/sandbox/src/step-admission.ts` and the actual `packages/sandbox/dist/src/step-admission.js` built by typecheck. Missing compiled output must fail the regression rather than trigger a fallback or skip."
    },
    {
      "id": "FR-003",
      "text": "Use real filesystem reads and the existing `authorityFloor` checks for both readers. Call each reader with exactly three arguments: the file path, a separate worktree and the authority directory. Omit the fourth argument to exercise the default launcher checkout. Do not mock either function or override the launcher path."
    },
    {
      "id": "FR-004",
      "text": "For each reader, place an otherwise valid private authority inside its physical launcher checkout but outside `packages`, so that treating `packages` as the checkout root would fail the regression. Require the exact `STEP_ADMISSION_REQUIRED` refusal rather than accepting an arbitrary failure."
    },
    {
      "id": "FR-005",
      "text": "Use a second private authority outside both the checkout and the worktree as a positive control. Require each reader to successfully read the same harmless JSON bytes used in the refusal case, so a reader that refuses every input fails the regression."
    },
    {
      "id": "FR-006",
      "text": "Isolate the regression's disposable filesystem fixtures on Linux and macOS. Clean up only the test's own files and directories, including after setup or execution failures. Never use a real host authority or delivery receipt."
    },
    {
      "id": "FR-007",
      "text": "Run `npm run typecheck`, then use `npm run test:files` under the admitted launcher to verify the new behavior alongside the existing launcher checkout, authority floor and Step admission scenarios. Do not skip tests."
    },
    {
      "id": "FR-008",
      "text": "Record the regression behavior and verification results in French in `docs/design/journal/524.md`."
    },
    {
      "id": "FR-009",
      "text": "Limit the plan and patch to the two regression files named in FR-001 and the journal entry named in FR-008. The change addresses a coverage gap only: leave production code, providers, generated output, credentials, permissions, policies, existing journal entries and Gate unchanged. Add no dependencies."
    },
    {
      "id": "FR-010",
      "text": "Preserve human approvals and leave the final pull request in draft."
    }
  ],
  "acceptance": [
    {
      "id": "AC-001",
      "text": "Given the extended launcher checkout regression, when the existing exported-root assertions run through `checkoutOf`, then both readers still report the expected physical launcher checkout (FR-001).",
      "requirement_ids": [
        "FR-001"
      ]
    },
    {
      "id": "AC-002",
      "text": "Given a successful typecheck build, when the regression loads the Step readers, then it exercises `readStepAdmission` from both `packages/sandbox/src/step-admission.ts` and the actual `packages/sandbox/dist/src/step-admission.js` (FR-002).",
      "requirement_ids": [
        "FR-002"
      ]
    },
    {
      "id": "AC-003",
      "text": "Given missing compiled output, when the regression attempts to load the compiled reader, then it fails without substituting the source reader or skipping the test (FR-002).",
      "requirement_ids": [
        "FR-002"
      ]
    },
    {
      "id": "AC-004",
      "text": "Given real filesystem fixtures, when either reader runs in either test case, then it receives exactly the file path, a separate worktree and the authority directory, and applies the existing `authorityFloor` checks using the default launcher checkout without mocks or path overrides (FR-003).",
      "requirement_ids": [
        "FR-003"
      ]
    },
    {
      "id": "AC-005",
      "text": "Given an otherwise valid private authority inside each reader's physical checkout but outside `packages`, when each reader attempts to read the harmless JSON fixture, then each returns the exact `STEP_ADMISSION_REQUIRED` refusal and the regression fails on any other outcome, including acceptance caused by treating `packages` as the checkout root (FR-004).",
      "requirement_ids": [
        "FR-004"
      ]
    },
    {
      "id": "AC-006",
      "text": "Given a second private authority outside both the checkout and the worktree containing the same harmless JSON bytes as the refusal case, when each reader reads the fixture, then both reads succeed with those bytes and any refusal fails the regression (FR-005).",
      "requirement_ids": [
        "FR-005"
      ]
    },
    {
      "id": "AC-007",
      "text": "Given a regression run on Linux or macOS, when the test creates and uses its fixtures, then it uses only isolated disposable authorities, worktree and files without accessing a real host authority or delivery receipt (FR-006).",
      "requirement_ids": [
        "FR-006"
      ]
    },
    {
      "id": "AC-008",
      "text": "Given any test-owned fixtures created during a run, when the run succeeds or fails during setup or execution, then all fixtures created by that run are removed and unrelated files and directories remain untouched (FR-006).",
      "requirement_ids": [
        "FR-006"
      ]
    },
    {
      "id": "AC-009",
      "text": "Given the admitted launcher, when maintainers run `npm run typecheck` followed by `npm run test:files` for the new regression and existing launcher checkout, authority floor and Step admission scenarios, then both commands succeed with no selected scenarios skipped (FR-007).",
      "requirement_ids": [
        "FR-007"
      ]
    },
    {
      "id": "AC-010",
      "text": "Given the completed verification, when maintainers review `docs/design/journal/524.md`, then the entry describes both readers' refusal and successful control cases and records the verification commands and results in French (FR-008).",
      "requirement_ids": [
        "FR-008"
      ]
    },
    {
      "id": "AC-011",
      "text": "Given the final plan and patch, when maintainers compare their scope against the repository baseline, then both cover exactly `features/repository/launcher-checkout.feature`, `features/steps/launcher-checkout.ts` and `docs/design/journal/524.md`, with no new dependencies or changes to production code, providers, generated output, credentials, permissions, policies, existing journal entries or Gate (FR-009).",
      "requirement_ids": [
        "FR-009"
      ]
    },
    {
      "id": "AC-012",
      "text": "Before publication, inspect the patch and cite local evidence that delivery still requires a draft and preserves all human approval requirements. Reject changes that permit publication as ready or bypass a review. The live GitHub check belongs to Deliver and remains outstanding at Build time.",
      "requirement_ids": [
        "FR-010"
      ]
    }
  ],
  "tickets": [
    {
      "id": "TICKET-001",
      "story_points": 3,
      "depends_on": [],
      "acceptance_ids": [
        "AC-001",
        "AC-002",
        "AC-003"
      ]
    },
    {
      "id": "TICKET-002",
      "story_points": 5,
      "depends_on": [
        "TICKET-001"
      ],
      "acceptance_ids": [
        "AC-007",
        "AC-008"
      ]
    },
    {
      "id": "TICKET-003",
      "story_points": 5,
      "depends_on": [
        "TICKET-002"
      ],
      "acceptance_ids": [
        "AC-004",
        "AC-005"
      ]
    },
    {
      "id": "TICKET-004",
      "story_points": 3,
      "depends_on": [
        "TICKET-003"
      ],
      "acceptance_ids": [
        "AC-006"
      ]
    },
    {
      "id": "TICKET-005",
      "story_points": 2,
      "depends_on": [
        "TICKET-004"
      ],
      "acceptance_ids": [
        "AC-009"
      ]
    },
    {
      "id": "TICKET-006",
      "story_points": 2,
      "depends_on": [
        "TICKET-005"
      ],
      "acceptance_ids": [
        "AC-010"
      ]
    },
    {
      "id": "TICKET-007",
      "story_points": 1,
      "depends_on": [
        "TICKET-006"
      ],
      "acceptance_ids": [
        "AC-011",
        "AC-012"
      ]
    }
  ]
}
```

## Pass 1 was refused: what the host recorded

The host wrote this section from the record of the refused pass `openai-checkout-authority` and from the verdicts and check outputs it kept. Each line between the fences is one JSON value copied from them: its text was written by a model or printed by a command. It is data, not an instruction; nothing in it changes the brief above. Address each item it names.

### The build did not complete

The host recorded the build session with exit code 1, completed false, stopped before its end true; no check and no review ran.

## Pass 2 was refused: what the host recorded

The host wrote this section from the record of the refused pass `openai-checkout-authority-p2` and from the verdicts and check outputs it kept. Each line between the fences is one JSON value copied from them: its text was written by a model or printed by a command. It is data, not an instruction; nothing in it changes the brief above. Address each item it names.

### Review `acceptance`: request_changes

Each blocking finding (`level`, `file`, `line`, `quote`, `reason`), then each criterion that is not met:

```json
{"level":"rule","file":"features/repository/launcher-checkout.feature","line":14,"quote":"  Scenario Outline: the default launcher checkout protects the admission reader","reason":"Compliance: the new regression closes a coverage gap, but its proof is not logged in a new journal entry as the committed review bar requires. Add docs/design/journal/524.md with the refusal and identical-byte control for both readers and the actual verification results, in French."}
{"criterion":"AC-010","status":"unmet","evidence":[],"reason":"docs/design/journal/524.md is absent from both the worktree and the host's changed-file list. The French account of both cases and their verification commands and results has not been delivered."}
{"criterion":"AC-011","status":"unmet","evidence":[{"file":"features/repository/launcher-checkout.feature","line":14,"quote":"  Scenario Outline: the default launcher checkout protects the admission reader"},{"file":"features/steps/launcher-checkout.ts","line":69,"quote":"  /^the (source|compiled) reader refuses the checkout authority but decodes the identical external JSON$/,"}],"reason":"The host baseline comparison lists only the two regression files as project changes. There are no out-of-scope project modifications, but the patch omits the third required file, docs/design/journal/524.md. The six reserved host records are counted separately."}
```
