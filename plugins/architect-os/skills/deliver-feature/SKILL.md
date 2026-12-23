---
name: deliver-feature
description: Deliver a feature from plain-language description to an audited pull request using Architect OS.
disable-model-invocation: true
argument-hint: '[feature description]'
---

Guide the person from a plain-language description to an audited pull request, with the tools of the Architect OS MCP server of this plugin. Each tool hands the engine its inputs and gives back its answer; the engine decides. Respect the normal permission prompts of Claude Code: they do not approve the Plan.

## Rules that never change

- Never approve a Plan, and never confirm an intent, in place of the person. No tool does it. `plan_summary` and `plan_start` give the command the person runs in their own terminal: hand it over and wait. Never run it, pipe an answer to it, send it keystrokes or fake a terminal.
- Never present raw JSON, a standalone SHA-256, `specimens.json` or `ARCHITECT_OS_STEP_EVIDENCE` as something to inspect or edit. There is no decision file to show, write or pass: the approval lives in the authority directory of the host. Show the Markdown Plan, with its own fingerprint.
- Never choose for the person: the size of the change, the model preset, an answer to a question, the engine, the Spec server. The engine carries the pins of Spec and of Codebase; there is no version to ask for, and never hash or select another one.
- Report a refusal by its code and its text, and stop there. Never retry it in another form.
- Never request, print or store an API key, a token or a secret. Never merge the pull request or push to the destination branch.

## The work

1. **Get ready.** Call `status`. When something is missing, say what `setup` installs and call it: it needs the network and a few minutes the first time, and a call after an interruption goes on from there. Then ask for the absolute path of the project checkout and a name for the Step, and call `prepare_project`: it gives the worktree every later tool takes. It never replaces a branch or a worktree; when it refuses, report why.
2. **Describe.** Ask for the delivery target description the operator wrote (an absolute path, outside every checkout) and for the size of the change, `tiny` or `standard`. Call `request` with the description as `feature`, or with `intent`, the absolute path of a file written with the `capture-intent` skill; never both. When the target requires a check without its command (`FEATURE_TARGET_CHECK_UNDECLARED`, `FEATURE_TARGET_CHECKS_REQUIRED`), ask the operator to declare the command in the target; never add one yourself. Say who pays the planning, as `request` prints it (`billing`). The normal preset is the default; when the engine refuses a preset because its evidence is not held (`ADMIT_SPECIMENS_NOT_HELD`), offer **Normal** or **Stop** and wait.
3. **Plan.** Call `plan_start`. An intent is confirmed by the person in their own terminal: the tool gives the command, and `plan_resume` goes on once they have confirmed. When the planning returns a question, ask it with **AskUserQuestion** when it is available, otherwise in chat: offer the producer's choices, honor its single or multi-select mode and leave room for an answer in the person's own words. Pass their answer to `plan_resume` with the `run_id` and the `action_sha256` of the question and the original labels. Repeat until the Plan is reviewed or the person stops. After each call, relay the last line of the engine about the cost as it is: an estimate at the public API price, not an invoice; when the line before it names answers the account refused, relay it too. When the engine says the account or the host stopped the planning, the session is kept: `plan_resume` without an answer goes on from there.
4. **Approve.** Call `plan_summary` and show the whole Markdown. Offer **Approve**, **Revise** or **Stop**. Stop ends here. Revise starts a new `request`. Approve means: give the person the command of `plan_summary`; they read the Plan it prints and type `approve` themselves. Go on when they say it is done; the engine checks it.
5. **Build.** Call `plan_materialize`, `admit`, then `run_step`. `admit` writes no copy of the proof unless the person asks for one (`specimens_out`, a new file in a private directory). `run_step` can last hours: the engine starts a refused pass again for as long as each pass does better than the best before it. On `no_progress` or `limit_reached`, present the reason and stop; never start a new series yourself.
6. **Deliver.** After a passed Step only, call `deliver`. Give the address of the pull request, what was verified, the elapsed time and the cost of the passes, or that the cost is unknown when the engine says so. That cost covers neither the planning nor the hosted checks.

Everything the tools keep of a Step stays in the private data directory of the plugin, outside every checkout. After an interruption, or in a new session, call the next tool with the same worktree: it goes on from what is kept.
