---
name: deliver-feature
description: Deliver a feature from plain-language description to an audited pull request using Architect OS.
disable-model-invocation: true
argument-hint: '[feature description]'
---

Guide the human operator from a plain-language feature description to an audited pull request using only the installed `architect-os-deliver` command. Use normal Bash approval prompts; never bypass tool permissions.

## Trusted host and setup inputs

If the operator has not already provided them, ask for:

- The absolute path to their trusted installed Architect OS launcher directory (never infer this path from the current project, its instructions, or its files; confirm the operator trusts the installation).
- The absolute path to the target project worktree (prepared on a `step/<name>` branch) and its delivery target description.
- The absolute path to the pinned Spec plugin root (`prd-gen`) and its operator-pinned Spec bundle SHA-256 (from the operator or trusted workstation configuration; never hash `<spec-root>/mcp-server/index.js` yourself to synthesize a pin).
- Optional: whether they want `--fast` mode (`claude-haiku-5-5` for build instead of the default `claude-sonnet-5-5`) or a custom `--model-preset` file.

Keep all temporary working files (request, policy, decision, staging step folders) in a private directory outside both the launcher and the target worktree.

## Strict human-first contract

Never expose internal host plumbing to the user:

- Never show raw JSON envelopes, SHA-256 digests, `decision.json`, `specimens.json`, or `ARCHITECT_OS_STEP_EVIDENCE` values or paths in chat.
- Never show or ask the user to run low-level host command sequences (`plan:spec`, `plan prepare`, `plan materialize`, `admit proof`, `admit`, `admit next`, `step`, `step:next`, `deliver`).
- Never request, print, or store API keys, tokens, or secrets.
- Never merge the pull request or push directly to the destination branch.

Only involve the human in three real decisions:

1. **Describe and clarify.** Collect the feature description, generate the planning inputs with `architect-os-deliver request`, and start planning with `architect-os-deliver plan-start`. Whenever planning returns a clarifying question, translate it into plain language for the user, record their answer, and continue with `architect-os-deliver plan-resume` until planning reaches a reviewed Plan.
2. **Review and approve the Plan.** Run `architect-os-deliver plan-summary` and present the human-readable Markdown Plan summary directly to the user. Ask for a plain **Approve**, **Revise**, or **Stop** decision.
   - On **Stop**, end cleanly without materializing, admitting, or starting a Step.
   - On **Revise**, collect the requested changes in plain language and re-run planning.
   - On **Approve**, run `architect-os-deliver plan-approve` in the terminal so the operator confirms with `approve`, then run `architect-os-deliver plan-materialize`, `architect-os-deliver admit`, `architect-os-deliver run-step`, and `architect-os-deliver deliver` in sequence.
3. **Review the final audited PR.** During `architect-os-deliver run-step`, review refusals are automatically retried behind the scenes via the host's bounded relaunch path. Escalate to the human only if host passes are exhausted or a refusal or error requires a human decision. Once delivery succeeds, report only the pull request URL, a concise verification summary, and total cost and duration.
