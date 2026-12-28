# Product principles

Architect OS turns an approved engineering requirement into an auditable pull request. Humans approve the work up front; isolated sessions plan, build, check, and review it; the host keeps the evidence and stops delivery whenever a required check fails.

## Who it serves

- **Operators and reviewers** who want AI-assisted delivery without blindly trusting generated code, hidden side effects, or unverified test claims.
- **Teams on public or high-assurance repositories** where pull request diffs are untrusted input and merge decisions must rest on deterministic checks, independent review, and explicit human approval.

## Core product promises

1. **Human-first approval:** the operator reads and approves the plain-language Markdown Plan (in a terminal or through explicit GitHub stage approvals) before execution begins. No chat message, piped script, or agent can approve on the operator's behalf.
2. **Auditability over speed:** every accepted or refused pass publishes its brief, checks, review verdicts, cost/token data (when known), and `report.md` under `steps/<name>/`; clean passes commit them with the work branch, while a pass that modifies `steps/` outside its own folder is published without advancing the branch (`PASS_OUTSIDE_CHANGE`).
3. **Fail closed:** missing evidence, undeclared acceptance checks, stale pins, unverified departures, or cut diffs stop the loop with a named refusal instead of guessing or silently degrading.
4. **Reproducible, local-first foundations:** a new operator can verify the host and preview a Plan without a model key, database, or Docker (`docs/first-plan.md`).
5. **Descriptive sources of truth:** diagrams, catalogues, workflow copies, and templates are generated from structured sources so documentation cannot silently drift from the code (`docs/catalogue.md`).

## Key tradeoffs

- **Determinism before autonomy:** in CI and isolated Steps, Auto mode and dynamic hooks stay off (`managed-settings.json`, `srt`). Local interactive development may use user-level Auto mode because GitHub rulesets and required checks remain the real boundary.
- **Smallest verified change before breadth:** each Step targets one bounded change with zero surviving mutants on changed production lines rather than broad speculative refactors.
- **Honest limits over optimistic summaries:** unrun checks, unknown costs, and unverified hosted paths are reported explicitly (`README.md`).

## Non-goals

- Direct pushes or autonomous merges to `main`.
- Running model credentials inside worker sandboxes or exposing raw database access to agents.
- Replacing human product judgment, security triage, or ownership of architectural direction.
- Acting as a general-purpose CI runner or hiding unverified changes behind green labels.
