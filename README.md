# Architect OS

**From an approved requirement to a pull request you can audit.** Architect OS runs engineering agents in isolated sessions. You approve the work up front; the host keeps the patch, test results and review decisions, and stops the change if a required check fails.

[Quick start](#quick-start) · [First Plan preview](#3-try-a-plan-preview) · [Configure your workflow](#configure-your-workflow) · [How it works](#how-it-works) · [Full architecture](#full-architecture) · [Evidence and limits](#evidence-and-limits)

## Quick start

**Try a real Plan preview before connecting a model or your project.** Start with a local workstation install. You don't need a model account, API key, database or Docker for this path.

### What do you need to see a first Plan on your machine?

![E5: four cards. You take a trusted copy and the exact Node it names; one command makes a private folder and builds it, when the disks have the free space it says; the host checks sample files and shows you a Plan, without calling a model; then nothing has started, and you choose GitHub or Claude Code. The first three cards say what stops them.](docs/diagrams/explain/first-plan.svg)

### 1. Get a trusted copy

For development, Gate or Deliver, use a Git checkout:

```sh
git clone https://github.com/cdeust/architect-os.git
cd architect-os
cat .nvmrc
```

Just trying it? Use a [versioned source archive](docs/install-artifact.md) instead. On **macOS or Linux** (**WSL2** on Windows), install the exact Node version printed by `.nvmrc`, with npm. See [where to install Node](docs/workstation.md); `nvm use` alone doesn't satisfy the host check. Allow more than **32 GiB free** on the runtime volume and **2 GiB free** on your home volume.

### 2. Install and verify

For a checkout on an external disk, [configure a volume workstation](docs/workstation.md#use-a-different-disk-or-an-existing-runtime) to keep each command's home beside its temporary files.

For a new default setup, with no custom runtime configured:

```sh
sh scripts/install-workstation
```

Look for **`Architect OS is installed and type-checked.`** The installer creates a private runtime under `$HOME/.architect-os-runtime` if it doesn't exist, installs locked dependencies and compiles the project. It won't add a marker to an existing folder. Use your own account: file modes must bind every command, so the launcher gives up the superuser's exemption on Linux and refuses the superuser on macOS. If you need another disk, already have a runtime, or get a refusal, see the [workstation configuration guide](docs/workstation.md).

### 3. Try a Plan preview

Before running host commands or starting Claude Code, set the path printed by the installer. For the default setup:

```sh
export ARCHITECT_OS_RUNTIME_ROOT="$(cd "$HOME/.architect-os-runtime" && pwd -P)"
```

Then run the included example from the installation directory:

```sh
./aos -- npm run --silent plan -- summary \
  docs/examples/first-plan/define.json docs/examples/first-plan/proposal.json docs/examples/first-plan/policy.json
```

**Expected:** a Markdown Plan with the objective, verification, acceptance criteria, host policy and execution fingerprint. This doesn't approve anything, start an agent or change your project. See [how to read the preview](docs/first-plan.md).

Keep the runtime export for new shells. The runtime keeps private receipts, logs and temporary files outside the checkout. Keep its physical path at 43 bytes or fewer: the scripts that start a sandbox refuse a longer root with `aos: RUNTIME_ROOT_TOO_LONG`, because the Unix socket of a sandbox must fit in 103 bytes ([why](docs/design/journal/256.md)).

## Configure your workflow

For a new project, the [workstation guide](docs/workstation.md#prepare-a-project-for-step) shows how to install and prepare its local Step worktree in one command. The preview archive remains a Plan-only path.

You only need the setup for the path you choose:

- **Review a feature on GitHub.** In Architect OS, [submit an intent for review](#from-an-intent-to-a-spec-pull-request-on-github). Merging an approved intent starts Spec generation and can incur model charges. The hosted path requires [your Claude subscription token and the delivery App](docs/infrastructure.md#the-loop-on-github).
- **Use the Claude Code plugin.** Run `/plugin install architect-os --marketplace cdeust/architect-os` inside Claude Code. Then run `/architect-os:verify /absolute/path/to/architect-os` to check your host, `/architect-os:capture-intent` to write an intent in the parts of the host's intent form, `tools/plan/intent-form.json`, `/architect-os:plan-preview` to preview a Plan without starting a Step, or `/architect-os:deliver-feature` to go from a plain-language feature description or that intent to an audited pull request without touching internal host plumbing. The host checks that the requested Step model routes have recorded evidence before any model session. The host reads the intent from your private directory in that form (reading rules: `docs/design/journal/191.md`); the Plan it displays follows `tools/plan/plan-form.json`. The operator then approves the exact Markdown Plan in a terminal. See the [plugin guide](docs/install-claude-code.md) for compatibility and the two-command install.
- **Use Codex.** Install the [Codex companion](docs/install-codex.md). Invoke `$architect-os-start` to prepare an Intent or supervise a [grounded OpenAI delivery](docs/grounded-delivery.md) through a trusted workstation. Use `$review-sdlc-evidence` for a read-only review.
- **Run a supervised Step.** Install and sign in to Claude Code for Claude sessions and reviews. [Pin the Spec producer](docs/define.md#pin-the-spec-producer) for [Define](docs/define.md), then [prepare and approve a Plan](docs/plan.md). To see which files of a Plan the code graph of the repository already knows, [provision the pinned Codebase and run `plan prepare-graph`](docs/plan.md#check-the-files-of-a-plan-against-the-code-graph). To see supplied Codebase evidence beside an unchanged pending Plan, [preview Spec impact separately](docs/plan.md#preview-advisory-codebase-impact-from-spec). For a Codex Astra or Sol builder, use the [SBX setup](packages/sandbox/README.md#codex-in-docker-sbx) to provision the pinned tools, archive and request limits. Claude reviews still use SRT.
- **Connect another MCP client.** Follow the [local gateway guide](docs/operating.md#run-a-local-mcp-gateway) for a private broker key, a separate client token and an in-memory first run. The gateway and the Step loop are separate. You don't need the gateway to verify the host or use the plugin.

Running the repository's sandbox tests? See [Testing](docs/testing.md) for prerequisites, including `bubblewrap`, `socat` and `ripgrep` on Linux/WSL2.

## How it works

**One request, three repositories.** Architect OS runs [Codebase](https://github.com/cdeust/ai-architect-mcp-codebase) and [Spec](https://github.com/cdeust/ai-architect-mcp-spec) one after the other; they never call each other. The names in the picture come from Intent 412, and each station says what stops it. Its Spec and its Plan were merged; its first build was refused, so nothing of it is on `main`. It shows how the loop works; [the catalogue](docs/catalogue.md) says how far each brick is built.

![One request, from a sentence to main, in six stations. You write an intent and approve it on GitHub. Codebase, without network, finds the files and declarations it names, and the host seals the answer. Spec asks, holding no credential, and the host calls the models; on GitHub, a refused Spec is repaired within a fixed bound. You approve each merge, and each merge opens the next stage. Isolated sessions build, test and review; the credential stays with the host, and a refused build goes back to its builder, within a fixed bound. GitHub proves it again, a person approves, then it is merged. Each station says what stops it, and a green seal marks where the host checks Codebase's digest again.](docs/diagrams/three-repositories.svg)

**Spec to local Git: verified.** In [the paired run (§244)](docs/design/journal/244.md), the UTC date rule in the reviewed Plan reached the delivered Step unchanged. The same test failed before the build and passed all three cases after it. The host pushed the work branch to a local Git repository and left `main` untouched.

The plugin ZIP, Spec over MCP stdio, admission and SRT were real. The model replies, approval and forge were scripted. The target required the Step and its test but declared no gate or CI. The next diagram says where each station of the loop stands: what is on `main`, what is decided and what is not shown to work yet.

![Where architect-os stands, in nine cards. Seven stations take a request to a merged commit and learn from it: intent and Spec, approve and admit, build, check and review, gate and deliver, review and merge, reflect. Then what the host and its sessions run inside, and the MCP platform. Each card says where it runs and what happens there, and draws one square per brick: green when it is on main with its scenarios, amber when it is a gap, a practice not shown to work yet, dashed when it is next on the roadmap, grey when it does not apply. Each gap is named with the title of its brick.](docs/diagrams/overview.svg)

The gateway and the Step loop are separate paths. The gateway authenticates MCP calls and routes them to modules or task workers; only the data process holds the database URL and only the broker holds its provider key, and it bounds each task token to a closed list of models, a ceiling of `max_tokens` and a number of requests. The Step host checks admission, starts isolated sessions, and retains the patch and verdicts. The builder can write the worktree, not Git metadata; reviewers cannot write the worktree, and they are held to the `REVIEW.md` the destination of the change holds, which the host reads in the destination commit and never in the tree under review. The build gets, the same way and as data, the skills the target declares, each `SKILL.md` hashed in the record ([journal §222](docs/design/journal/222.md)). Delivery binds the target description in the admission receipt and opens a pull request (never a direct push to the destination) with a host-rendered body for an external reader.

Spec's independent review judges each architecture claim of the Define twice, under two models that did not draft it. The plugin's planning request takes both from [`tools/plan/models.json`](tools/plan/models.json), as the picture of the three repositories does ([journal §279](docs/design/journal/279.md)).

When a target names policy skills, pass its description and worktree [before planning](docs/define.md#drive-spec-planning). Define, Plan and their reviewers get the same repository practices as data. The Plan shows the commit and digests; admission and Step recheck them. No skill grants a tool or replaces a check.

The [workstation path](docs/grounded-delivery.md) supports explicit OpenAI subscription and Claude routes. Codebase analyzes the selected Git commit. Spec runs Define and Plan with separate reviews. The operator approves the Plan, then Step checks the observed commit, tree and delivery target. A missing model, account or native qualification stops the run. [Gemini](docs/plan-models.md) is available for standalone Plan drafting. The hosted loop and required GitHub review retain their existing account rules.

The planning request reads the target before any model runs. Each acceptance check the target requires is declared there by its command and limit; the request copies it into the policy, refuses a check named without its command or a target where nothing would judge the change (no check and no gate), and asks for an explicit size of the change (`--request-size tiny` or `standard`). The request names who pays the planning, from the host's Claude mode (`subscription` or `api-key`), and `plan:spec` ends with the estimated cost of that command and of the planning so far at the public API price, never an invoice ([journal §283](docs/design/journal/283.md)). Admission then refuses a Step that would play another command under that name ([journal §280](docs/design/journal/280.md)).

For a supervised Plan, you can [bind each acceptance criterion to a required check](docs/plan.md#bind-acceptance-criteria-to-checks). The host shows the binding before approval and checks that the code still matches the tested Git tree before committing the Step.

After you approve the Markdown Plan, the plugin asks the host to [admit the Step](docs/plan.md#issue-the-step-admission-receipt) in one call. The host checks the proof from committed specimen replays twice, in memory, before sealing a receipt. A separate proof file is optional. The Plan you approve is written for a reader without technical knowledge: the host lays it out from the validated contract, without a model, and commits it with the Step as `steps/<name>/plan.md`, beside `steps/<name>/spec.md`, the specification alone. Each shows the fingerprint of the contract it was laid out from, and admission refuses a `plan.md` that is not the one approved ([journal §282](docs/design/journal/282.md)). After the last review, the host lays out `steps/<name>/report.md` the same way: what was built, the proof for each acceptance criterion, the checks, who reviewed with which model and verdict, the findings left open and what is not proved; the record binds it, and the pull request opens with it ([journal §287](docs/design/journal/287.md)). This supervised command keeps the original intent private. The GitHub workflow below commits it before planning.

More questions, each answered by a few cards read from top to bottom, drawn for a phone. Every view is generated from [`docs/diagrams/architecture/`](docs/diagrams/architecture/) (`./aos -- npm run diagram:architecture`). A picture types no count and no model name: [`facts.json`](docs/diagrams/architecture/facts.json) says where the code holds each one. What a sandbox profile, a workflow, the ruleset of `main` or the plugin's commands say is read from their files, and the gate refuses a picture that no longer says it ([journal §447](docs/design/journal/447.md)).

### How does a feature reach GitHub?

![E1: one feature, ten commands. You ask and Spec writes; you read a Plan in plain words and approve it; the host admits the Step; isolated sessions build, test and review it; the host proves it again and opens a pull request you read. Each card says what stops it.](docs/diagrams/explain/e2e-feature.svg)

#### From an intent to a Spec pull request on GitHub

Omit `Provider` or use `Provider: anthropic` for the existing Claude jobs. For `Provider: openai`, [qualify the GitHub identity, grant and two execution roles](docs/openai-github.md) first. OpenAI stays disabled until the owner configures the grant and the trusted launcher holds all six replay records. A missing route, including a hosted Gemini request, stops before the App creates either branch. No provider is substituted.

On changes to the MCP pins or their integration, [MCP pair](.github/workflows/mcp-pair.yml) checks a public sample on GitHub. It stops when Spec acknowledges the source observations from Codebase, before any model call or delivery attempt.

1. Submit the feature name and the complete intent to [Intent delivery](.github/workflows/intent-delivery.yml) on `main`. The delivery App opens a PR for `steps/_review/<name>/intent.md` against a new `step/<name>` branch based on `main`. Keep `steps/<name>/` available for the [execution record](docs/design/journal/367.md).
2. Review and merge the intent. [Loop stage](.github/workflows/loop-stage.yml) runs from `main`. It selects the approved merge (`execution_sha`) even if another commit follows. Architect OS runs [pinned Codebase](tools/runtime/codebase-pins) against the committed files. The [Spec attempt check](scripts/spec-attempt.mjs) reserves that revision and binds the digest of the observations before any model call. Plan and Build check the reviewed receipt against that reservation. A failed attempt can leave the revision reserved without producing a PR.
3. The selected job reads the accepted intent at that commit. Both `generate-spec` ([Claude](docs/design/journal/420.md)) and `generate-openai` ([OpenAI](docs/openai-github.md)) use the [pinned Spec producer](tools/define/producer.json) to draft and independently review the specification. Only a reviewed result reaches `deliver-spec`. The App opens a PR against the same feature branch with `spec.md`, `define.json` and `define-review.json` in the intent directory. Review the text together with the structured result and its review.

If a Spec or a Plan is refused, [open the artifact of its run](docs/define.md#read-why-a-stage-was-refused): it holds the refused texts and the reviewers’ reasons. A refused Build leaves [the commits of its passes and what refused each one](docs/infrastructure.md#when-a-build-is-refused). Read them before you propose a new attempt.

[Every stage PR and revert](docs/design/journal/353.md) needs approval of the exact head and a merge by a declared developer. An outstanding change request from a declared developer blocks progression. A revert removes the complete Spec or Plan package together. Merging it selects that stage again at the new revision.

#### From an approved Spec to a Plan

Merging the Spec selects the [Plan job](docs/plan.md#hosted-plan-on-github). A fresh session with the [same pinned producer](docs/design/journal/388.md) reads the approved files and drafts the Plan without repeating Define. A successful independent review lets the App propose `plan.md`, `reviewed-plan.json` and `policy.json` together. Review all three before approving and merging the PR into `step/<name>`.

#### From an approved Plan to a delivery PR

Merging the approved Plan selects Build. The [trusted launcher](docs/design/journal/383.md) verifies the seven reviewed files and their history. The host installs dependencies and compiles in the [builder’s own worktree](docs/design/journal/397.md). The host then [checks the change itself](docs/infrastructure.md#the-checks-of-a-change): it compiles, its scenarios pass, and what they say of the code before it. A separate reviewer checks the result against the Plan. When a check or the review refuses a pass, the same job plays [the next one](docs/design/journal/446.md), two at most. After an accepted pass a fresh runner restores the candidate commit. The delivery App pushes it to a trial branch, whose CI is [the one Gate before the pull request](docs/design/journal/499.md), and waits for its Linux verdict before opening a [draft PR toward `main`](docs/design/journal/393.md). The draft links to the Build attempt and to the accepted intent, spec and plan with the pull requests that hold their approvals, and waits for the owner's decision. Step review and Claude review of the PR are separate. The PR reviewer skips drafts, and every PR into `main` needs [the owner's approval](docs/infrastructure.md#how-a-pull-request-reaches-main).

Before a review treats a scenario batch as green, Build checks Cucumber’s terminal result and exit status and rechecks the bytes of its copied sources and compiled files. An incomplete run or a changed copy is not evidence that the change passes. [What the host verifies and what remains unproved](docs/design/journal/456.md). The [follow-up checks](docs/design/journal/457.md) measure its observations independently and exercise the four planned job families in the delivery fixture; the [next observations](docs/design/journal/458.md) cover the runner itself as well as the individual batch result.

**Verification in progress.** [Intent #367](https://github.com/cdeust/architect-os/actions/runs/50663007221/job/156330026588) and [Intent #369](https://github.com/cdeust/architect-os/actions/runs/50670821115/job/156354416876) automatically started Define. Both stopped at the same fixed output limit during drafting. [Hosted Spec and Plan](docs/design/journal/395.md) now use each model’s reported capacity and require a complete streamed reply. After [Intent #371](https://github.com/cdeust/architect-os/pull/371), GitHub published [Spec #372](https://github.com/cdeust/architect-os/pull/372) and [Plan #373](https://github.com/cdeust/architect-os/pull/373) automatically after each approved merge. The [Build review](https://github.com/cdeust/architect-os/actions/runs/50698246492/job/156441203835) requested changes. No delivery PR was opened.

A [local replay of Intent #371](docs/design/journal/400.md) ran Codebase 0.15.0 and the Spec server together, and a [replay of Intent #384](docs/design/journal/405.md) ran the pinned Codebase 0.16.0. With controlled model replies, the Build reader accepted the seven files and rejected a changed grounding digest. [Intent #412](https://github.com/cdeust/architect-os/pull/412) then went as far on GitHub: its [Spec](https://github.com/cdeust/architect-os/pull/413) and its [Plan](https://github.com/cdeust/architect-os/pull/414) were merged. Its [Build](https://github.com/cdeust/architect-os/actions/runs/51666479986) ended, and the review requested changes, so no delivery PR was opened: the sessions [had no shell on Linux](docs/design/journal/450.md), and no check gave the review a fact to read. Both are now corrected, and a refused pass now [goes back to the builder](docs/design/journal/446.md). None of this has run on GitHub yet: a Build that its review accepts remains to be verified.

[Intent #357](https://github.com/cdeust/architect-os/pull/357) triggered [Spec generation](https://github.com/cdeust/architect-os/actions/runs/50587819587). Federation succeeded. Generation stopped before publication. The original log cannot identify the cause. The [job diagnostics](docs/design/journal/381.md) now distinguish an execution failure from a completed review that needs attention. [The local replay](docs/design/journal/373.md) used simulated model responses. A successful Build and delivery still need [live verification](docs/technical-reference.md#what-comes-next).

The [Codebase reader and Define driver](docs/design/journal/348.md) can bind exact symbol matches from a selected Git tree to drafting and independent review. An [isolated delivery trial](https://github.com/cdeust/aos-witness/pull/9) also confirmed publication and an independent verdict on the same commit. The trial ran without a model.

### Which process holds which credential, what crosses each boundary instead, and what can a session never see?

![E2: who holds which credential. On your machine, a session gets a token and a proxy holds your Claude login. Each sandbox profile, with what it reaches and the token it holds. On the MCP platform, one process reads the key. On GitHub, every job that receives the token of the owner's Claude plan, every job that holds the key of a GitHub App, and every job that proves its identity, each read from its workflow. Last, the shapes of keys the host refuses in a text.](docs/diagrams/explain/credentials.svg)

The [owner mention](docs/design/journal/248.md) splits proposal and publication. The model can only read the forge. A separate job checks the exact request, branch and head before writing. A hosted run still needs to confirm what subprocesses see.

### Once deliver opens a pull request, what runs on GitHub, from whose files, and what merges it?

![E3: the App opens the pull request, so that the owner can approve it; the jobs of the gate are those of main: some run your change with its own gate tools, play every scenario, break each changed line and give the verdicts of Linux and macOS, and the others follow the scripts of main alone; the Claude review follows the rules of main and reads the whole change in parts, one session for each, and approves only if every part is approved; the resolver posts aos-verdict, then merges the approved commit alone, on the signed gate, the review and the owner's approval; then the gate runs once more on the merge commit.](docs/diagrams/explain/pr-to-main.svg)

### Which decisions of architect-os are proved rather than tested, who checks the proof, and what happens without it?

![E7: a proof covers every case where a test plays some. The programs of rattle, each with what it decides. A script holds no rule of its own: it looks the answer up in the table its program prints, and a case with no line is an error. On a pull request, main proves each program with its own script and tools, or finds the signed proof of the very same files. The job that proves them also weakens them on purpose to see them refused, and nothing merges without a receipt that names the proof.](docs/diagrams/explain/proofs.svg)

**What the CI decides can be proved.** A decision of `rattle/` is a program proved in [Rattle](https://github.com/anthropics/rattle), and the scripts read the table that it prints. The gate proves the decisions of a pull request with the script and the tools of `main`, never with those of the pull request, or finds the signed proof of the very same files, and the resolver merges nothing without that proof, nor a head that would leave `main` with decisions nobody judged together ([how the gate requires it](docs/infrastructure.md#the-receipt-of-the-gate), [journal §430](docs/design/journal/430.md)).

### When a check fails or a review blocks, what does the host keep, how does the next pass start, and how does a lesson reach the passes after it?

![E4: a refused pass is kept and committed by the host; the next pass starts with the reasons in its brief and a new receipt; after the last relaunch it comes back to you; a session that can only read looks for the cause; the lesson joins the base of errors that later passes read; an error seen again needs a check.](docs/diagrams/explain/refused-pass.svg)

### Which jobs does GitHub start by itself, what may each one do, and what waits for the owner?

![E6: every job GitHub starts on a schedule, with how often, read from its workflow. The bands compare how often the gate of main fails, and a session that can write nothing looks for the cause. The scan reads the code part by part: one session looks for flaws, another tries to prove them wrong. The watch turns red when a source we rely on has moved, and asks for a diagnosis first. A diagnosis of the bands, a new alert or a known flaw in a package leaves one draft, and none is planned before the owner has sorted it.](docs/diagrams/explain/scheduled.svg)

A scheduled Watch run can leave a draft for human triage. A failed job alone is never enough. It never opens a pull request. [How to check the run and triage the draft](docs/design/anthropic-watch.md#portée-de-maintain-c-3).

A review reads what a pull request changes. The scan of the codebase reads the rest: each day it checks whether an area is due, one session of Claude looks for flaws in it, and a second one, which has not seen the reasoning of the first, tries to prove each of them wrong. What remains becomes a code scanning alert that only the maintainers can read, and new alerts leave one draft for the same triage. The first scheduled scan, on 25 December 2026, was refused before its sessions started, so no part has been read yet. [How to run it and answer an alert](docs/infrastructure.md#which-commit-a-run-takes-its-files-from).

### What happens when a client calls a tool?

![E8: one call to the MCP platform. A client names a tool and shows its token to the gateway, the only way in. The gateway checks the tool, the token and the quota, then opens a task with its own token and its own limits. A sealed worker runs the agent, and only the broker holds the API key. A module asks for named operations, and only the data process opens the database. The client gets a result or a named refusal, and no line the gateway writes about it keeps the input or the answer.](docs/diagrams/explain/gateway-call.svg)

This path is separate from the loop that builds a feature. [How to run a gateway on your machine](docs/operating.md#run-a-local-mcp-gateway).

## Which of the playbook's practices does architect-os cover, and where are its gaps?

The standard we align to, in its own structure: the practices of Anthropic's AI-native SDLC playbook, one card each, entry points first. A card says what figure 3 of the playbook (p. 9) requires before its practice and what only helps it, then what our bricks give it: each word of coverage is computed from the brick files that cite the practice. The local replay verified the link between Spec and delivery. It did not commit the planning documents (C-2) or show a breach of the control bands diagnosed and triaged on GitHub (C-3).

For contributors: [the one-page project instructions](CLAUDE.md) keep the build, test and review rules in view. Look up individual commands and boundary details in the [engineering reference](docs/engineering.md).

![One card per practice of Anthropic's AI-native SDLC playbook, entry points first, then by how many required steps come before it, then Auto mode and Claude on call, which no dependency graph draws. Each card names the practices the playbook requires before it and those that only help it, with the number of their cards. It then says whether the practice is covered, with how many of its bricks are ready, partial or not applicable, draws a square per brick, counts them, and names each gap with the title of its brick.](docs/diagrams/playbook.svg)

## Full architecture

Every brick of architect-os is in [the catalogue](docs/catalogue.md), one picture per part: each station of the loop, then what the host and its sessions run inside, the MCP platform, and where architect-os holds more than the playbook. Each brick says what is on `main` (`ready`, with its scenarios), decided (`next`), not shown to work yet (`gap`, a practice of the playbook, with the correction that closes it) or not applicable, and the practice of the playbook it realises. The catalogue is generated from one file per brick, so a pull request changes its own brick and never another's.

[Open the catalogue](docs/catalogue.md) · [What each part runs and who holds it](docs/diagrams/architecture.svg?raw=true) · [Sandbox profiles](docs/diagrams/isolation-profiles.svg?raw=true) · [Spec integration](docs/technical-reference.md#orchestration-with-spec) · [Repository layout](docs/technical-reference.md#layout)

## Evidence and limits

- [What is proven and how to replay it](docs/technical-reference.md#what-is-proven-and-how-to-replay-it), with links to the tests for the gate, sandbox and native builders.
- [What comes next](docs/technical-reference.md#what-comes-next) and [what remains unproven](docs/technical-reference.md#what-is-not-proven). The [live demo](https://github.com/cdeust/clsx-aos-demo/pull/1) used a pinned source build and a target with no gate or CI ([§162](docs/design/journal/162-premiere-boucle-reelle-clsx.md)). A published Spec release and a complete delivery on Architect OS with both its host gate and hosted CI remain open. The [review](https://github.com/cdeust/architect-os/actions/runs/50574270334) and [post-merge checks](https://github.com/cdeust/architect-os/actions/runs/50574462888) for [#355](https://github.com/cdeust/architect-os/pull/355) show the separate checks on changes to Architect OS.
- [Operating and delivery](docs/technical-reference.md#operating-and-delivery-reference) and [CI setup](docs/infrastructure.md), including prerequisites and repository commands.
- The cost of an accepted Step, every pass of its series included, and the share of each prompt read from the cache: `./aos -- npm run step:cost` computes them from the records the commit at HEAD holds in `steps/`, never the working directory (journal §148).
- [Experiment journal](docs/design/journal.md), closed at its section 143, then [one file per section](docs/design/journal/), and [cost baseline](docs/technical-reference.md#cost-baseline-the-fixed-cost-of-a-sessions-context-on-short-fix-tasks).

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
