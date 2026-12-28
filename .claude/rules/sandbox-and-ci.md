---
paths:
  - 'packages/sandbox/**'
  - '.github/**'
---

# Sandbox and CI rules

- The profiles of `packages/sandbox/profiles/` are security floors, and each one differs: read the profile before you say what it denies. One that reads, writes or reaches more needs its reason in the journal and its scenario in `features/sandbox/`.
- Pin a third-party action to a commit, and name the release of a runner, never `-latest`.
- Before you change a workflow, read its section in `docs/infrastructure.md`: it says which commit its files come from, what its jobs may do and why.
- Never commit `.mcp.json` at the repository root (`features/descriptive/subprocess-token.feature`).
- Never add a hook or another command to `.claude/settings.json`: a sandboxed build can rewrite what it would run with the developer's rights (`features/descriptive/claude-settings.feature`).
- After a change of `.github/workflows/gate.yml`, run `./aos -- npm run workflow:gate-push`. After a change of `packages/sandbox/profiles/` or `docs/diagrams/architecture/isolation.json`, run `./aos -- npm run diagram:isolation`.
