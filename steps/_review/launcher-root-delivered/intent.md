# Intent: The compiled reader of a Step receipt names the right launcher checkout

Author: Architect OS maintainers
Status: ready

## Problem

The constant `packages/sandbox/src/step-admission.ts::LAUNCHER_CHECKOUT` is the root of the checkout that the reader of a Step receipt is read from. The function `packages/sandbox/src/step-admission.ts::readStepAdmission` uses it to refuse an authority that lies inside that checkout.

The constant is computed by going up three directories from the module. That is right for the source file. The build writes the same module to `packages/sandbox/dist/src/step-admission.js`, one directory deeper, and there the constant names the directory "packages" instead of the root. Issue 307 records this fault. The compiled module is loaded today: the export "." of `packages/sandbox/package.json` opens the compiled index, which reaches it through other modules. No effect of the fault is established: the two callers of `readStepAdmission` that leave this default in place, `packages/sandbox/src/step-tool.ts::stepDependencies` and `scripts/hosted-build-result.mjs::verifyHostedCommit`, get the constant from the source file when their commands run.

The same fault was already corrected in `packages/sandbox/src/code-tool.ts::PKG`, which starts from the manifest of the package, found with the function findPackageJSON of the module "node:module".

## Proposed outcome

1. `LAUNCHER_CHECKOUT` is computed from the manifest of the sandbox package, found with findPackageJSON as `PKG` does, and is the directory two levels above the one that holds this manifest.
2. Loaded from its source file and loaded from its compiled file, the module gives the same `LAUNCHER_CHECKOUT`: the root of the checkout.

One new scenario proves outcome 2. It loads both files, and compares each of the two values with the root of the checkout, which its step finds from its own location. It fails on the present code, where the compiled file gives the directory "packages", and passes after the change.

## Affected users and systems

The maintainers of Architect OS. No command, no message and no document for users changes.

These files exist in the repository today, and the change relies on them:

- `packages/sandbox/src/step-admission.ts` is the only production file to change: the constant and its import.
- `packages/sandbox/package.json` is the manifest of the sandbox package. It does not change.
- `packages/sandbox/features/authority-floor.feature` holds the scenario "The reader of a receipt takes as its launcher the checkout this package is read from", and the scenarios that refuse an authority inside the launcher checkout. They do not change and still pass.
- `features/repository/repository.feature` is a scenario file of the directory that the new one joins. The scenarios of that directory run after the build, so the compiled file is there.
- `cucumber.mjs` does not change. It takes the scenario files from the pattern "features/**/*.feature" and their steps from the pattern "features/steps/**/*.ts", so it finds the two new files of the change without an edit.
- `features/steps` is the directory of those steps.

Files to add:

- `features/repository/launcher-checkout.feature`, with the new scenario.
- `features/steps/launcher-checkout.ts`, with its steps.
- `docs/design/journal/485.md`, the journal of this change, in French. The directory `docs/design/journal` exists and holds one numbered file for each journal; no file has the number 485 today.

Two commands of the `package.json` at the root exist today. "npm run typecheck" runs "tsc -b", which writes the compiled file. "npm run test:files", followed by the path of a scenario file, runs `scripts/test-files.mjs`, which plays that file and builds nothing.

## Constraints

Scope is low. Change nothing else: the refusals and their codes, the exports of the package, the parameters of the reader and the other modules stay as they are. Add no dependency, no setting and no other way to find the root. A missing manifest is out of scope: the package cannot be installed without it, and `PKG` rests on the same fact.