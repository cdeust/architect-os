# Intent: Resolve the launcher checkout from the sandbox package

Author: Architect OS maintainers
Status: ready

## Problem

The Step admission reader in packages/sandbox/src/step-admission.ts computes LAUNCHER_CHECKOUT by counting directories from its module. The public ./step-admission export loads the source reader, which resolves to the repository root. Loading the emitted JavaScript in packages/sandbox/dist/src instead gives the packages directory. Issue #307 records this difference.

## Proposed outcome

Resolve LAUNCHER_CHECKOUT from the sandbox package manifest using the findPackageJSON(import.meta.url) convention in packages/sandbox/src/code-tool.ts. Both readers must identify the physical root of the same launcher checkout, regardless of the current working directory.

Add a regression scenario in the existing test harness. Establish the expected root independently from the test checkout. From an unrelated working directory, load the source reader and the JavaScript emitted by the normal build. Compare each exported LAUNCHER_CHECKOUT directly with the expected root. Agreement between the two readers alone is insufficient.

## Affected users and systems

Architect OS maintainers and consumers of the Step admission reader. Only the checkout calculation and its regression coverage are in scope.

## Constraints

Scope is low. Preserve the existing admission checks, refusal codes, public exports and authorization policy. An authority inside the launcher checkout must still be rejected. Use the existing Node APIs and build process. Do not introduce a dependency, a configurable root or a fallback to the working directory. Leave workflows, credentials and deployment settings unchanged.
