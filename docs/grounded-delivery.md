# Supervise a grounded delivery from Codex

Use this route for an existing codebase. Codebase reads the files of the selected Git commit. Spec uses the canonical Intent and observations to produce a reviewed Define. For OpenAI, the operator approves this Spec before a fresh Plan session can start. The workstation carries the original digest into approval and Step admission. No hosted stage is dispatched.

For a [GitHub run](loop-in-detail.md#from-an-intent-to-a-spec-pull-request-on-github), verify that `main` admits the requested provider before opening the Intent. The [hosted jobs](../.github/workflows/loop-stage.yml) use Claude by default. [OpenAI on GitHub](openai-github.md) requires its own GitHub workload identity, API grant and committed replay evidence. Keep workstation credentials out of CI. The table below applies to the supervised workstation route.

## Choose a provider

Claude is the default. Choose OpenAI explicitly for a separate Intent. Keep the approved provider and model preset for that delivery.

| Route  | Planning                                                                                                                            | Build and review                                                                      |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| OpenAI | A private `Provider: openai` Intent, the `openai-subscription` account and three distinct planning models from the actual catalogue | Two different qualified Codex models for construction and read-only acceptance review |
| Claude | `Provider: anthropic`, the Claude account and [model preset](../tools/plan/models.json)                                             | Claude Code under SRT with the existing checks and prompts                            |
| Gemini | [Standalone Plan drafting through Antigravity](plan-models.md)                                                                      | No qualified end-to-end route                                                         |

The [Codex companion](install-codex.md) uses the delivery client in the trusted checkout. It needs no Claude Code installation for an OpenAI delivery. A user can invoke `$architect-os-start` to prepare a private Intent and specify a draft PR. A setup question or a request to prepare for later sign-in stops before login or model use. For a provisioned OpenAI workstation, the host follows the [four reviews](#four-reviews-for-local-openai) without terminal input.

## Prepare the trusted host

Use a [workstation runtime](workstation.md), a reviewed source checkout for the launcher, and a separate, clean linked worktree on `step/<name>`. Keep the absolute paths for that launcher, worktree and a new private directory outside Git in `LAUNCHER`, `WORKTREE` and `PRIVATE`. The client, templates and target come from the launcher. Use the actual target description for the project. Build the launcher with `./aos -- npm run typecheck` after installing the locked dependencies.

Provision [Codebase](plan.md#check-the-files-of-a-plan-against-the-code-graph) and [Spec](define.md#pin-the-spec-producer) outside the target. Set `CODEBASE` to the verified binary and `SPEC_ROOT` to the installation directory. The workstation checks the platform binary digest and all three [Spec files](../tools/define/producer.json). A local graph with no verified symbol match stops this existing-code route.

### OpenAI subscription

On [macOS ARM64](../packages/sandbox/README.md#macos-arm64), keep the launcher, Codebase, Spec, Git and approvals on the Mac. A prebuilt Linux ARM64 Docker image runs Build and Review on private volumes without mounting Mac directories or sockets. An isolated Linux x64 workstation keeps the [rootless Docker route](../packages/sandbox/README.md#rootless-docker). Neither route provisions a machine, starts a daemon or fetches an image. The operator’s explicit sign-in [saves the grant](../packages/sandbox/src/openai-keychain.ts) in macOS Keychain or Linux Secret Service. [OpenAI's terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) require local, user-controlled storage for persistent tokens. A remote runtime must be under the user's sole control. Keep the consent link, callback and grant out of Actions logs, artifacts, caches and secrets. [Codex's CI login procedure](https://learn.chatgpt.com/docs/auth/ci-cd-auth) excludes public and open-source repositories.

For included usage only, check [plan eligibility](https://developers.openai.com/siwc/quickstart) and the account's allowance before qualification or any model call. On personal Plus or Pro, open **Settings → Usage** in ChatGPT. Keep app spending on credits off. Once the app is listed, a positive app limit below 100% also [blocks credit spending for that app](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites). Disabling automatic credit purchases alone leaves existing credits available. A catalogue response cannot establish the remaining balance. Stop if the spending limit is uncertain. Keep API keys out of the invocation and leave `ARCHITECT_OS_CLAUDE_AUTH` unset or set to `oauth`.

Stay offline until the owner authorizes network access. The [manual image workflow](../.github/workflows/openai-image.yml) packages the Mac guest on `main` without an account grant. The [first Mac series](design/journal/523.md) covered `b264ec65b`. The [series preceding PR #470](design/journal/525.md) covered `af41c3832` on that installation. A new installation or a change to the files bound by those receipts requires its own qualification. Building the image alone cannot qualify the route.

1. On a Mac, [verify and load the image](../packages/sandbox/README.md#macos-arm64) and install its approved receipt. On Linux x64, prepare the pinned image and client archive. Run `./aos -- npm run --silent openai:check` from the trusted launcher before sign-in. It checks the local Docker installation and the pins for this workstation. It starts no container, opens no account and reserves no model call. Keep private state in `$ARCHITECT_OS_RUNTIME_ROOT/state/openai`. Do not copy previous credentials into that directory. Wait for the owner’s separate confirmation of the account and spending controls before connecting to OpenAI. If registration is missing, only the operator signs in on this host with `./aos -- npm run openai:sign-in -- gpt-6.3-astra`. Never send the callback, a grant or an account file to an agent.
2. Run `./aos -- node --import tsx packages/sandbox/src/openai-catalogue.ts gpt-6.3-astra` to read model names without inference. Stop unless the account has three distinct eligible planning models and both required execution models. Use the shape of the [default preset](../tools/plan/models.json) for a private preset. Set every provider to `openai`. Select three planning models, `gpt-6.3-astra` for both build choices and `gpt-6.2-sol` for review, or the reverse. Use the matching qualified efforts.
3. In the runtime's private `state/openai` directory, set [planning.json](define.md#local-openai-planning-candidate-implementation) with the model allowlist and byte and token limits. Set [limits.json](../packages/sandbox/README.md#account-and-limits) with the Step request and byte limits and the explicit token policy. Use `"tokens": "measure-only"` to count tokens without a cumulative cutoff in local Build and Review. Both files need mode `0600`.
4. Check the [Build and Review observations](design/journal/523.md) and [the scope of the later series](design/journal/525.md). Qualification consumes model usage. For a new series on this host, the owner runs `./aos -- node --import tsx packages/sandbox/src/native-specimens-cli.ts approve-pair gpt-6.3-astra gpt-6.2-sol` on the clean, trusted launcher. Review the Build and Review models in that order, launcher commit, private policy digest and predecessor. Confirm the spending controls above before entering the displayed digest at the terminal. This decision covers one series of three Build and three Review observations for the [committed cases](../packages/sandbox/specimens/specimens.json). It starts no model and gives no approval for an Intent, Spec, Plan or pull request. Never repeat the command to resume a series.
5. Set `BACKEND=docker` in the shell on the same host. For a new binding, obtain the narrow build receipt with `./aos -- npm run --silent admit -- native-specimen build-anchor gpt-6.3-astra "$BACKEND"`. If the exact receipt already exists for the same case, inputs, launcher and route, keep its original private path. Set `ARCHITECT_OS_SPECIMEN_EVIDENCE` to that path for the build replay. Use `./aos -- node --import tsx packages/sandbox/src/native-specimens-cli.ts replay build-anchor gpt-6.3-astra "$BACKEND"` and the read-only `replay review-anchor gpt-6.2-sol "$BACKEND"` for the chosen pair. Each replay reserves one slot. Each case needs three independent successful observations. Stop on failure or an uncertain result. Never clear a reservation, fabricate evidence or repeat a slot. The launcher must hold the reviewed evidence in Git before the real request.

Before each reservation, the host checks the recorded observations of both roles, the registered account and the local installation, including the approved image on a Mac or the cached archive on Linux. It also reads the [current account catalogue](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) without inference. Both execution models must be listed. This check cannot establish remaining usage or replace the terminal receipts.

If these checks fail, no new slot is reserved. The host repeats them for both roles in the same locked operation that reserves the slot, so two commands started together cannot spend two observations. Run the six replays one after the other. A reservation without a matching observation blocks both roles for this pair. Keep the reservation and the private records for investigation. Only after resolving the cause and checking the allowance again may the owner explicitly authorize a fresh series. The new decision preserves all older slots and supersedes the earlier decision for both roles. Do not reuse evidence from another host or installation.

Use the same trusted launcher commit and private runtime for all six observations. A listing in ChatGPT settings alone cannot identify the [installed client and host](https://developers.openai.com/siwc/token-sharing-open-source/sign-in). If the registration or grant is missing, stop before qualification. Keep the original host available through admission. It verifies the [private digests](../packages/sandbox/README.md#qualification) against the reviewed evidence. GitHub can check the public changes and run the usual Gates without access to this host or its credentials.

## Four reviews for local OpenAI

Request the delivery in Codex. All four reviews take place in the [same repository as Claude](../tools/deliver/targets/architect-os.json). Review the Intent, Spec and Plan in GitHub as their links arrive. In each pull request, read the page in **Files changed** and approve it or request changes. Each approval covers just that revision. The host opens the final draft after Build, independent review, Gate and CI. The fourth review is on that draft. Nothing approves or merges it for you.

The pages are visible to everyone who can read the repository. For `cdeust/architect-os` that means they are public from publication, before approval. Only request delivery of material suitable for that audience. The pages contain the canonical Intent, rendered Spec or rendered Plan and their commit references. The original source file, its digest, the producer files and the private policy stay on the workstation. The host checks for known credential patterns and private paths before writing a page. These checks cannot identify all confidential text.

The [trusted client](../plugins/architect-os/lib/deliver.mjs) verifies that `ARCHITECT_OS_RUNTIME_ROOT` is an absolute path before starting or resuming `openai-delivery`. It keeps standard input closed. A single host process follows the three planning decisions. The [review adapter](../scripts/local-review-pulls.mjs) checks the delivery App, repository identity, both branches and the head under review. It applies the [same operator rules](../tools/loop/src/domain/chain.ts) as the hosted loop. Comments have no effect. A request for changes, changed head, closed pull request, lost access or refusal stops this delivery. Restarting a paid stage automatically after an interruption is forbidden.

Before creating either branch, the host verifies that the proposed tree contains the committed base plus exactly one review page under `docs/reviews/<local commit>/`. It checks every path against the [scan configuration](../tools/watch/scans.json) and checks that the [decision inventory](../features/steps/decision-surface.ts) on the base excludes documentation. A Plan can quote scripts without becoming an executable part of the decision process. GitHub then runs the [Gate](../.github/workflows/gate.yml) on the PR. The host announces the review link once the latest run succeeds, including both `gate-linux` and `gate-macos`. Before advancing it checks the effective jobs across attempts, then reads the operator approval and head again. Approving early leaves the host waiting for GitHub. An approval of an older commit cannot approve a correction.

While a Gate is missing or running, the host waits. If the latest run for the reviewed commit ends without success, the host reports the PR number, conclusion and GitHub run link once and stops. A previously successful run cannot authorize the next stage. After correction or a successful rerun, the host still needs both passing jobs and the owner's decision on the exact revision.

The host prepares the first Intent commit and verifies its references in a private directory. It publishes the complete history as `.stages.git` in one rename. An interruption before that rename leaves the session available for a fresh proposal.

If the host stopped during the first Intent review, it can reuse the same session before Define starts. It checks that the private history contains just the original Intent, with unchanged bytes, and rechecks the recorded pull request on GitHub. An existing commit without a recorded pull request, a damaged history or a refusal stops the attempt. The host cannot create a replacement review for that commit.

If a review was interrupted after Define finished and before Plan started, the host can reopen that session. It verifies the original inputs, graph, producer output and local commits, then checks the Intent and Spec reviews again. It cannot reserve or submit another Define turn. A page moved from the legacy review folder must have the original proposal as its sole parent and exactly the expected tree. The owner approves the new revision. A partial Define or a Plan already started cannot use this recovery.

For a completed Plan awaiting review, the host can use `openai-delivery --resume-reviewed` with the original session. It checks both completed journals, the committed inputs and the two earlier GitHub decisions. The host needs its private records of the approved Intent and Spec pull requests and the proposed Plan pull request. If the connection drops before it records the Plan pull request, recovery stops even if GitHub created the page. The host cannot substitute a new review. An incomplete Plan or one already accepted cannot resume here. Existing approved Intent and Spec pages keep their exact commits. The host holds the session lock while it waits for the Plan decision. This mode cannot generate another Spec or Plan.

Each review keeps its recorded base. The host checks the delivery branch separately at the start of each review and again before recording the decision. If the destination has advanced, even for an unrelated merge, the host reports `SPEC_REVIEW_TARGET_CHANGED` and stops before Build. The original review branches remain visible to repository readers. The delivery inputs must be revalidated against the new destination before a new delivery can proceed. Changing the head or base of a review PR itself still invalidates that review.

When verification needs clarification, the host can bind a private `plan-clarification.json` to the original execution manifest. The [Plan reader](../tools/plan/src/application/clarification.ts) validates the revised checks and risks. For a draft requirement it keeps the approved delivery obligation and separates the evidence available before publication from the live check of the PR. The [original model receipts](../tools/plan/src/application/prepare.ts) still cover only the sealed sources. The revised page identifies the host changes. A new human approval on its GitHub commit binds the revised document and the Build brief. A local commit ID alone cannot authorize that change. Immediately before accepting the Plan, the host renders it again. Adding, removing or changing a clarification during review stops acceptance if the page differs from the one reviewed.

### Host provisioning

The launcher takes the repository, destination, delivery App and operators from its committed target. It checks the [numeric repository ID](design/journal/345.md) and refuses a change of identity or visibility. There is no separate repository to provision. The host uses the delivery App's installation token to create the Git objects, review branches and pull requests. Missing access stops the run. Each planning PR compares two branches under `aos-local/` and needs no merge. The final draft targets the repository and destination in the sealed admission.

The host uses `request` as below, then supplies `openai-delivery` with the launcher, worktree, session, Spec root, request, Codebase binary, ungrounded policy and private staging directory. The host verifies qualification again before the first review. It derives the grounded files and the passed Step name itself. No approval flags, decision files, keyboard input or shell commands from the reviewer are accepted on this path. The earlier `plan-grounded` and `plan-approve` commands remain available for separate supervised planning.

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

For Claude, select `--provider anthropic` and the operator's Claude account and preset. The [Intent launcher](../tools/plan/src/feature-request.ts) requires one provider from planning through Build and Review. When the [delivery reader](../tools/deliver/src/infrastructure/file-admissions.ts) checks an existing Step admission, it selects the delivery route from the Build record in that sealed admission. A Claude Build with an OpenAI reviewer keeps the Claude delivery checks. Do not mix in a Claude scout or fresh-input session on the OpenAI route.

The following low-level examples document supervised planning. Skip them when the host runs `openai-delivery`. Both Spec stages share the request quota. An interruption, refusal, changed Intent or moved checkout stops the attempt. Do not restart the session or fall back to ungrounded planning.

```sh
"$client" plan-grounded --launcher "$LAUNCHER" --worktree "$WORKTREE" \
  --session "$SESSION" --spec-root "$SPEC_ROOT" --codebase "$CODEBASE" \
  --request "$PRIVATE/request.json" --policy "$PRIVATE/policy.json"
```

For the separate terminal interface to OpenAI, planning pauses for three separate decisions. The operator must review each stage and enter its commit ID in person.

1. `plan-grounded` displays the committed Intent. Read it and enter its **full commit ID** to begin the Spec.
2. The same command displays the reviewed Spec. Inspect the result and enter the **full Spec commit ID** to start Plan. The host then commits the reviewed Plan.
3. Run `plan-summary` below and check the Plan, source commit, tree, target and grounding digests. Only after reviewing them, run `plan-approve` and enter the **full Plan commit ID** when prompted.

The host records the three commits on branch `stages` in the private Git repository `$ARCHITECT_OS_RUNTIME_ROOT/state/spec-planning/$SESSION/.stages.git`. For each stage (`intent`, `spec`, `plan`), `refs/proposed/<stage>` identifies the proposed commit and `refs/approved/<stage>` records its approval. These commits leave the target worktree’s `HEAD` unchanged. Keep this repository private. A stage approval grants no permission to merge a pull request.

Claude keeps its existing Intent confirmation and Plan approval prompts. For either provider, use the **three returned paths** together. The returned `policy` is the new `grounded-policy.json`. Keep the original request policy separate.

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

For a Docker Build, the trusted launcher [binds additional scenario suites to a repository](../packages/sandbox/scenario-suites.json). The admitted target must match that repository before those suites or their journal timing rules apply. A Docker reviewer still gets the workspace instructions for Docker when the target differs.

For local OpenAI delivery, the host automatically checks the recorded Build against its private pass witness, including the commit and the digest of the Step record. It requires a passing result, a single parent, a clean, unchanged checkout, Docker proofs for both roles and the exact admitted target digest. It may open a draft only. Missing or changed evidence stops publication before any forge call. The owner reviews the final PR in GitHub.

For a requested draft, the host still requires the target's actual publishing identity, Gate and CI. The Architect OS [target](../tools/deliver/targets/architect-os.json) requires its delivery App. Check the PR head against the passed commit and verify it is a draft. Leave approval and merge to the owner.

```sh
"$client" deliver --draft --launcher "$LAUNCHER" --worktree "$WORKTREE" --step "$PASSED_STEP"
```
