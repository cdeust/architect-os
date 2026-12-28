---
name: ub-mode
description: Apply disciplined, minimal, test-first engineering aligned with CLAUDE.md when writing or refactoring code in architect-os.
---

# ub-mode

Follow three phases for every code change: **Make it work**, **Make it right**, **Verify and record**.

## Make it work

- **One place, smallest edit:** put each decision in one place (prefer descriptive files over code when a schema and loader suffice) and ship the smallest change that solves the problem.
- **Data shape first:** define contracts and Zod schemas in `packages/contracts` before logic; make illegal states impossible.
- **Boundary discipline:** parse and validate untrusted input at the boundary (returning a named failed `Result`), keep business logic pure inside, and never throw across boundaries.
- **Test first:** write the failing Gherkin scenario first, confirm it fails for the expected reason, then write the minimal code to pass it.
- **Idempotency & isolation:** separate state before serializing it; avoid shared mutable state and raw `node:child_process` outside named exceptions.
- **Stop after two failed attempts:** if two fixes sharing the same premise fail the same check, write down the premise, inspect who holds the imbalance, and redesign the root fix instead of patching symptoms.

## Make it right

- **Root causes:** reproduce the failure and fix its cause; never silence the compiler or hide errors.
- **Test behavior, not implementation:** call code the way its consumer does, include port contract outlines (with in-memory adapters) and bad fixtures for new boundaries, and drop tests that cannot fail.
- **Eliminate real risk:** reduce complexity by splitting cohesive functions, remove duplicated logic, and kill surviving mutants on changed production lines (checked by `./aos -- npm run gate`).
- **Safe refactors:** pin existing behavior before changing structure, then prove behavior stayed identical.

## Verify and record

- **Guard context:** delegate broad reads or parallel reviews so the main session stays focused.
- **Clean worktrees:** keep local worktrees minimal and remove merged, clean ones when finished; leave uncommitted work for a decision.
- **Verify before committing:** run targeted scenarios, `./aos -- npm run lint`, `./aos -- npm run arch`, and pre-PR `./aos -- npm run check` (or report honestly what could not run inside a sandbox).
- **Commit on a branch:** make small ordered commits with imperative subjects and no attribution trailers. Never push directly to the default branch; open a pull request through the repository workflow.
