# Architect OS for Claude Code

Architect OS orchestrates AI-assisted software delivery with an operator-approved Plan, sandboxed execution, and auditable evidence. This plugin exposes the workstation check, intent capture, Plan preview, and feature delivery workflows in Claude Code. It does not install the Architect OS runtime, start a model session on installation, or substitute for operator approval.

Install from the repository marketplace in Claude Code:

```text
/plugin marketplace add cdeust/architect-os
/plugin install architect-os@architect-os
```

Use a separately installed, trusted workstation and the absolute path to its Architect OS checkout. See the [workstation guide](https://github.com/cdeust/architect-os/blob/main/docs/workstation.md) and the [Claude Code plugin guide](https://github.com/cdeust/architect-os/blob/main/docs/install-claude-code.md). This package targets Claude Code, not Claude chat or Cowork. It is not listed in Anthropic's directory simply by being installable from this repository.

## Workstation providers

The packaged [delivery command](cli/architect-os-deliver) also works directly from a terminal. Use its absolute path and the matching trusted launcher. Claude remains the standard preset. For OpenAI, put `Provider: openai` in the private Intent and use `request --provider openai --account openai-subscription --model-preset <absolute-file>` with the normal target and request options. The host requires its own subscription consent, model permissions and evidence. Gemini can draft a Plan separately. It cannot yet run a complete delivery.

For a linked Codebase and Spec run, use `plan-grounded --policy <original-policy>` with the policy from `request`, the verified Codebase binary and the pinned Spec installation. Confirm Define and approve the reviewed Plan separately. The command returns a private `policy` path to `grounded-policy.json`. Use that path together with the returned `define` and `reviewed_plan` for summary, approval, materialization and admission. Use `deliver --draft` to leave the PR in draft. See the [delivery instructions](skills/deliver-feature/SKILL.md) for the required inputs.
