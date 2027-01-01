# Architect OS for Codex

A skills-only companion for engineers adopting Architect OS. Use it to choose a documented workstation setup, or to inspect the relationship between a requirement, a Plan, the exact revision under test, and the evidence attached to a pull request.

Invoke `$architect-os-start` to prepare a private Intent or supervise a requested [workstation delivery](https://github.com/cdeust/architect-os/blob/main/docs/grounded-delivery.md). Codex can call a separately installed host. No Claude Code installation is required for the OpenAI route. With the workstation provisioned, the operator reviews the Intent, Spec, Plan and final draft through GitHub. No terminal interaction is required during delivery. The host verifies the two MCP producers, admits the Step and applies delivery controls.

Neither skill runs on its own. The package installs no host, server, hook or credentials. Use `$review-sdlc-evidence` for a read-only review.

See [install and verify the Codex companion](https://github.com/cdeust/architect-os/blob/main/docs/install-codex.md).
