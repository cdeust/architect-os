# Intent: Resolve the launcher checkout consistently from source and build

Author: Architect OS maintainers
Status: ready

## Problem

The Step admission reader identifies its trusted launcher checkout by counting directories from its module. Loading the compiled module puts the root one level below the actual checkout. That leaves source and compiled consumers with different boundaries for the same repository, as reported in issue #307.

## Proposed outcome

The source and built Step admission readers identify the same physical launcher checkout when loaded from an unrelated working directory. A regression scenario loads both and compares each result with the known checkout root. An authority inside that checkout remains inadmissible.

## Affected users and systems

Architect OS maintainers and consumers of the Step admission reader in packages/sandbox. The test must exercise the emitted JavaScript and the source entry.

## Constraints

Scope is low. Use the existing package discovery convention and Node APIs. Keep every admission check, refusal and public interface intact. Do not introduce a dependency, override the trusted path from the environment, or change authorization policy.
