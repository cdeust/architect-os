# Run the OpenAI route on GitHub

Claude remains the default. An Intent with `Provider: openai` selects the OpenAI jobs for Spec, Plan, Build and Step review. The [Intent job](../scripts/prepare-intent.mjs) refuses publication while either the grant or the committed execution proofs are missing. The [reservation job](../scripts/spec-attempt.mjs) checks again at the selected revision. A refusal never switches providers.

This route makes direct Responses API requests. Keep personal sign-ins, Codex session files, API keys and Claude credentials out of these jobs. [Workstation delivery](grounded-delivery.md) has its own authentication and qualification.

The public [Ubuntu host check](../.github/workflows/openai-host-check.yml) plays a Build and a Review of the two historical Git inputs: their tools run in the real sandbox, and a script written in the check answers in place of the model. No request leaves the job. It has read access alone. The [sandbox probe](../tools/runtime/check-openai-sandbox.sh) requires isolated user, process and network namespaces. On Ubuntu 24.04, when the probe fails under a restricted host, it may add a [per-program AppArmor profile](https://documentation.ubuntu.com/release-notes/24.04/) for the system copy of Bubblewrap. It never replaces a loaded profile or changes the global namespace setting. A second failure blocks the job.

## Establish a spending boundary first

The owner links an eligible Pro subscription to an API organization in [ChatGPT billing](https://chatgpt.com/settings/billing) and verifies the actual [credit grant](https://platform.openai.com/settings/organization/billing/credit-grants) and expiration. OpenAI lists USD 200 for a full Pro 200 billing cycle. Eligibility starts after seven days of paid service. The first grant is prorated and unused credits expire. Check the [benefit terms](https://developers.openai.com/api/docs/guides/chatgpt-api-credits) and [account eligibility](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions) before each activation.

Use a dedicated project in the linked organization. The service account [belongs to that project and cannot be used outside it](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform), so it decides which organization pays: create it there. Verify that the organization has **only the included grant** and no paid balance, auto-recharge, payment method, postpaid billing or other source that can pay after the grant runs out. Confirm with OpenAI that requests made by this federated service account qualify for the benefit. The benefit guide describes project API keys and excludes Codex usage via API keys. The [workload identity guide](https://developers.openai.com/api/docs/guides/workload-identity-federation) describes API authentication. Neither an identity exchange nor an inference receipt establishes which balance OpenAI will debit.

**Leave the grant variable unset if funding is uncertain.** Project budgets can alert after spending. The absence of paid funding is the spending control: with an empty balance and nothing else that can pay, OpenAI answers [`429` with `credit_balance_exhausted`](https://developers.openai.com/api/docs/guides/error-codes#api-errors) and serves nothing. The host holds no figure of its own. It cannot enforce a dollar limit or detect a later billing change.

## Configure GitHub and OpenAI

1. Use the reviewed launchers on `main`. Protect the GitHub environment `openai-bot` with a deployment branch rule allowing only `main` and no tags. Keep the existing owner approvals, branch protections, `claude-bot` environment and delivery App unchanged.
2. Follow [GitHub federation for the OpenAI API](https://developers.openai.com/api/docs/guides/workload-identity-federation/github-actions). Create a project service account for this workload alone. Restrict its project permissions and both mappings to one choice, Responses API `Write`: [`api.responses.write` creates responses](https://developers.openai.com/api/docs/guides/terraform/service-accounts#assign-least-privilege-permissions), the narrowest permission OpenAI documents for this route. Select nothing else, and do not leave the permissions of a mapping blank. Allow the [pinned models](../tools/plan/models-openai.json) in that project. Configure the GitHub issuer `https://token.actions.githubusercontent.com` and audience `https://api.openai.com/v1`.
3. Configure two separate mappings for the same service account. Require every common claim and exactly one of the workflow and event pairs below. Match the repository and owner IDs too where supported. GitHub documents the [claims issued to each job](https://docs.github.com/en/actions/reference/security/oidc). Never log or paste the token to inspect them.

| Required claim       | Exact value           |
| -------------------- | --------------------- |
| `repository`         | `cdeust/architect-os` |
| `ref`                | `refs/heads/main`     |
| `environment`        | `openai-bot`          |
| `runner_environment` | `github-hosted`       |

| `workflow_ref`                                                                   | `event_name`        |
| -------------------------------------------------------------------------------- | ------------------- |
| `cdeust/architect-os/.github/workflows/openai-qualification.yml@refs/heads/main` | `workflow_dispatch` |
| `cdeust/architect-os/.github/workflows/loop-stage.yml@refs/heads/main`           | `workflow_run`      |

4. Set two **repository Actions variables**, `AOS_OPENAI_IDENTITY_PROVIDER_ID` and `AOS_OPENAI_SERVICE_ACCOUNT_ID`, to the mapping IDs. These are nonsecret identifiers. Keep them free of environment overrides. The reservation and Intent jobs compare the IDs without any permission to obtain a token.
5. The repository owner runs [OpenAI qualification](../.github/workflows/openai-qualification.yml) on `main` with the default `identity` input. This makes one GitHub identity request and one [OpenAI exchange](https://developers.openai.com/api/reference/workload-identity-federation). It sends no prompt and needs no grant variable. A new dispatch is required after a failure. The [host](../scripts/openai-wif.mjs) checks the job, event, issuer, claims, scope and expiration. OpenAI verifies the signature and the mapping. Only the qualification job and the two OpenAI inference jobs in this route receive `id-token: write`.

### Diagnose a refused identity check

The `identity` probe can print one additional line after `HOSTED_OPENAI_QUALIFICATION_REFUSED`. The value of `HOSTED_OPENAI_IDENTITY_STAGE` names the first check that stopped the probe. On `token-scope` it also gives the permission names received. It contains no claim, identifier, token or other response text. The `specimens` job never prints this line.

| Stage                              | What to check                                                                                                                                    |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `job`, `credentials`, `github-url` | Check the owner dispatch, first attempt, runner, repository variables and job identity configuration. The host stopped before sending a request. |
| `github-request`, `openai-request` | No attempt returned a response before the time limit. Check connectivity, the status of the service and interruptions.                           |
| `github-http`, `openai-http`       | The endpoint returned a non-200 status. For the exchange, verify the issuer, audience and mapping against the workflow.                          |
| `github-reply`, `openai-reply`     | The host could not read the bounded response or decode the GitHub identity.                                                                      |
| `github-claims`                    | The identity did not match the job or was expired. No exchange took place.                                                                       |
| `token-contract`, `token-lifetime` | Check the [exchange contract](https://developers.openai.com/api/reference/workload-identity-federation) and expiration.                          |
| `token-scope: <names received>`    | The mapping gives no permission to create a response, or one of another resource. Compare the names with the rule below.                         |
| `interrupted`                      | The host was cancelled before it sent a request.                                                                                                 |

The host reads `scope` as a list, in any order. The mapping at OpenAI is the authority, and this check is a second barrier. The list must hold at least one permission that creates a response:

| Name received                                      | Console choice               | What OpenAI documents                                                                                                                                                           |
| -------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api.responses.write`                              | Responses API `Write`        | [Creates responses](https://developers.openai.com/api/docs/guides/terraform/service-accounts#assign-least-privilege-permissions). Prefer this one.                              |
| `api.model.request`, alone or with `model.request` | Model capabilities `Request` | [Covers `/v1/responses`](https://developers.openai.com/api/docs/guides/rbac#batch-permission-implications), and also chat, audio, embeddings, images, moderations and realtime. |

Every other name must belong to the same resource: `api.responses.<name>`, `api.model.request`, or one of them without `api.`. A name without that prefix is never enough alone. A name of another resource stops the job before it sends an input, `api.model.read` included: this route never lists models. So does an absent, empty or repeated permission. After `token-scope:`, the line shows only the words that have the form of a permission name (lowercase words joined by dots) and are no part of the token. It counts the others as `(<n> withheld)`. `absent` means that the reply had no `scope`: [the mapping has no permissions](https://developers.openai.com/api/reference/workload-identity-federation), so nothing narrows the token. `not text` means that `scope` was not a string.

OpenAI does not document every name a console choice returns, nor which permission the input counter requires. The console counted two permissions for Responses API `Write`, and the second name is still unknown. If a mapping limited to that choice is refused, the names on the line show what to check in the documentation before the rule changes. Do not widen the mapping to pass the check.

If there is no stage, the job log alone does not establish where the exchange stopped. Keep the grant unset until a fresh identity check succeeds. Never print the token or enable request tracing to investigate a refusal.

## Authorize the grant and qualify the roles

Only after verifying the funding boundary, the owner sets the repository Actions variable `AOS_OPENAI_GRANT` to a JSON object with exactly these fields. Do not set another value on the environment. The variable is an expiring owner declaration. It contains no token or key, and no ceiling: an extra field, a number of requests or of tokens included, is refused. It names no organization or project either: the service account carries them, and OpenAI asks for [their headers](https://developers.openai.com/api/reference/overview#authentication) only from a caller who belongs to several organizations or uses a legacy user key.

| Field                                    | Required value                                                                      |
| ---------------------------------------- | ----------------------------------------------------------------------------------- |
| `version`                                | Integer `1`                                                                         |
| `funding`                                | String `pro-200-grant-only`                                                         |
| `paidFallback`                           | Boolean `false`                                                                     |
| `identityProviderId`, `serviceAccountId` | The two repository identifiers above                                                |
| `expiresAt`                              | Positive integer Unix time in seconds, no later than the confirmed grant expiration |

[The host](../scripts/openai-host.mjs) measures the input with [the input token endpoint](https://developers.openai.com/api/docs/guides/token-counting) and records it as the reservation of one request. For a Spec or Plan panel the host counts every prompt, then makes a single reservation for the full panel: if one count fails, no member is sent. The input an answer is billed for can differ from its count: the journal keeps both numbers, and the answer is used. The host sends no `max_output_tokens`, which [the API leaves optional](https://developers.openai.com/api/reference/resources/responses/methods/create): the capacity of the model is the only token limit of an answer. A reservation covers only that prompt and can be used once. Already submitted requests can consume credit if a later request fails, and so can a request that was cut before its answer.

Reservations survive all qualification processes in the job. Before any request, the host reads the journal of the job again: each reservation needs one answer of its own, with a distinct response ID, or a row that says it has none (`"unanswered":"usage unknown"`) or that its answer was `"unusable"`, with its usage. Otherwise the job stops at `HOSTED_OPENAI_USAGE_INVALID`. The host reads the reason of a 429, on the input count or on the inference, within the size limit of the relay and the time limit of the turn. An empty credit, a spend or usage limit, or `x-should-retry: false` lasts: it stops new admissions and cuts the other requests. The job log then names `HOSTED_OPENAI_CREDIT_EXHAUSTED` when the grant is empty, or `HOSTED_OPENAI_LIMIT_REACHED` for any other limit that lasts, without the text of the reply. A limit on the rate passes. An answer for another model than the one requested is refused as `HOSTED_OPENAI_MODEL_MISMATCH`, followed by `=` and the received name when it has [the form of a model name](../packages/contracts/src/spec-pipeline.ts). None of these is sent again, and the host never turns to another credential.

A lost connection, a 5xx, 408 or 409 reply and a 429 on the rate are different: the host [sends the request again](../scripts/openai-retry.mjs), as [Claude Code does](https://code.claude.com/docs/en/errors). So it does when the stream of an answer closes before its final event, or announces a passing failure (`server_error`, `server_is_overloaded`, `rate_limit_exceeded`, `slow_down`). Any other reason in the stream is final. It first closes the reservation, with the usage that came with the failure or as usage unknown, since OpenAI may have served the request and does not say what a 429 uses, then makes a new one. It waits as long as `Retry-After-Ms` or `Retry-After` asks, and never less than a random delay that doubles. A connection that brings no byte for five minutes is given up and its request sent again, once; the next one is waited for until the end of the turn. An answer that came whole before its connection was lost is kept. There is no number of attempts: the time limit of the turn and the declaration end them. A server that answers `x-should-retry: false` is obeyed. After a 429 whose reason cannot be read, nothing goes to a model before OpenAI has served the count of an input again. An answer cut after a whole tool call is asked for again too, because the host runs no tool before the end of an answer. Spec, Plan and Build each have their own reservations. Remove the grant variable to stop new admissions. Cancel active jobs and revoke the mapping if immediate withdrawal is necessary.

### Import one successful qualification

Run [OpenAI qualification](../.github/workflows/openai-qualification.yml) on `main` with `specimens`. Use a fresh dispatch. The first attempt must succeed. The job checks the declaration and the identity before the first slot. It counts each actual input before sending it. The launcher checks out the pinned historical base and runs the three Build cases followed by the three Review cases in separate admitted processes. Each case is a whole session with its tools, so it makes as many requests as its work needs. The host then judges the files left in the worktree against the committed predicates.

1. Inspect the owner, commit, job result and grant usage. Download the original archive named `openai-specimens-<run_id>-1-<manifest_sha256>`. Archives ending in `-partial` are diagnostic only. Never combine attempts.
2. Check the SHA-256 of the downloaded ZIP against the [artifact digest reported by GitHub](https://docs.github.com/en/rest/actions/artifacts#get-an-artifact). In an empty staging directory, verify the six JSON receipts and the seventh file, `native-openai-<client_sha256>-<run_id>.json`. Its exact bytes must hash to the suffix in the archive name. Check all six slot hashes against the manifest and confirm the same run ID, first attempt and launcher commit throughout. Each receipt name ends in `-<run_id>-<slot_number>.json`.
3. Prepare one line for the client's import history, `native-openai-<client_sha256>.source.jsonl`. In the staging directory, set `artifact_id` to the verified artifact ID and `manifest` to the manifest path. Use the [artifact response](https://docs.github.com/en/rest/actions/artifacts#get-an-artifact) to produce the compact JSON line with the keys in the order shown. Stop on any error or if any field disagrees with the verified download. Keep this command outside the repository so it cannot overwrite an existing history.

   ```sh
   gh api "repos/cdeust/architect-os/actions/artifacts/$artifact_id" |
     jq -ce 'select(.expired == false) | {run_id: .workflow_run.id, id, digest}' > "${manifest%-*.json}.source.jsonl"
   ```

4. Add the seven new files unchanged under [the specimen evidence directory](../packages/sandbox/specimens/evidence). Append the verified line, including its terminating newline, to the matching client history there. Create the history on the first import. Preserve every earlier byte. Submit the files together for owner review with the run URL, launcher commit and archive digest. Admission requires the approved files on `main`.

### Renew an unchanged client

When an [artifact expires](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts) or becomes unavailable, check the funding and grant again and dispatch a **new** qualification. A [rerun keeps its run ID](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#github-context) and cannot qualify. Start at Build slot one and repeat the import above. The last line approved for the pinned client selects the active run. A repeated run ID, malformed history, missing slot or unverifiable current artifact blocks admission. The launcher never falls back to earlier entries.

[The launcher](../packages/sandbox/src/openai-qualification.ts) checks the source [run](https://docs.github.com/en/rest/actions/workflow-runs#get-a-workflow-run) and artifact against GitHub's public metadata without credentials. A missing, expired, changed or unverifiable source blocks admission. The [verifier](../packages/sandbox/src/native-specimen-evidence.ts) rechecks the committed files, local run and response identities, role, model, input, usage and host oracle. Changes to pinned client files invalidate the old proof. The API route cannot use workstation evidence.

### Inspect a refused Build

Open the refused Build artifact and read `refusal.json`. Its `openai` entries identify the role, model, outcome and verified input and output token counts. A null usage means the host could not establish consumption. There is one entry for each request of a session. One that was cut and sent again is `unanswered`, with its usage if its failure gave one, and the session goes on. A review whose verdict does not match its schema is asked for it again in the same conversation: that request is `invalid`, and the session goes on. A session can end without a report or a verdict, or on an answer the model could not finish (`invalid`), at its time limit (`stopped`), on a request the host could not finish (`interrupted`), or because its tools were lost. Its pass is then refused and committed with what the session wrote, and the next one starts from it, as on the Claude route. An empty grant (`credit_exhausted`) or another limit that lasts (`rate_limited`) also keeps the pass, but no other Build follows: the job ends with `BUILD_SESSION_NOT_SERVED`. After an answer for another model (`model_mismatch`), or a declaration that expired before the reservation (`budget_refused`), the host admits no other request. A recorded reservation alone cannot establish usage or cost.

## Start the delivery

Verify both [Codebase to Spec checks](../.github/workflows/mcp-pair.yml) on the proposed integration and the pins on the approved launcher. The Ubuntu job runs the Linux release under the same scoped Bubblewrap policy used by the OpenAI decision job. The macOS job checks its own release under the native sandbox. Both require Spec to acknowledge the exact observations of the Intent and Step readers. Neither invokes a model.

Submit a fresh [Intent on GitHub](loop-in-detail.md#from-an-intent-to-a-spec-pull-request-on-github) with `Provider: openai` below the Status field. The owner reviews each stage PR at its exact head. Each accepted merge starts the next stage. No additional dispatch is needed between Intent, Spec, Plan and Build.

A Build and its reviews work like those of the [Claude route](loop-in-detail.md). The [session](../packages/sandbox/src/responses-agent.ts) reads the same [builder](../packages/sandbox/profiles/builder.json) or [reviewer](../packages/sandbox/profiles/reviewer.json) profile, and offers the model the tools that profile allows, as [functions](https://developers.openai.com/api/docs/guides/function-calling): `bash`, `read`, `edit` and `write` for a Build, `bash` and `read` for a review. A [small program](../packages/sandbox/src/tool-guest.ts) runs them inside `srt`, in one sandbox per session. The credential stays with the host, and the sandbox receives none. The Plan no longer lists the paths a Build may edit: the profile says where it writes, and the checks and the reviews judge what it changed.

The host counts and reserves every request of a session before it sends it. Before a conversation can pass the input its model accepts, [published with its source](../tools/plan/models-openai.json), the host asks for a [compaction](https://developers.openai.com/api/docs/guides/compaction) in a request of its own, counted and reserved like the others. That figure never refuses a session.

The [publisher](../scripts/hosted-build-result.mjs) verifies the approved policy, client digest, actual models, sessions and checks on every pass, and that every session of an accepted pass reached its end. Delivery requires the selected Build job, the independent Gate and the trial CI. The resulting PR stays in draft for the owner.

The scouts and the invented inputs of a Step have no OpenAI session yet: a policy that asks for them is refused on this route ([roadmap](technical-reference.md#what-comes-next)).

An identity probe, six replay records, a green MCP pair check and a delivered feature establish four different facts. A complete delivery needs its own linked GitHub runs, stage PRs and final draft.
