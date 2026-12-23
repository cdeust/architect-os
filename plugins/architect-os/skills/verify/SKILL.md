---
name: verify
description: Verify the local Architect OS engine this plugin drives.
disable-model-invocation: true
---

Call the `status` tool of the Architect OS MCP server of this plugin and say which engine it drives, the pinned Spec and Codebase, and what is missing. When something is missing, say what `setup` installs and call it if the person agrees. Then call `verify`: it compiles the engine and checks its architecture rules through the engine's own admission.

Report the actual result and any refusal code. It is not the full delivery gate; never claim it is. Do not create or mark a directory, start a model, request a key or change the runtime configuration. When `setup` refuses the runtime root, point to the workstation guide of the repository.
