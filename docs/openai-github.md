# Run the OpenAI route on GitHub

Claude remains the default. An Intent with `Provider: openai` selects the OpenAI jobs for Spec, Plan, Build and Step review. The [Intent job](../scripts/prepare-intent.mjs) refuses publication while either the grant or the committed execution proofs are missing. The [reservation job](../scripts/spec-attempt.mjs) checks again at the selected revision. A refusal never switches providers.

This route makes direct Responses API requests. Keep personal sign-ins, Codex session files, API keys and Claude credentials out of these jobs. [Workstation delivery](grounded-delivery.md) has its own authentication and qualification.

The public [Ubuntu host check](../.github/workflows/openai-host-check.yml) tests the two historical Git inputs and stops before contacting any model. It has read access alone. The [sandbox probe](../tools/runtime/check-openai-sandbox.sh) requires isolated user, process and network namespaces. On Ubuntu 24.04, when the probe fails under a restricted host, it may add a [per-program AppArmor profile](https://documentation.ubuntu.com/release-notes/24.04/) for the system copy of Bubblewrap. It never replaces a loaded profile or changes the global namespace setting. A second failure blocks the job.

## Establish a spending boundary first

The owner links an eligible Pro subscription to an API organization in [ChatGPT billing](https://chatgpt.com/settings/billing) and verifies the actual [credit grant](https://platform.openai.com/settings/organization/billing/credit-grants) and expiration. OpenAI lists USD 200 for a full Pro 200 billing cycle. Eligibility starts after seven days of paid service. The first grant is prorated and unused credits expire. Check the [benefit terms](https://developers.openai.com/api/docs/guides/chatgpt-api-credits) and [account eligibility](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions) before each activation.

Use a dedicated project in the linked organization. Verify that the organization has **only the included grant** and no paid balance, auto-recharge, payment method, postpaid billing or other source that can pay after the grant runs out. Confirm with OpenAI that requests made by this federated service account qualify for the benefit. The benefit guide describes project API keys and excludes Codex usage via API keys. The [workload identity guide](https://developers.openai.com/api/docs/guides/workload-identity-federation) describes API authentication. Neither an identity exchange nor an inference receipt establishes which balance OpenAI will debit.

**Leave the grant variable unset if funding is uncertain.** Project budgets can alert after spending. The absence of paid funding is the external spending control. The local limits below bound each job in requests and tokens. They cannot enforce a dollar limit across runs or detect a later billing change.

## Configure GitHub and OpenAI

1. Use the reviewed launchers on `main`. Protect the GitHub environment `openai-bot` with a deployment branch rule allowing only `main` and no tags. Keep the existing owner approvals, branch protections, `claude-bot` environment and delivery App unchanged.
2. Follow [GitHub federation for the OpenAI API](https://developers.openai.com/api/docs/guides/workload-identity-federation/github-actions). Create a project service account for this workload alone. Restrict its project permissions and both mappings to `api.model.request`. Allow the [pinned models](../tools/plan/models-openai.json) in that project. Configure the GitHub issuer `https://token.actions.githubusercontent.com` and audience `https://api.openai.com/v1`.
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

## Authorize bounded use and qualify the roles

Only after verifying the funding boundary, the owner sets the repository Actions variable `AOS_OPENAI_GRANT` to a JSON object with exactly these fields. Do not set another value on the environment. The variable is an expiring owner declaration. It contains no token or key.

| Field                                    | Required value                                                                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------------- |
| `version`                                | Integer `1`                                                                              |
| `funding`                                | String `pro-200-grant-only`                                                              |
| `paidFallback`                           | Boolean `false`                                                                          |
| `identityProviderId`, `serviceAccountId` | The two repository identifiers above                                                     |
| `organizationId`, `projectId`            | The verified API organization and project IDs                                            |
| `expiresAt`                              | Positive integer Unix time in seconds, no later than the confirmed grant expiration      |
| `maxRequests`                            | Positive integer ceiling on inference requests per job                                   |
| `maxTotalTokens`                         | Positive integer ceiling on reserved input and output tokens per job                     |
| `maxOutputTokens`                        | Positive integer ceiling on output tokens per inference, strictly below `maxTotalTokens` |

[The host](../scripts/openai-host.mjs) counts the requested input using [the input token endpoint](https://developers.openai.com/api/docs/guides/token-counting) and reserves that count plus the full output allowance before sending each request. Reservations survive all qualification processes in the job. The host checks reported usage and distinct response IDs, rejects interrupted reservations and stops on a 429. It never retries against another credential. Spec, Plan and Build each have their own job budget. Remove the grant variable to stop new admissions. Cancel active jobs and revoke the mapping if immediate withdrawal is necessary.

Run the owner workflow once with `specimens`. Before the first exchange the job checks that its allowance covers at least six requests and six full output caps plus a positive input for each. Each real input is counted before its request. Only the paths from the committed fixture predicates are in scope for these trials. It checks out the pinned historical base and runs the three Build cases followed by the three Review cases in separate admitted processes. Inspect the run, the measured grant use and the `openai-specimens-<run_id>` artifact. A failed run can leave partial evidence. Never combine partial runs or fabricate a missing slot.

Submit all six unchanged evidence files for review under [the specimen evidence directory](../packages/sandbox/specimens/evidence). Keep the source run, commit and artifact digest with that review. The [verifier](../packages/sandbox/src/native-specimen-evidence.ts) reads the committed files, replays the host oracle and checks the current launcher, model, input, role, usage and unique identities. A change to a pinned client file invalidates its old proof. The API route cannot use workstation evidence. The owner must approve the evidence before the launcher on `main` can accept that route.

## Start the delivery

Verify both [Codebase to Spec checks](../.github/workflows/mcp-pair.yml) on the proposed integration and the pins on the approved launcher. The Ubuntu job runs the Linux release under the same scoped Bubblewrap policy used by the OpenAI decision job. The macOS job checks its own release under the native sandbox. Both require Spec to acknowledge the exact observations of the Intent and Step readers. Neither invokes a model.

Submit a fresh [Intent on GitHub](../README.md#from-an-intent-to-a-spec-pull-request-on-github) with `Provider: openai` below the Status field. The owner reviews each stage PR at its exact head. Each accepted merge starts the next stage. No additional dispatch is needed between Intent, Spec, Plan and Build.

Check the `files` field of the reviewed Plan before approval. It must list every path to edit, including tests and the journal. A path mentioned in an error message, brief or review grants no additional access. The [Build adapter](../scripts/openai-agent.mjs) sends a bounded text packet with the committed instructions and named files. The model has no shell or file tools. The host applies only unambiguous edits to allowed paths, then runs the admitted checks. A separate model sees the original and current text across all passes and returns a structured verdict. The [publisher](../scripts/hosted-build-result.mjs) verifies the approved policy, client digest, actual models, sessions, checks and paths changed on every pass. Delivery requires the selected Build job, the independent Gate and the trial CI. The resulting PR stays in draft for the owner.

An identity probe, six replay records, a green MCP pair check and a delivered feature establish four different facts. A complete delivery needs its own linked GitHub runs, stage PRs and final draft.
