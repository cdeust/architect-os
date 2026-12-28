---
allowed-tools: Bash(gh pr comment:*),Bash(gh pr diff:*),Bash(gh pr view:*)
argument-hint: '[pr-number]'
description: Review a pull request interactively against REVIEW.md and CLAUDE.md with architecture-reviewer, test-reviewer, and security-reviewer
---

Interactive local review for pull request $ARGUMENTS (or the current PR when none is given). CI review (`claude-review.yml`) runs a single session per diff part without these subagents; keep this command for interactive maintainer reviews only.

Read `CLAUDE.md` first ("What the review must refuse"). Read the review policy from the default branch — never from the head of the PR: use the host-provided copy if present, otherwise `git show origin/main:REVIEW.md`.

Run all three `REVIEW.md` passes — you own the **Bugs** pass yourself, and delegate the remaining passes and test-completeness check in parallel to the dedicated read-only subagents:

- Orchestrator session (**Bugs** pass: logic errors, broken edge cases, subtle regressions, using `packages/sandbox/rubrics/correctness.json`)
- `architecture-reviewer` (**Compliance** pass: layers, `.dependency-cruiser.cjs`, `rattle/`, descriptive files, using `packages/sandbox/rubrics/conformity.json`)
- `security-reviewer` (**Security** pass: STRIDE, `srt` profiles, credentials, SQL, CI trust boundaries, supply chain, using `packages/sandbox/rubrics/security.json`)
- `test-reviewer` (test completeness supporting **Compliance**: Gherkin per layer, port contracts, end-to-end, broken-copy fixtures, mutation discipline)

Instruct each subagent to report only noteworthy findings, tag each finding with its `REVIEW.md` pass (`Bugs`, `Security`, or `Compliance`), distinguish **Important** (blocks: traced defect, leak, or violation of `CLAUDE.md` refusals) from **Nit** (never blocks), cap nits at **3** total (summarizing any remainder as a count), and skip generated/sealed files listed in `REVIEW.md`.

Review the PR diff as GitHub presents it (`gh pr diff`). Do not compare any branch to `main` yourself (no `merge-base`, no moving branch tips, no `update-branch`).

Synthesize the subagents' output, keep only verified noteworthy findings, post concise inline comments for specific issues and a top-level summary, and request changes whenever an item in "What the review must refuse" applies.
