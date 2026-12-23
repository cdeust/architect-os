# Architect OS for Claude Code

Architect OS takes a change from an intent to an audited pull request. It plans with the pinned Spec and Codebase servers, builds and reviews in isolated sandboxes, and opens the pull request. A person approves each Plan in a terminal, and no tool can do it for them.

Install it in Claude Code:

```text
/plugin install architect-os --marketplace cdeust/architect-os
```

Then start a new session and run `/architect-os:verify`. Its `setup` tool installs the engine at the plugin's own commit, with the exact Node, Spec server and Codebase binary which that commit names by their SHA-256. Installing the plugin starts no model and changes no permission.

| Skill                           | What it does                                   |
| ------------------------------- | ---------------------------------------------- |
| `/architect-os:verify`          | Installs what is missing and checks the engine |
| `/architect-os:capture-intent`  | Writes your request in the host's intent form  |
| `/architect-os:deliver-feature` | Goes from your request to a pull request       |
| `/architect-os:plan-preview`    | Shows the reviewed Plan again                  |

The [plugin guide](https://github.com/cdeust/architect-os/blob/main/docs/install-claude-code.md) says what you need, what is installed where, and who pays for the model sessions. This package targets Claude Code, not Claude chat or Cowork. It is not listed in Anthropic's directory simply by being installable from this repository.
