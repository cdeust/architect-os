# Approved plan inputs

Use the following record as planning data.

```json
{
  "run_id": "run_mya6wdj9_bjaxcb",
  "step": "launcher-root-delivered",
  "objective": "Deliver the change as five parts with explained interactions, on exactly four paths. Part 1, the locator: in packages/sandbox/src/step-admission.ts, LAUNCHER_CHECKOUT is computed from the manifest packages/sandbox/package.json found with findPackageJSON of node:module, as code-tool.ts PKG does, and is the directory two levels above the directory that holds this manifest. The computation that goes up three directories from the module is removed. No other root finder, guard, fallback or refusal code is added. The edit touches only the constant and its import (FR-001, FR-002, FR-004, FR-005). Part 2, the build artifact: npm run typecheck writes packages/sandbox/dist/src/step-admission.js one directory deeper than the source. This depth difference is the force behind the fault, and the manifest is the anchor that both depths share (FR-003, NFR-001). Part 3, the independent oracle: features/steps/launcher-checkout.ts finds the expected root from its own location, two directories above features/steps, and never from the sandbox package (FR-008). Part 4, the witness: features/repository/launcher-checkout.feature holds exactly one scenario. Its When step loads both the source file and the compiled file and reads LAUNCHER_CHECKOUT from each. Two separate Then steps follow, source first and compiled second, each comparing one value strictly with the oracle and naming its file in the failure message. The steps do not build, write or reach the network, and a missing compiled file makes the When step fail at load. cucumber.mjs is not edited because its existing patterns find both files (FR-006, FR-007, FR-009, FR-010, FR-011, NFR-004). Part 5, the record: docs/design/journal/485.md, in French, describes this change (FR-013). Order follows the tickets: witness and oracle first (TICKET-001), observed red on the unchanged constant (TICKET-002), then the locator (TICKET-003), then green plus the unedited authority-floor scenarios (TICKET-004), then the journal and the four-path check (TICKET-005). Everything else is unaffected because the name, export and value at source depth of LAUNCHER_CHECKOUT stay the same, so readStepAdmission, its refusals and codes, the package exports, step-tool.ts, hosted-build-result.mjs, the manifests and test-files.mjs need no edit (FR-012, FR-014, NFR-002, NFR-003).",
  "verification": "AC-001: run git diff of packages/sandbox/src/step-admission.ts against the base commit and read it. Check that LAUNCHER_CHECKOUT is derived from findPackageJSON imported from node:module in the same call form as code-tool.ts PKG, and is the directory two levels above the directory of that manifest. Check that the three-directories-up computation from the module is gone, and that no other root finder, no guard, no fallback and no refusal code for a missing manifest appears. AC-002: with the change applied and cucumber.mjs showing no diff, run npm run typecheck and check exit code 0 and that packages/sandbox/dist/src/step-admission.js exists. Then run npm run test:files features/repository/launcher-checkout.feature and check that exactly one scenario is found and passes, with the source step and the compiled step each passing a strict equality against the root that the step file computes from its own location. Read the step file to confirm that the expected root comes only from its own location and that both files are loaded. AC-003: in a scratch tree holding the two new files and step-admission.ts identical to the base commit, run npm run typecheck, then npm run test:files features/repository/launcher-checkout.feature. Check that the Then step for the source file passes, that the Then step for the compiled file fails, and that the failure message names packages/sandbox/dist/src/step-admission.js and shows a value ending in the directory packages. AC-004: in a scratch tree with the change applied and built, delete packages/sandbox/dist/src/step-admission.js and run npm run test:files features/repository/launcher-checkout.feature. Check that the scenario is reported as failed, that the failing step is the When step with a load error for the compiled file, that the scenario is neither skipped nor passed, and that the compiled file is still absent afterwards, which shows that no build was started. Also read the step file to confirm that it calls no build. AC-005: after npm run typecheck, run git diff against the base commit on packages/sandbox/features/authority-floor.feature and check that it is empty, so the file is byte-identical. Run npm run test:files packages/sandbox/features/authority-floor.feature and check that all scenarios pass, including The reader of a receipt takes as its launcher the checkout this package is read from and every scenario that refuses an authority inside the launcher checkout. Read the diff of step-admission.ts and check that it touches only the constant and its import, and that the name and export of LAUNCHER_CHECKOUT, the parameters of readStepAdmission, its refusals, their codes and every message text are unchanged. AC-006: run git diff --name-status against the base commit and check exactly four lines: M packages/sandbox/src/step-admission.ts, A features/repository/launcher-checkout.feature, A features/steps/launcher-checkout.ts, A docs/design/journal/485.md. Check that no manifest, lockfile, configuration file or other journal file appears, and that the only new import in step-admission.ts comes from node:module. Read 485.md and check that it is written in French and describes this change. AC-007: after one npm run typecheck, run npm run test:files features/repository/launcher-checkout.feature twice in a row and check that both runs give the same result (one scenario passed). Then run git status and check that it shows no new or modified file beyond the four paths of the change.",
  "acceptance_ids": [
    "AC-001",
    "AC-002",
    "AC-003",
    "AC-004",
    "AC-005",
    "AC-006",
    "AC-007"
  ],
  "files": [
    "packages/sandbox/src/step-admission.ts",
    "features/repository/launcher-checkout.feature",
    "features/steps/launcher-checkout.ts",
    "docs/design/journal/485.md"
  ],
  "risks": [
    "Security path: LAUNCHER_CHECKOUT feeds the refusal of an authority inside the checkout in readStepAdmission. A wrong level count would widen or narrow that refusal, so the source value must stay identical and authority-floor.feature must stay green.",
    "findPackageJSON resolves the nearest manifest. If the build ever places a package.json under packages/sandbox/dist, the compiled module would anchor on it and name a wrong root. The new scenario would catch this.",
    "findPackageJSON exists only in recent Node versions. code-tool.ts PKG already relies on it, so the risk is shared, but an older runtime would fail at module load.",
    "A stale packages/sandbox/dist/src/step-admission.js from an earlier build could make the scenario pass or fail for the wrong reason. Each check must follow a fresh npm run typecheck.",
    "The step order matters for AC-003: if the compiled comparison ran before the source one, the source step would be reported as skipped instead of passed.",
    "If the When step catches the load error of the compiled file, or the Then steps fall back to the source value, AC-004 would be broken by a false pass or a skip.",
    "The step file must load the .ts source under the cucumber loader and the .js compiled file by path. A load through the package export would test only one of the two files.",
    "The oracle in features/steps/launcher-checkout.ts counts directories from its own location. Moving the step file later would silently change the expected root.",
    "The scratch-tree checks for AC-003 and AC-004 revert or delete files. Done in the working tree by mistake, they could leave a reverted constant or a missing compiled file behind.",
    "If packages/sandbox/dist is not ignored by git, the build output would appear in git status and blur the AC-007 and AC-006 measurements. This needs checking before relying on them.",
    "Formatting or unrelated tidying in step-admission.ts would break the limit to the constant and its import, and could alter a message text (FR-004, NFR-003).",
    "The journal number 485 must stay free. If another change adds 485.md first, the path would be modified instead of added, and the four-path check would fail."
  ],
  "requirements": [
    {
      "id": "FR-001",
      "text": "`packages/sandbox/src/step-admission.ts` finds the manifest `packages/sandbox/package.json` with findPackageJSON of \"node:module\", in the same way as `packages/sandbox/src/code-tool.ts::PKG`."
    },
    {
      "id": "FR-002",
      "text": "`LAUNCHER_CHECKOUT` is the directory two levels above the directory that holds the manifest of FR-001. The computation that goes up three directories from the module is removed, and no other way to find the root is added."
    },
    {
      "id": "FR-003",
      "text": "Loaded from `packages/sandbox/src/step-admission.ts` and loaded from `packages/sandbox/dist/src/step-admission.js`, the module gives the same `LAUNCHER_CHECKOUT`: the root of the checkout."
    },
    {
      "id": "FR-004",
      "text": "The edit of `step-admission.ts` is limited to the constant and its import. The name and the export of `LAUNCHER_CHECKOUT`, the parameters of `readStepAdmission`, its refusals and their codes, and the exports of the package stay identical."
    },
    {
      "id": "FR-005",
      "text": "A missing manifest gets no handling: the change adds no guard, no fallback and no refusal code for it. The module then behaves as `PKG` does in that case, since both rest on the same call of findPackageJSON."
    },
    {
      "id": "FR-006",
      "text": "`features/repository/launcher-checkout.feature` is added and holds exactly one scenario, which states that the source file and the compiled file both give the root of the checkout as `LAUNCHER_CHECKOUT`."
    },
    {
      "id": "FR-007",
      "text": "`features/steps/launcher-checkout.ts` is added and holds the steps of FR-006. The steps load both `packages/sandbox/src/step-admission.ts` and `packages/sandbox/dist/src/step-admission.js`, and read `LAUNCHER_CHECKOUT` from each."
    },
    {
      "id": "FR-008",
      "text": "The steps of FR-007 find the expected root from the location of the step file itself, never from `LAUNCHER_CHECKOUT` or from another export of the sandbox package. They compare each of the two values with this root separately, so that a failure names the file that gave the wrong value."
    },
    {
      "id": "FR-009",
      "text": "The scenario of FR-006 fails on the unchanged `step-admission.ts`, on the compiled value only, which is the directory \"packages\". It passes once FR-002 is in place."
    },
    {
      "id": "FR-010",
      "text": "The steps of FR-007 do not build. The scenario reads the compiled file that \"npm run typecheck\" has written. If that file is absent, the scenario fails when it loads the file; it is never skipped and never passes on the source value alone."
    },
    {
      "id": "FR-011",
      "text": "`cucumber.mjs` is not edited. The files of FR-006 and FR-007 are found by its patterns \"features//*.feature\" and \"features/steps//*.ts\"."
    },
    {
      "id": "FR-012",
      "text": "`packages/sandbox/features/authority-floor.feature` is not edited and all its scenarios pass after the change. They include \"The reader of a receipt takes as its launcher the checkout this package is read from\" and the scenarios that refuse an authority inside the launcher checkout."
    },
    {
      "id": "FR-013",
      "text": "`docs/design/journal/485.md` is added, written in French, and describes this change. No other file of `docs/design/journal` is modified."
    },
    {
      "id": "FR-014",
      "text": "The change holds exactly four paths: `packages/sandbox/src/step-admission.ts` modified, and the files of FR-006, FR-007 and FR-013 added. `packages/sandbox/package.json`, the root `package.json`, `packages/sandbox/src/code-tool.ts`, `packages/sandbox/src/step-tool.ts`, `scripts/hosted-build-result.mjs` and `scripts/test-files.mjs` are not edited."
    },
    {
      "id": "NFR-001",
      "text": "Build: \"npm run typecheck\" (\"tsc -b\") ends with exit code 0 and writes `packages/sandbox/dist/src/step-admission.js`. Measurement: the exit code of the command and the presence of the file after it."
    },
    {
      "id": "NFR-002",
      "text": "Dependencies and settings: the change adds none. The only new import in `step-admission.ts` comes from \"node:module\", a module of Node. Measurement: the diff holds no manifest, no lockfile and no configuration file."
    },
    {
      "id": "NFR-003",
      "text": "User surface: no command, no message and no document for users changes. Measurement: the list of paths of FR-014 holds no such file, and the diff of `step-admission.ts` changes no message text."
    },
    {
      "id": "NFR-004",
      "text": "Determinism: the steps of FR-007 write no file, start no build and reach no network; two runs on the same tree give the same result. Measurement: \"npm run test:files features/repository/launcher-checkout.feature\" is run twice after one \"npm run typecheck\"; both runs give the same result, and \"git status\" shows no new or modified file after them."
    }
  ],
  "acceptance": [
    {
      "id": "AC-001",
      "text": "Given the diff of `packages/sandbox/src/step-admission.ts` against the base commit, when a maintainer reviews it, then `LAUNCHER_CHECKOUT` is the directory two levels above the one that holds the manifest found with findPackageJSON of `node:module`, as `PKG` does, and no computation from the directory of the module, no other way to find the root, and no guard, fallback or refusal code for a missing manifest is present (FR-001, FR-002, FR-005).",
      "requirement_ids": [
        "FR-001",
        "FR-002",
        "FR-005"
      ]
    },
    {
      "id": "AC-002",
      "text": "Given the changed constant, the two new files `features/repository/launcher-checkout.feature` and `features/steps/launcher-checkout.ts`, an unedited `cucumber.mjs`, and a build that ended with exit code 0 and wrote `packages/sandbox/dist/src/step-admission.js`, when a maintainer plays `features/repository/launcher-checkout.feature`, then its single scenario is found and passes: the value loaded from the source file and the value loaded from the compiled file each strictly equal the root that the step file computes from its own location (FR-003, FR-006, FR-007, FR-008, FR-011, NFR-001).",
      "requirement_ids": [
        "FR-003",
        "FR-006",
        "FR-007",
        "FR-008",
        "FR-011",
        "NFR-001"
      ]
    },
    {
      "id": "AC-003",
      "text": "Given the two new files added to a tree whose `step-admission.ts` is unchanged from the base commit, and a build, when a maintainer plays the new scenario file, then the step for the source file passes, the step for the compiled file fails, and the failure message names the compiled file and shows a value that ends in the directory `packages` (FR-009).",
      "requirement_ids": [
        "FR-009"
      ]
    },
    {
      "id": "AC-004",
      "text": "Given a scratch tree with the change applied and `packages/sandbox/dist/src/step-admission.js` deleted, when a maintainer plays the new scenario file, then the scenario fails in its When step while loading the compiled file, no build is started, and the scenario is reported neither as skipped nor as passed (FR-010).",
      "requirement_ids": [
        "FR-010"
      ]
    },
    {
      "id": "AC-005",
      "text": "Given the change applied and a build, when a maintainer plays `packages/sandbox/features/authority-floor.feature` and reviews the diff, then that file is byte-identical to the base commit and all its scenarios pass, including `The reader of a receipt takes as its launcher the checkout this package is read from` and those that refuse an authority inside the launcher checkout; and the diff of `step-admission.ts` touches only the constant and its import, with the name and export of `LAUNCHER_CHECKOUT`, the parameters of `readStepAdmission`, its refusals, their codes and every message text unchanged (FR-004, FR-012, NFR-003).",
      "requirement_ids": [
        "FR-004",
        "FR-012",
        "NFR-003"
      ]
    },
    {
      "id": "AC-006",
      "text": "Given the complete change, when a maintainer runs `git diff --name-status` against the base commit, then the list holds exactly four paths: `packages/sandbox/src/step-admission.ts` modified, and `features/repository/launcher-checkout.feature`, `features/steps/launcher-checkout.ts` and `docs/design/journal/485.md` added; no manifest, lockfile, configuration file or other journal file appears; the only new import in `step-admission.ts` comes from `node:module`; and `485.md` is written in French and describes this change (FR-013, FR-014, NFR-002).",
      "requirement_ids": [
        "FR-013",
        "FR-014",
        "NFR-002"
      ]
    },
    {
      "id": "AC-007",
      "text": "Given the change applied and one build, when a maintainer plays the new scenario file twice in a row, then both runs give the same result, and `git status` after them shows no new or modified file beyond the four paths of the change (NFR-004).",
      "requirement_ids": [
        "NFR-004"
      ]
    }
  ],
  "tickets": [
    {
      "id": "TICKET-001",
      "story_points": 3,
      "depends_on": [],
      "acceptance_ids": [
        "AC-004"
      ]
    },
    {
      "id": "TICKET-002",
      "story_points": 1,
      "depends_on": [
        "TICKET-001"
      ],
      "acceptance_ids": [
        "AC-003"
      ]
    },
    {
      "id": "TICKET-003",
      "story_points": 2,
      "depends_on": [
        "TICKET-002"
      ],
      "acceptance_ids": [
        "AC-001"
      ]
    },
    {
      "id": "TICKET-004",
      "story_points": 2,
      "depends_on": [
        "TICKET-001",
        "TICKET-003"
      ],
      "acceptance_ids": [
        "AC-002",
        "AC-005",
        "AC-007"
      ]
    },
    {
      "id": "TICKET-005",
      "story_points": 1,
      "depends_on": [
        "TICKET-004"
      ],
      "acceptance_ids": [
        "AC-006"
      ]
    }
  ]
}
```
