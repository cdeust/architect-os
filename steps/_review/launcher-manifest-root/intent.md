# Intent: Resolve the launcher checkout from the sandbox package

Author: Architect OS maintainers
Status: ready

## Problem

The Step admission reader in packages/sandbox/src/step-admission.ts computes LAUNCHER_CHECKOUT by counting directories from its module. The source entry resolves to the repository root. Loading the emitted JavaScript from packages/sandbox/dist/src resolves to the packages directory instead. Issue #307 records this discrepancy. The current public subpath still uses the source entry.

## Proposed outcome

Resolve the checkout from the sandbox package manifest using the existing findPackageJSON(import.meta.url) convention in packages/sandbox/src/code-tool.ts. A regression scenario loads both the source and emitted Step admission readers from an unrelated working directory. Each must return the independently known physical repository root for LAUNCHER_CHECKOUT. Both paths must continue to reject an authority stored inside that checkout.

## Affected users and systems

Architect OS maintainers and consumers of the sandbox Step admission reader. The change concerns the root calculation and its regression coverage.

## Constraints

Scope is low. Preserve the existing admission checks, refusal codes, public exports and authorization policy. Use the existing Node APIs and test harness. Do not introduce a dependency or an environment override for the trusted path. Do not change any workflow, credential or deployment setting.
