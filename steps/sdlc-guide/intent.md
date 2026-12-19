# Intent: Follow one change through GitHub
Author: Codex for the Architect OS maintainers
Status: ready

## Problem
An operator following a change across several pull requests has to read workflow code to tell which merge was accepted, what should run next and when a human decision is needed. A green check alone can be mistaken for a completed stage.

## Proposed outcome
Add one worked example to the operating guide. Let an operator trace Intent, Spec, Plan and Build from the GitHub pull requests and checks, identify the accepted commit, and tell when the final pull request can be reviewed. Explain how a merged revert affects the next decision and how to recognize a stopped run. Distinguish implemented behavior from steps that still await validation.

## Affected users and systems
Architect OS maintainers and reviewers using GitHub. The only product file to change is docs/operating.md.

## Constraints
Low scope. Keep the existing guide intact. Check names and actions against the repository. Preserve human review and merge decisions. Do not change runtime code, workflow files, permissions, secrets or billing settings. Do not require terminal commands between stages.
