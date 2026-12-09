# Architect OS

**From an approved requirement to a pull request you can audit.** Architect OS runs engineering agents in isolated sessions. You approve the work up front; the host keeps the patch, test results and review decisions, and stops the change if a required check fails.

[Quick start](#quick-start) · [First Plan preview](#3-try-a-plan-preview) · [Configure your workflow](#configure-your-workflow) · [How it works](#how-it-works) · [Full architecture](#full-architecture) · [Evidence and limits](#evidence-and-limits)

## Quick start

**Try a real Plan preview before connecting a model or your project.** Start with a local workstation install. You don't need a model account, API key, database or Docker for this path.

![Three setup stages: get a trusted copy and the pinned Node, run the workstation installer, and try a local Plan preview.](docs/diagrams/setup-overview.svg)

### 1. Get a trusted copy

For development, Gate or Deliver, use a Git checkout:

```sh
git clone https://github.com/cdeust/architect-os.git
cd architect-os
cat .nvmrc
```

Just trying it? Use a [versioned source archive](docs/install-artifact.md) instead. On **macOS or Linux** (**WSL2** on Windows), install the exact Node version printed by `.nvmrc`, with npm. See [where to install Node](docs/workstation.md); `nvm use` alone doesn't satisfy the host check. Allow more than **32 GiB free** on the runtime volume and **2 GiB free** on your home volume.

### 2. Install and verify

For a new default setup, with no custom runtime configured:

```sh
sh scripts/install-workstation
```

Look for **`Architect OS is installed and type-checked.`** The installer creates a private runtime under `$HOME/.architect-os-runtime` if it doesn't exist, installs locked dependencies and compiles the project. It won't add a marker to an existing folder. If you need another disk, already have a runtime, or get a refusal, see the [workstation configuration guide](docs/workstation.md).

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

Keep the runtime export for new shells. The runtime keeps private receipts, logs and temporary files outside the checkout.

## Configure your workflow

For a new project, the [workstation guide](docs/workstation.md#prepare-a-project-for-step) shows how to install and prepare its local Step worktree in one command. The preview archive remains a Plan-only path.

You only need the setup for the path you choose:

- **Use the Claude Code plugin.** Run `/plugin install architect-os --marketplace cdeust/architect-os` inside Claude Code. Then run `/architect-os:verify /absolute/path/to/architect-os` to check your host, `/architect-os:plan-preview` to preview a Plan without starting a Step, or `/architect-os:deliver-feature` to go from a plain-language feature description to an audited pull request without touching internal host plumbing. The host checks that the requested Step model routes have recorded evidence before any model session. The operator then approves the exact Markdown Plan in a terminal. See the [plugin guide](docs/install-claude-code.md) for compatibility and the two-command install.
- **Run a supervised Step.** Install and sign in to Claude Code for Claude sessions and reviews. Start with [Define](docs/define.md), then [prepare and approve a Plan](docs/plan.md). For a Codex Astra or Sol builder, use the [SBX setup](packages/sandbox/README.md#codex-in-docker-sbx) to provision the pinned tools, archive and request limits. Claude reviews still use SRT.
- **Connect another MCP client.** Follow the [local gateway guide](docs/operating.md#run-a-local-mcp-gateway) for a private broker key, a separate client token and an in-memory first run. The gateway and the Step loop are separate. You don't need the gateway to verify the host or use the plugin.

Running the repository's sandbox tests? See [Testing](docs/testing.md) for prerequisites, including `bubblewrap`, `socat` and `ripgrep` on Linux/WSL2.

## How it works

![The host verifies paged Spec writes, turns approved requirements into an admitted Step, checks isolated work, and delivers a pull request or records a refusal.](docs/diagrams/workflow-overview.svg)

The gateway and the Step loop are separate paths. The gateway authenticates MCP calls and routes them to modules or task workers; only the data process holds the database URL and only the broker holds its provider key, and it bounds each task token to a closed list of models, a ceiling of `max_tokens` and a number of requests. The Step host checks admission, starts isolated sessions, and retains the patch and verdicts. The builder can write the worktree, not Git metadata; reviewers cannot write the worktree. Delivery binds the target description in the admission receipt and opens a pull request (never a direct push to the destination) with a host-rendered body for an external reader.

## Full architecture

How architect-os realises Anthropic's AI-native SDLC playbook: the playbook's own map of its plays (figure 3), the artifact each stage commits for the next, then each play with what is on `main` (`ready`), decided (`next`), lacking (`gap`, with the correction that closes it) or not applicable, and where architect-os holds more than the playbook. The image is generated from one file per brick (`docs/diagrams/architecture/`, `./aos -- npm run diagram:architecture`), so a pull request changes its own brick and never another's.

[![Architect OS against Anthropic's AI-native SDLC playbook: figure 3 of the playbook, the artifact rail, one card per play with ready, next, gap and n/a bricks, isolation and host, the MCP platform, and where architect-os holds more than the playbook.](docs/diagrams/architecture.svg)](docs/diagrams/architecture.svg)

[Open the full-size diagram](docs/diagrams/architecture.svg) · [Sandbox profiles](docs/diagrams/isolation-profiles.svg) · [Spec integration](docs/technical-reference.md#orchestration-with-spec) · [Repository layout](docs/technical-reference.md#layout)

## Evidence and limits

- [What is proven and how to replay it](docs/technical-reference.md#what-is-proven-and-how-to-replay-it), with links to the tests for the gate, sandbox and native builders.
- [What comes next](docs/technical-reference.md#what-comes-next) and [what is not proven](docs/technical-reference.md#what-is-not-proven). On 6 December 2026 the first live real-model end-to-end paired loop (`plan:spec` → `plan` → `admit` → `step` → `deliver`) ran against a third-party demo repository ([`cdeust/clsx-aos-demo#1`](https://github.com/cdeust/clsx-aos-demo/pull/1), [journal §162](docs/design/journal/162-premiere-boucle-reelle-clsx.md)), using host API-key auth and a Spec bundle pinned from Spec's `main` (`013204a3`). Still open: pinning a published Spec release, a live end-to-end delivery on `architect-os` itself with host gate and hosted CI (the demo target declared `gate: "none"` and `ci: "none"`), live `fresh inputs`, a Codex SBX production Step on the subscription, and the CI review run from `main` with no stored credential: the identities and tokens of the CI are inventoried and that move decided in [journal §185](docs/design/journal/185.md), where its federation rule is recorded as created on 8 December 2026 as reported by the owner, its text not yet read from the console (NP-19), and its first run has not happened.
- [Operating and delivery](docs/technical-reference.md#operating-and-delivery-reference) and [CI setup](docs/infrastructure.md), including prerequisites and repository commands.
- The cost of an accepted Step, every pass of its series included, and the share of each prompt read from the cache: `./aos -- npm run step:cost` computes them from the records the commit at HEAD holds in `steps/`, never the working directory (journal §148).
- [Experiment journal](docs/design/journal.md), closed at its section 143, then [one file per section](docs/design/journal/), and [cost baseline](docs/technical-reference.md#cost-baseline-the-fixed-cost-of-a-sessions-context-on-short-fix-tasks).

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
