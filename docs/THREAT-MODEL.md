# Threat model

Concise, agent-actionable summary of trust boundaries, credentials, and mitigations in Architect OS. See `SECURITY.md` for vulnerability reporting and `docs/infrastructure.md` for full GitHub Actions mechanics.

## Assets and trust boundaries

1. **Model credentials:** owner Claude subscription token (Keychain locally or `CLAUDE_CODE_OAUTH_TOKEN` in the protected `claude-bot` GitHub environment) and provider API keys (`modules/broker`).
2. **Database and gateway tokens:** database URL held solely by `data`; `GATEWAY_TOKENS` supplied outside the repo.
3. **Merge and approval authority:** `main` ruleset, owner review approval, Step admission authority directory, and the delivery App private key (`delivery` environment).
4. **Untrusted inputs:** pull request diffs, PR-controlled files (`REVIEW.md`, `CLAUDE.md`, `.claude/`, workflows), model/worker outputs, retrieved papers, and external repository files.

## Key mitigations (STRIDE)

- **Spoofing / Elevation of privilege:**
  - Only `modules/broker` (runtime platform) and the host auth proxy (`packages/sandbox`) hold model credentials. Workers and Step sessions receive scoped, revocable task or session tokens only.
  - Step admission uses one host issuer; approvals live in a private host directory that every `srt` profile hides (`denyRead`) and none may write (`allowWrite` is a closed list).
  - Plan approval is terminal/operator-only. On `main`, GitHub requires the owner's approval, `gate-linux` and `gate-macos`. The resolver (`pipeline-after-merge.yml`) also waits for the Claude review and its `aos-verdict`; the ruleset in force does not require that check yet, so a merge by hand does not wait for it (`docs/infrastructure.md`).
- **Tampering:**
  - The `builder` profile (`packages/sandbox/profiles/`) blocks writes to `.git`, `steps/`, `reflection/`, and the session `settings.json`. The `reviewer` profile writes only its configuration, without that `settings.json`, and its temporary directory. The other profiles do not carry this list: `worker` can write its own `settings.json`.
  - CI Claude jobs run from `main` (via `workflow_run`, `schedule`, or restricted `issue_comment`/`issues`), install `/etc/claude-code/managed-settings.json` from the run commit, and set `disableAutoMode: "disable"` and `disableBypassPermissionsMode: "disable"`. The PR review (`claude-review.yml`) and Step reviews read `REVIEW.md` from `main`/the destination commit (never from the PR head), while `claude.yml`, `claude-security-review.yml`, `bands.yml`, and `codebase-scan-part.yml` run their own default-branch instructions and schemas.
  - Proved CI decisions in `rattle/` are verified by `rattle/prove.sh` and bound in gate receipts.
  - Dependencies are pinned to exact versions with a committed `package-lock.json` and audited weekly by `.github/workflows/watch.yml`.
- **Information disclosure:**
  - No secrets in code, logs, images, records, tests, or worker environments. Gateway audit logs omit inputs and outputs.
  - Codebase scan findings (`codebase-scan-part.yml`) pass privately to code scanning alerts; debug logging runs are refused on public repos.
  - Subprocesses in CI run under `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` with verified `bubblewrap` isolation.
  - No `.mcp.json` is committed at the repository root (`features/descriptive/subprocess-token.feature`) so hosted Claude jobs never auto-enable project MCP servers with job tokens in scope.
- **Repudiation:**
  - Every Step pass publishes its evidence (`step.json`, `record.json`, `report.md`) under `steps/<name>/`; a pass is committed on the work branch only when host checks confirm it did not alter `steps/` outside its own folder (`PASS_OUTSIDE_CHANGE`, `packages/sandbox/features/step-record.feature`). `docs/design/journal/` is append-only (sealed once on `main`).
- **Denial of service:**
  - Gateway enforces quotas, deadlines, and `maxTurns`; auth proxy bounds request body size and allowed fields; CI jobs set explicit `timeout-minutes` and concurrency groups.

## Known gaps and accepted risks

- **Gap C-6 (`docs/diagrams/architecture/bricks/subprocess-token.json`):** hosted confirmation of what subprocesses see in GitHub Actions remains to be verified.
- **A worktree after a sandboxed build:** the build can have rewritten any program in it, the packages included. The project settings start none by themselves (`features/descriptive/claude-settings.feature`), but a test or the lint started there, by you or by a session that the settings allow to run the repository scripts, runs with your rights: read the change first.
- **Local `.claude/settings.json` deny rules:** friction only (string matching), not a security boundary. GitHub rulesets protect `main`.
- **Do not weaken:** never relax `.dependency-cruiser.cjs`, `managed-settings.json`, `srt` deny lists, `REVIEW.md` sourcing, or exact dependency pins to make a task pass.
