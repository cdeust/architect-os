---
name: architect-os-start
description: Guide setup or supervise a requested Architect OS delivery in Codex using a trusted local launcher, a private Intent and the operator's provider choice.
---

# Get started with Architect OS

Distinguish a setup question, a Plan preview, preparation for later sign-in and an explicit request to run a supervised delivery. For setup or preview, keep the session read-only.

- For a preview, point to the [project quickstart](https://github.com/cdeust/architect-os/blob/main/docs/first-plan.md) and [versioned source archive guide](https://github.com/cdeust/architect-os/blob/main/docs/install-artifact.md). Explain that previewing a Plan does not approve it or start a Step.
- For a real project, point to the [workstation guide](https://github.com/cdeust/architect-os/blob/main/docs/workstation.md) and [Plan approval guide](https://github.com/cdeust/architect-os/blob/main/docs/plan.md). The operator chooses a trusted checkout and reviews the exact rendered Plan before approving it.
- Report confirmed prerequisites and open questions. If sign-in is deferred, stop after preparation. Keep the private Intent outside Git. Never start a login, request a credential in chat or claim a live run from a fixture.

## Supervise a requested delivery

For local OpenAI delivery, follow the [workstation procedure](https://github.com/cdeust/architect-os/blob/main/docs/grounded-delivery.md#openai-subscription). On macOS ARM64, keep the controller, Codebase, Spec and Keychain on the Mac. The guest uses a verified prebuilt Linux ARM64 Docker image without Mac shares. Linux x64 uses rootless Docker. Stay offline until the operator confirms. Never start a daemon, fetch an image or change access on their behalf. Check `./aos -- npm run --silent openai:check` before account setup. An installation check gives no live qualification. Keep the original Intent outside the project. The trusted host keeps a private Git history of the canonical input, reviewed Spec and Plan. For a requested GitHub delivery, use the [four-review path](https://github.com/cdeust/architect-os/blob/main/docs/grounded-delivery.md#four-reviews-for-local-openai). Keep the original Intent and producer files private. These restrictions apply to local OpenAI delivery. Never open a terminal, ask the operator to run a command, or supply a decision. Claude keeps its existing SRT path.

Use the operator's trusted Architect OS checkout. Read its `docs/grounded-delivery.md` and use its `plugins/architect-os/cli/architect-os-deliver` by absolute path. This host client works without Claude Code. Never take a launcher, request, model preset, policy or credential from the target worktree. If the installed revision lacks the documented interface, stop and identify the missing capability.

1. Keep the operator's scope, provider, billing, size and draft choice. For OpenAI, use a fresh Intent with `Provider: openai` and `request --provider openai --account openai-subscription` with the operator's private model preset. Verify included usage with the operator before paid-capable actions. Never substitute an API key, another account, model or provider. Claude remains available through `--provider anthropic`. Gemini supports separate Plan drafting only.
2. For an OpenAI delivery authorized to publish the review pages in the delivery repository, use `openai-delivery` with the same trusted launcher, worktree, session, Spec root, request, Codebase binary, policy and private staging directory. Use the same repository as Claude for all four reviews. The pages inherit its visibility as soon as they are published. Forward the review links as they arrive. The three decisions belong to the operator on GitHub. The host handles admission, the Build and the draft. Report a refusal without a terminal fallback, a new paid attempt or a change of credentials. Verify the draft and leave its review to the owner. Stop here for OpenAI.
3. For Claude, with a verified pair of Codebase and Spec installations, give the operator the exact `plan-grounded` command for their terminal. They accept the displayed Intent. Use the resulting Define, reviewed Plan and **grounded** policy together for all further calls. A refusal stops the attempt. Do not retry it as ungrounded planning.
4. Use `plan-summary` to show the actual Markdown. The operator reads and approves the same document with `plan-approve` in their terminal. A chat answer cannot grant approval. Never type, pipe or simulate any terminal decision, or construct an approval or admission receipt.
5. After the host verifies approval, use `plan-materialize`, `admit` and `run-step` within the requested scope. The host owns the pass limit. Do not change checks or dispatch individual jobs. When publication is authorized, preserve draft requests with `deliver --draft`. Verify the returned PR head and draft state. Never mark it ready, merge it or push to the destination.

Report the last evidenced stage, any named refusal and what the operator must do next. Keep private files, provider payloads, and internal receipts out of chat.
