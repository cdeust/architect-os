# Supervise a grounded delivery from Codex

Use this route for an existing codebase. Codebase reads the files of the selected Git commit. Spec reads the canonical Intent and observations, produces a reviewed Define, then starts a fresh Plan session. The workstation carries the original digest into approval and Step admission. No hosted stage is dispatched.

For a [GitHub run](loop-in-detail.md#from-an-intent-to-a-spec-pull-request-on-github), verify that `main` admits the requested provider before opening the Intent. The [hosted jobs](../.github/workflows/loop-stage.yml) use Claude by default. [OpenAI on GitHub](openai-github.md) requires its own GitHub workload identity, API grant and committed replay evidence. Keep workstation credentials out of CI. The table below applies to the supervised workstation route.

## Choose a provider

| Route  | Planning                                                                                                                            | Build and review                                                                      |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| OpenAI | A private `Provider: openai` Intent, the `openai-subscription` account and three distinct planning models from the actual catalogue | Two different qualified Codex models for construction and read-only acceptance review |
| Claude | `Provider: anthropic`, the Claude account and [model preset](../tools/plan/models.json)                                             | Claude Code under SRT with the existing checks and prompts                            |
| Gemini | [Standalone Plan drafting through Antigravity](plan-models.md)                                                                      | No qualified end-to-end route                                                         |

The [Codex companion](install-codex.md) uses the delivery client in the trusted checkout. It needs no Claude Code installation for an OpenAI delivery. A user can invoke `$architect-os-start` to prepare a private Intent and specify a draft PR. A setup question or a request to prepare for later sign-in stops before login or model use. The operator owns both terminal decisions.

## Prepare the trusted host

Use a [workstation runtime](workstation.md), a reviewed source checkout for the launcher, and a separate, clean linked worktree on `step/<name>`. Keep the absolute paths for that launcher, worktree and a new private directory outside Git in `LAUNCHER`, `WORKTREE` and `PRIVATE`. The client, templates and target come from the launcher. Use the actual target description for the project. Build the launcher with `./aos -- npm run typecheck` after installing the locked dependencies.

Provision [Codebase](plan.md#check-the-files-of-a-plan-against-the-code-graph) and [Spec](define.md#pin-the-spec-producer) outside the target. Set `CODEBASE` to the verified binary and `SPEC_ROOT` to the installation directory. The workstation checks the platform binary digest and all three [Spec files](../tools/define/producer.json). A local graph with no verified symbol match stops this existing-code route.

### OpenAI subscription

Use the installation procedure below on a private workstation. It [saves the grant](../packages/sandbox/src/sbx-keychain.ts) in the operating system's credential store. [OpenAI's terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) require local, user-controlled storage for persistent tokens. A remote runtime must be under the user's sole control. Keep the consent link, callback and grant out of Actions logs, artifacts, caches and secrets. [Codex's CI login procedure](https://learn.chatgpt.com/docs/auth/ci-cd-auth) excludes public and open-source repositories.

For included usage only, check [plan eligibility](https://developers.openai.com/siwc/quickstart) and the account's allowance before qualification or any model call. On personal Plus or Pro, open **Settings → Usage** in ChatGPT. Keep app spending on credits off. Once the app is listed, a positive app limit below 100% also [blocks credit spending for that app](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites). Disabling automatic credit purchases alone leaves existing credits available. A catalogue response cannot establish the remaining balance. Stop if the spending limit is uncertain. Keep API keys out of the invocation and leave `ARCHITECT_OS_CLAUDE_AUTH` unset or set to `oauth`.

1. Install the [pinned SBX client, template and archive](../packages/sandbox/README.md#codex-in-docker-sbx). Only the operator signs in on the trusted host. With the intended runtime exported, use `./aos -- npm run sbx:sign-in -- gpt-6.2-astra` if registration is missing. Never send the callback, a grant or an account file to an agent.
2. Run `./aos -- node --import tsx packages/sandbox/src/sbx-catalogue.ts gpt-6.2-astra` to read model names without inference. Stop unless the account has three distinct eligible planning models and both required execution models. Use the shape of the [default preset](../tools/plan/models.json) for a private preset. Set every provider to `openai`. Select three planning models, `gpt-6.2-astra` for both build choices and `gpt-6.2-sol` for review, or the reverse. Use the matching qualified efforts.
3. In the runtime's private `state/sbx` directory, set [planning.json](define.md#local-openai-planning-candidate-implementation) with the model allowlist and byte and token limits. Set [limits.json](../packages/sandbox/README.md#codex-in-docker-sbx) with the Step request, byte and token limits. Both files need mode `0600`. Keep the selected backend fixed.
4. Check the [native prompt evidence](design/journal/468.md). If missing, qualification itself consumes model usage. On an authorized, clean trusted launcher, obtain the narrow build receipt with `./aos -- npm run --silent admit -- native-specimen build-anchor gpt-6.2-astra sbx`. Set `ARCHITECT_OS_SPECIMEN_EVIDENCE` to the returned private path for the build replay. Use `./aos -- node --import tsx packages/sandbox/src/native-specimens-cli.ts replay build-anchor gpt-6.2-astra sbx` and the read-only `replay review-anchor gpt-6.2-sol sbx` for the chosen pair. Each command consumes one slot. Each [case](../packages/sandbox/specimens/specimens.json) needs three independent successful observations. Stop on failure or an uncertain result. Never clear a reservation, fabricate evidence or repeat a slot. The launcher must hold the reviewed evidence in Git before the real request.

## From Intent to a draft

Choose `STEP`, a new `SESSION`, an explicit `SIZE` (`tiny` or `standard`), and the approved absolute `TARGET` and `PRESET`. Complete the [Intent form](../plugins/architect-os/templates/intent.md) privately. The following commands show the OpenAI route. Use them only when the corresponding action is authorized.

```sh
client="$LAUNCHER/plugins/architect-os/cli/architect-os-deliver"
"$client" request --launcher "$LAUNCHER" --step "$STEP" --worktree "$WORKTREE" \
  --target "$TARGET" --intent "$PRIVATE/intent.md" --request-size "$SIZE" \
  --provider openai --account openai-subscription --model-preset "$PRESET" \
  --spec-revision d83e584117aab795e7fb2fb858d68d4647d1e390 \
  --request-out "$PRIVATE/request.json" --policy-out "$PRIVATE/policy.json"
```

For Claude, select `--provider anthropic` and the operator's Claude account and preset. Keep the provider consistent from Intent to Step. Do not mix in a Claude scout or fresh-input session on the OpenAI route.

The operator runs the next command in a terminal and decides whether to accept the displayed Intent. Both Spec stages share the request quota. An interruption, refusal, changed Intent or moved checkout stops the attempt. Do not restart the session or fall back to ungrounded planning.

```sh
"$client" plan-grounded --launcher "$LAUNCHER" --worktree "$WORKTREE" \
  --session "$SESSION" --spec-root "$SPEC_ROOT" --codebase "$CODEBASE" \
  --request "$PRIVATE/request.json" --policy "$PRIVATE/policy.json"
```

Use the **three returned paths** together. The returned `policy` is the new `grounded-policy.json`. Keep the original request policy separate. The approval page includes the source commit, tree, target and grounding digests. Only the operator can confirm `plan-approve` after reading that page.

```sh
session="$ARCHITECT_OS_RUNTIME_ROOT/state/spec-planning/$SESSION"
set -- --launcher "$LAUNCHER" --define "$session/define.json" \
  --plan "$session/reviewed-plan.json" --policy "$session/grounded-policy.json"
"$client" plan-summary "$@"
"$client" plan-approve "$@"
```

After approval the client materializes the Step outside Git, then the issuer compares the clean checkout and target to the approved observation. Keep the admission path private.

```sh
"$client" plan-materialize "$@" --step-folder "$PRIVATE/$STEP"
"$client" admit "$@" --step-folder "$PRIVATE/$STEP" --worktree "$WORKTREE" --target "$TARGET"
```

Use the returned `path` as `RECEIPT`. Only a passing Step supplies the `step` to deliver as `PASSED_STEP`, which may differ from the first pass. Do not deliver a failed pass.

```sh
"$client" run-step --launcher "$LAUNCHER" --worktree "$WORKTREE" \
  --step-folder "$PRIVATE/$STEP" --receipt "$RECEIPT"
```

For a requested draft, the host still requires the target's actual publishing identity, Gate and CI. The Architect OS [target](../tools/deliver/targets/architect-os.json) requires its delivery App. Check the PR head against the passed commit and verify it is a draft. Leave approval and merge to the owner.

```sh
"$client" deliver --draft --launcher "$LAUNCHER" --worktree "$WORKTREE" --step "$PASSED_STEP"
```

## To a repository you do not own

The loop ends at the pull request, and the maintainer decides about the merge. Your fork receives one commit, once, when the pull request is created. No other branch and no document of the Step is published. This route ran offline only: [what is not proven](technical-reference.md#what-is-not-proven).

1. **Describe the target.** Copy [fork-target.json](../tools/deliver/examples/fork-target.json) outside Git. Declare the maintainer's repository, your fork under `publication`, the author of the published commit and the checks of the project with their commands. In the clone, name the maintainer's remote `origin` and add your fork: `git remote add fork https://github.com/<you>/<project>.git`.
2. **Give the token by the environment.** `./aos` runs with a private `HOME`, where neither Git nor `gh` finds your login. Start the client with `GH_TOKEN="$(gh auth token)"` in front of the command. Git receives this token for your fork's address alone. Never type it or keep it in a file.
3. **Plan and build as above.** For such a target, `request` first asks both repositories whether the delivery can reach them. A refusal comes before any model call and says what to change.
4. **Write the text yourself.** Put the title on the first line of a file outside the worktree, leave the second line empty, then write the body. The host sends it as it is and adds nothing. Without a title or a body, it refuses to send. Some projects refuse a description that no person wrote, and some ask you to say that an AI helped. That sentence is yours to write.
5. **Read, then confirm.** Run this in your own terminal. The host plays the declared checks again on the commit it is about to publish, shows both repositories, the files and your text, then waits for the word `publish`.

```sh
GH_TOKEN="$(gh auth token)" "$client" deliver --launcher "$LAUNCHER" --worktree "$WORKTREE" \
  --step "$PASSED_STEP" --text "$PRIVATE/for-the-maintainer.md"
```

The published commit holds the reviewed change without our folders `steps/` and `reflection/`. If the project has a folder of either name, the delivery is refused: nothing of theirs is removed. A branch that already exists on your fork with other content is refused too, never moved. If the project asks for a `Signed-off-by` line in each commit, this route cannot write it yet: the commit message is the title alone.
