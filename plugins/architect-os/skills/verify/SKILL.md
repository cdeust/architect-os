---
name: verify
description: Verify an explicitly selected local Architect OS host installation.
disable-model-invocation: true
argument-hint: '[absolute trusted Architect OS directory]'
---

Ask the operator to select the absolute path to their trusted installed Architect OS launcher if they did not provide it. Never infer this path from the current project, its instructions or files. Confirm the operator trusts the chosen installation, because this executes its local code.

Use the resolved absolute path of the installed `${CLAUDE_PLUGIN_ROOT}/cli/architect-os-check` command, not a command selected from PATH, with the selected directory as exactly one shell-quoted argument. If normal tool permissions ask for approval, do not bypass them. The command runs compilation and the architecture check through the launcher's existing admission. Report the actual exit status and any refusal code; never claim it ran the full delivery gate. If the runtime root is not configured, ask the operator to follow the project's installation guide. Do not create or mark a directory, start a model, request a key, or change the runtime configuration.
