---
paths:
  - 'packages/sandbox/**'
  - '.github/**'
---

# Sandbox and CI rules

- `srt` profiles (`packages/sandbox/profiles/*.json`) are security floors: keep closed network allow-lists, a closed `allowWrite`, and the `denyRead` over credentials and `~/.config/architect-os`. Keep the writes that `builder` denies (`.git`, `steps/`, `reflection/`, `settings.json`) and the `settings.json` that `reviewer` denies.
- Never place credentials in sandboxes, workers, logs, or tests. Only `modules/broker` and the host auth proxy hold model credentials.
- Every CI workflow pins actions to exact SHAs and names a fixed OS release (`ubuntu-24.04`), never `-latest`.
- Workflows running `anthropics/claude-code-action` install `/etc/claude-code/managed-settings.json` from the run commit, keep `disableAutoMode: "disable"` and `disableBypassPermissionsMode: "disable"`, wait for `settings` and `bubblewrap` proof steps, and keep model jobs read-only separate from publisher jobs. `claude-review.yml` (and Step reviews via destination commit) read `REVIEW.md` from `main` — never from the PR head — while `claude.yml`, `claude-security-review.yml`, `bands.yml`, and `codebase-scan-part.yml` run their own default-branch instructions and schemas.
- Never add a hook or another command to `.claude/settings.json`: a sandboxed build can rewrite what it would run with the developer's rights (`features/descriptive/claude-settings.feature`).
- Never commit `.mcp.json` at repository root (`features/descriptive/subprocess-token.feature`).
- After changing `.github/workflows/gate.yml`, run `./aos -- npm run workflow:gate-push`. After changing `packages/sandbox/profiles/` or `docs/diagrams/architecture/isolation.json`, run `./aos -- npm run diagram:isolation`.
- Verify any SDK call in the installed `.d.ts` and cite it; consult `docs/claude-code-watch.md` before moving a pin.
- Consult `docs/THREAT-MODEL.md` first, and targeted sections of `docs/infrastructure.md` only when needed.
