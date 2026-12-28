---
name: verify
description: Verify changes in architect-os with targeted Gherkin scenarios, lint, architecture checks, generated artifact checks, and pre-PR gates.
argument-hint: '[feature-file-or-scope]'
---

# Verify architect-os changes

Run the smallest verification loop that proves the change, then escalate to the full check or gate before opening a PR. Every repository command runs through `./aos --` (`ARCHITECT_OS_RUNTIME_ROOT` must be exported; see `docs/workstation.md`). Never run bare `npx cucumber-js` (it adds the whole suite).

## Workflow

1. **Targeted scenarios** (first and fastest):
   - `./aos -- npm run test:files -- <file.feature>[:line]...`
   - Inside an `srt` build sandbox where `./aos` cannot nest sandboxes or start Postgres/Stryker, use `npx cucumber-js --profile replay <file>...` only for replayable scenarios and list everything else as not run.
2. **Formatting, types, and layer boundaries**:
   - `./aos -- npm run lint` (`format:check` + strict `typecheck`)
   - `./aos -- npm run arch` (`dependency-cruiser`)
3. **Generated artifacts** — regenerate only when their sources changed:
   - `docs/diagrams/architecture/` -> `./aos -- npm run diagram:architecture`
   - `packages/sandbox/profiles/` or `docs/diagrams/architecture/isolation.json` -> `./aos -- npm run diagram:isolation`
   - `.github/workflows/gate.yml` -> `./aos -- npm run workflow:gate-push`
   - `tools/plan/intent-form.json` -> `./aos -- npm run intent:template`
   - `rattle/` -> commit first: `./aos -- bash rattle/prove.sh` proves the commit, refuses uncommitted changes of `rattle/`, and runs on Linux x86_64 only. Elsewhere report it as not run: the Gate proves it. Never edit `rattle/tables/*.tsv` by hand.
4. **Full pre-PR checks**:
   - `./aos -- npm run check` (compiles and runs the default Cucumber suite)
   - `./aos -- npm run gate` (includes mutation testing; changed production lines must have zero surviving mutants)

## Reporting

Report every command executed with its exit status and scenario counts. Explicitly mark anything not run (for example nested `features/sandbox/`, `@postgres`, or `gate`) and explain why. Never claim a change passed a check that was not executed.
