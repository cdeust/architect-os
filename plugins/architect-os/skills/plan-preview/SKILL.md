---
name: plan-preview
description: Show the reviewed Plan of an Architect OS Step again, without approving or starting it.
disable-model-invocation: true
argument-hint: '[absolute path of the Step worktree]'
---

Ask for the absolute path of the Step worktree if the person did not give it, and call the `plan_summary` tool of the Architect OS MCP server of this plugin. When it answers `STEP_NOT_READY`, say that no reviewed Plan is kept for this worktree and point to the `deliver-feature` skill.

Show the whole Markdown it returns. The engine renders the Plan in the parts, order and titles of its Plan form (`tools/plan/plan-form.json`): there is no template to fill, and never write or shorten a Plan yourself. The command at the end is for the person, in their own terminal, if they decide to approve.

Stop there. Do not approve, materialize, admit, start a Step or deliver a pull request.
