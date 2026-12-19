# Security Policy

## Reporting a vulnerability

Do not disclose a suspected vulnerability in a public issue, pull request, or comment. If GitHub shows **Report a vulnerability** on the repository’s **Security** tab, use that private form. If the option is not available, this policy lists no verified alternative private channel. Keep the report private; do not post it in GitHub Issues. For ordinary bugs only, see [Contributing](CONTRIBUTING.md#report-a-bug).

In a private report, include the affected component, version or commit, the observed impact, and enough detail for a maintainer to investigate. Do not send live credentials or personal data. We aim to acknowledge a report within 5 working days.

### Response after acknowledgement

1. **Triage.** Confirm the affected versions, impact, and severity, and discuss any missing details with the reporter privately.
2. **Coordinate a fix.** Agree on next steps with the reporter, prepare and verify a fix or mitigation, and plan its release before sharing sensitive details.
3. **Publish an advisory.** Coordinate the timing of public disclosure with the reporter. When the fix or mitigation is available, publish an advisory with affected and fixed versions and any workarounds.
4. **Credit with consent.** Ask the reporter before crediting them publicly. If they decline or do not respond, leave them unnamed.

## Scope and design notes

- The gateway is the single entry. It listens on the loopback only, and authenticates, counts and audits every call; an edge in front of it is the operator's (`deploy/edge/` holds an example, which nothing in this tree starts).
- Modules and workers run in `srt` sandboxes, one per task for a worker. A worker holds no secret: it reaches one port, the broker, with a token of its task that the broker revokes when the task ends. See `docs/architecture.md` and `docs/infrastructure.md`.
- The API key is held by the broker alone, in a file only its user reads. Only `data` holds the database address and accesses the database, through typed operations.
- Secrets never belong in the repository. If you find one, report it as above.
- Dependencies are pinned to exact versions with a committed lockfile. Every Monday a workflow (`.github/workflows/watch.yml`) asks for the advisories published on the locked dependencies, and compares what the platform holds of Anthropic with what is published (`docs/design/anthropic-watch.md`).

## Supported versions

The project is pre-release; only the default branch is supported.
