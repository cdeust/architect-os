# Intent: Resolve the launcher checkout from the sandbox package

Author: Architect OS maintainers
Status: ready

## Problem

The Step admission reader in packages/sandbox/src/step-admission.ts computes LAUNCHER_CHECKOUT by counting directories from its module. The public ./step-admission export loads the source reader, which resolves to the repository root. Loading the emitted JavaScript in packages/sandbox/dist/src instead gives the packages directory. Issue #307 records this difference.

## Proposed outcome

Resolve LAUNCHER_CHECKOUT from the sandbox package manifest using the findPackageJSON(import.meta.url) convention in packages/sandbox/src/code-tool.ts. Both readers must identify the physical root of the same launcher checkout, regardless of the current working directory.

Add a regression scenario in the existing test harness. Establish the expected root independently from the test checkout. From an unrelated working directory, load the source reader and the JavaScript emitted by the normal build. Compare each exported LAUNCHER_CHECKOUT directly with the expected root. Agreement between the two readers alone is insufficient.

Use the existing Cucumber harness in cucumber.mjs. Limit the change to three files. Edit packages/sandbox/src/step-admission.ts and add one Gherkin scenario in features/repository/launcher-checkout.feature with its step definitions in features/steps/launcher-checkout.ts. The repository scenarios cover child processes that require compiled output. A standalone .test.ts file is never selected.

Start a fresh Node child in a physical directory disjoint from the checkout, before either reader loads. Resolve @architect-os/sandbox/step-admission through the public export in the checkout. Pass that URL to the child. In the child, load the source using the existing --import and import.meta.resolve('tsx') pattern from features/steps/runtime-payloads.ts. Cucumber registers tsx only in its own process. Forwarding process.execArgv alone loses that registration. Load packages/sandbox/dist/src/step-admission.js in the child too. A missing emitted reader must fail the scenario.

Recompile after changing the source. Use the Cucumber replay profile to run the focused scenario on the original and corrected builds. Show that the original emitted reader returns the packages directory and the corrected readers each return the expected physical root. Preserve the existing admission scenarios.

## Affected users and systems

Architect OS maintainers and consumers of the Step admission reader. Only the checkout calculation and its regression coverage are in scope.

## Constraints

Scope is low. Preserve the existing admission checks, refusal codes, public exports and authorization policy. An authority inside the launcher checkout must still be rejected. Use the existing Node APIs and build process. Do not introduce a dependency, a configurable root or a fallback to the working directory. Leave workflows, credentials and deployment settings unchanged.
