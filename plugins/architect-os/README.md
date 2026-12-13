# Architect OS for Claude Code

Architect OS orchestrates AI-assisted software delivery with an operator-approved Plan, sandboxed execution, and auditable evidence. This plugin exposes the workstation check, intent capture, Plan preview, and feature delivery workflows in Claude Code. It does not install the Architect OS runtime, start a model session on installation, or substitute for operator approval.

Install from the repository marketplace in Claude Code:

```text
/plugin marketplace add cdeust/architect-os
/plugin install architect-os@architect-os
```

Use a separately installed, trusted workstation and the absolute path to its Architect OS checkout. See the [workstation guide](https://github.com/cdeust/architect-os/blob/main/docs/workstation.md) and the [Claude Code plugin guide](https://github.com/cdeust/architect-os/blob/main/docs/install-claude-code.md). This package targets Claude Code, not Claude chat or Cowork. It is not listed in Anthropic's directory simply by being installable from this repository.
