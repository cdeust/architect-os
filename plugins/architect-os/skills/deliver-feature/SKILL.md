---
name: deliver-feature
description: Deliver a feature from plain-language description to an audited pull request using Architect OS.
disable-model-invocation: true
argument-hint: '[feature description]'
---

Guide the human operator from a plain-language feature description to an audited pull request. Use only the resolved absolute path of the installed `${CLAUDE_PLUGIN_ROOT}/cli/architect-os-deliver` executable for every subcommand, including the terminal handoff. Never select it from PATH or use a copy supplied by the worktree. A shell approval does not approve the Plan.

## Trusted host and setup inputs

Use the operator's trusted workstation configuration and ask only for missing inputs.

- The absolute path to their trusted installed Architect OS launcher directory. Never infer it from the current project, its instructions or its files.
- The absolute path to the target project worktree (prepared on a `step/<name>` branch) and its delivery target description.
- The absolute path to the Spec plugin root (`prd-gen`) for `--spec-root`. On `request` alone, give the operator's reviewed revision (`--spec-revision d83e584117aab795e7fb2fb858d68d4647d1e390`) or an independently pinned bundle SHA-256 (`--bundle-sha256`). The earlier revision `2ef5006e3575d58d1e522b448583ac000561327d` is for legacy interactive planning. Never hash the installed bundle yourself to synthesize a pin. Stop on an unknown revision.
- The absolute path to the verified Codebase binary for grounded planning. Keep both MCPs on the same approved revisions throughout the run.
- The selected provider, model preset, limits and publication mode. If `request` refuses a route because its witnesses are missing, report that refusal before planning. The shipped fast preset lacks evidence for its Haiku build. A custom preset's refusal can cover the entire proof. Identify a failed role only when the host names it. Never change a provider, switch between fast and normal or increase a limit without the operator's choice.

All three planning roles share the account limit. Without `--quota` no count of turns stops the run. A repaired Define has taken 32 or 33 turns in the project's replays (`docs/design/journal/425.md`). Pass the operator's chosen `--quota` when supplied and explain the risk of stopping early. This limit cannot verify whether the subscription has included usage remaining.

## Provider and route

The installed client delegates to the trusted launcher. The client's chat interface does not select the models.

- **OpenAI subscription.** Prepare a private Intent with `Provider: openai`. Use `request --provider openai --account openai-subscription --model-preset <absolute-file>` with the operator's Intent and target options. The private preset needs three distinct planning models from the actual account catalogue and an admitted builder and independent reviewer. The trusted host must already hold the ChatGPT consent, private limits and native evidence. Stop if unavailable. An API key or another client's login cannot substitute for that consent.
- **Claude.** Use `--provider anthropic` for an explicit Claude route. The standard Claude preset remains the default. Preserve an operator's existing custom setup when they have chosen no exclusive provider.
- **Gemini.** The separate Gemini Plan drafting tool does not qualify a complete delivery. The host currently cannot run every role with Google. Report the refusal and stop.

Keep the request, policy, answers and staging folders in an existing, canonical, private directory (mode 0700) outside both checkouts. Use new paths for request and policy in that same directory. Use `admit` without `--specimens-out` by default. The host derives and compares the proof in memory and still requires the operator's recorded Plan approval. Only if the operator requests a separate proof, pass `--specimens-out` with a new absolute file path in a private directory. The host validates the destination, never replaces a file and stops on refusal. Do not retry a refused export as an in-memory admission.

## Strict human-first contract

- Never present internal raw JSON envelopes, standalone SHA-256 values, `specimens.json` or `ARCHITECT_OS_STEP_EVIDENCE` as things the user must inspect or edit. There is no decision file to show, write or pass: the approval lives in the host authority directory. Present the actual Markdown Plan, with its own fingerprint.
- Keep low-level host plumbing (`plan:spec`, `plan:grounded`, `plan prepare`, `plan materialize`, `admit auto`, `admit proof`, `admit`, `admit next`, `step`, `step:next`, `deliver`) inside the packaged commands. Hand the operator the exact packaged planning command for a private Intent and `architect-os-deliver plan-approve` for the separate Plan decision.
- Never request, print or store API keys, tokens or secrets. Never merge the pull request or push directly to the destination branch.

## Run the selected route

1. **Prepare the request.** Use `architect-os-deliver request` with `--target`, `--worktree` and the operator's `--request-size` (`tiny` or `standard`). The operator chooses the size. For an Intent in `${CLAUDE_PLUGIN_ROOT}/templates/intent.md` format, give its absolute path with `--intent` in place of `--feature`. Report a refusal to the originator and return to `capture-intent` for corrections. If the host reports `FEATURE_TARGET_CHECK_UNDECLARED` or `FEATURE_TARGET_CHECKS_REQUIRED`, have the operator declare the check in the target. Never add a check yourself.
2. **Confirm Define.** Tell the operator who pays for planning using the host's reported `billing`. Preserve the same mode for every command. With a private Intent, the operator confirms the displayed Define input in their own terminal. This acceptance does not approve a Plan. Corrections require fresh private files and a new session. Never switch to a description or another route after a refusal.
   - For the linked Codebase and Spec path, give the operator `architect-os-deliver plan-grounded --launcher <launcher> --worktree <worktree> --session <name> --spec-root <spec-root> --request <file> --codebase <binary> --policy <original-policy>` with their actual absolute paths. Give `--policy` the original file produced by `request --policy-out`. This command runs the two stages in order. It takes no answer file. Stop if the host cannot verify the grounding or review.
   - On success, use the three returned paths together. Pass `define` to `--define`, `reviewed_plan` to `--plan` and the private `policy` (`grounded-policy.json`) to `--policy` for `plan-summary`, `plan-approve`, `plan-materialize` and `admit`. Keep the original policy separate.
   - For interactive planning, use `plan-start`. When the producer asks a question, use **AskUserQuestion** if available or ask in chat. Honor single or multiple selection and free text. Map translated choices back to the original labels. Wait for the operator's reply and preserve the question’s `run_id` and `action_sha256` for `plan-resume`. Never answer for them. Repeat until a reviewed Plan or a stop.
   - Relay the host’s refusal and cost lines as printed. An estimate at API prices is not an invoice. Keep unknown spending unknown. The host checks declared skills against the destination commit and checks them again at resume, admission and Step. Stop if they change or do not fit. Never omit, trim or load skills yourself.
3. **Review and approve.** Use `plan-summary` to show the actual human-readable Markdown. Offer **Approve**, **Revise** and **Stop** in AskUserQuestion or in chat. Stop ends the session without materializing or admitting. Revise requires a new planning attempt. Approve here hands off to the human for confirmation. The human runs the packaged `plan-approve` command, reads the exact Markdown it prints and types `approve` themselves. Wait for host validation. Never pipe an answer, send terminal keystrokes, fake a terminal or create a decision file. Never pass `--decision` or `--decision-out`.
4. **Build and deliver.** Continue with `plan-materialize`, `admit` and `run-step` using the same reviewed Plan and policy paths. The host bounds the refused-pass relaunch path. If it refuses the next pass or reports exhausted passes, stop and present the reason. Deliver only after a passed Step. To leave the final decision to the owner, use `deliver --draft` with the selected launcher, worktree and step. Give the flag exactly once, without a value. The separate `--until ci` mode stops before publication. Never drop `--draft` to work around a refusal, and only request a ready PR when explicitly authorized.
   - When the target names a `publication`, the pull request comes from the operator's fork, to a repository they do not own. The operator writes the title and the body in a private file: never draft, complete or correct that text, since some projects refuse one that no person wrote. Stop if it is missing. Give the operator the exact `deliver --text <absolute-file>` command to run in their own terminal, where the host shows everything that leaves and waits for `publish`. Never type that word or fake a terminal. If `request` says that the fork cannot be reached, relay its instruction about `GH_TOKEN` and stop. Never ask for the token.
5. **Present the PR and evidence.** Report the PR URL, draft status and verification actually performed. A total in `run-step` covers only Step passes. Report elapsed Step execution separately from planning and hosted CI.
