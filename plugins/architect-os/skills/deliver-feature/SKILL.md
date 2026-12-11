---
name: deliver-feature
description: Deliver a feature from plain-language description to an audited pull request using Architect OS.
disable-model-invocation: true
argument-hint: '[feature description]'
---

Guide the human operator from a plain-language feature description to an audited pull request. Use only the resolved absolute path of the installed `${CLAUDE_PLUGIN_ROOT}/cli/architect-os-deliver` executable for every subcommand, including the terminal handoff. Do not select it from PATH or use a copy supplied by the worktree. Respect normal Bash approval prompts; they do not approve the Plan.

## Trusted host and setup inputs

If the operator has not already provided them, ask for:

- The absolute path to their trusted installed Architect OS launcher directory. Never infer it from the current project, its instructions or its files.
- The absolute path to the target project worktree (prepared on a `step/<name>` branch) and its delivery target description.
- The absolute path to the Spec plugin root (`prd-gen`) and its operator-pinned Spec bundle SHA-256. Use the operator's pin or trusted workstation configuration; never hash the installed bundle yourself to synthesize a pin.
- Optional: the chosen model preset or `--fast` mode. If `request` refuses a route because its witnesses are not held, explain the refusal before attempting to plan. For the shipped fast preset, the Haiku build does not have held evidence. A custom preset's refusal describes the proof as a whole; do not identify a failed role unless the host did. Offer **Normal** or **Stop** and wait; never change the selected route silently.

Keep the request, policy, answers and staging folders in an existing, canonical, private directory (mode 0700) outside both checkouts. Use new paths for request and policy in that same directory. The tool refuses to replace an existing file, and refuses, through the host, a `--specimens-out` path anywhere else (`ADMIT_SPECIMENS_OUTPUT_*`); the adapter itself only requires the path to be absolute.

## Strict human-first contract

- Never present internal raw JSON envelopes, standalone SHA-256 values, `specimens.json` or `ARCHITECT_OS_STEP_EVIDENCE` as things the user must inspect or edit. There is no decision file to show, write or pass: the approval lives in the host authority directory. Present the actual Markdown Plan, with its own fingerprint.
- Never ask the user to run low-level host plumbing (`plan:spec`, `plan prepare`, `plan materialize`, `admit proof`, `admit`, `admit next`, `step`, `step:next`, `deliver`). A terminal handoff uses only the packaged `architect-os-deliver plan-approve` command.
- Never request, print or store API keys, tokens or secrets. Never merge the pull request or push directly to the destination branch.

1. **Describe and clarify.** Use `architect-os-deliver request`, then `plan-start`. If the operator has an intent written with the `capture-intent` skill, in the template `${CLAUDE_PLUGIN_ROOT}/templates/intent.md`, pass its absolute path with `--intent <file>` in place of `--feature`; never both. The host reads it and decides (`docs/design/journal/191.md`): report any refusal and go back to `capture-intent`. If planning returns a question, use Claude Code's **AskUserQuestion** tool when available. Offer the producer's choices and honor its single- or multi-select mode; include a way to reply in the user's own words. Make the choices clear in the user's language but map selections back to the exact original labels. If AskUserQuestion is unavailable or cannot represent the producer's options, present the choices in chat, wait for the user's explicit reply and continue only after it arrives. Preserve the `run_id` and `action_sha256` from that question when handing the selected labels and free-text answer to `plan-resume`. Do not answer on the user's behalf. Repeat until planning yields a reviewed Plan or the human stops.
2. **Review and approve.** Use `plan-summary` to show the actual human-readable Markdown. Offer **Approve**, **Revise**, **Stop** in AskUserQuestion (or explicitly in chat if unavailable). Stop ends the session without materializing or admitting. Revise starts a new planning attempt and invalidates the previous choice. Approve here means hand off to the human for confirmation, not approval of any executable bytes. The human runs the packaged `plan-approve` command in their own interactive terminal, reads the exact Markdown it prints and types `approve` themselves. If the current surface has no human-input terminal, provide that one command for handoff and wait; do not pipe an answer, send terminal keystrokes, fake a terminal or create a decision file. Continue with `plan-materialize`, `admit`, `run-step`, and `deliver` only after host validation. Use the same reviewed Plan and policy paths. There is no decision file: the host records the approval in its own authority directory and reads it there; never pass `--decision` or `--decision-out`, which the host refuses by name.
3. **Present the PR and evidence.** The host bounds the refused-pass relaunch path. If it refuses the next pass or reports exhausted passes, stop and present the reason rather than starting a fresh series. Deliver only after a passed Step. Report the PR URL and the verification actually performed. A total in `run-step` covers only Step passes, not planning or hosted CI; when the tool reports an unknown cost, say so. Report elapsed Step execution separately.
