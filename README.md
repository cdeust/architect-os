# Architect OS

**From an approved requirement to a pull request you can audit.** Architect OS runs engineering agents in isolated sessions. You approve the work up front; the host keeps the patch, test results and review decisions, and stops the change if a required check fails.

[Quick start](#quick-start) · [Configure your workflow](#configure-your-workflow) · [How it works](#how-it-works) · [Full architecture](#full-architecture) · [Evidence and limits](#evidence-and-limits)

## Quick start

**Start with a local check.** You don't need a model account, API key, database or Docker to install Architect OS and verify that it compiles.

![Three setup stages: install the pinned Node, configure a private runtime root, then install dependencies and type-check through aos.](docs/diagrams/setup-overview.svg)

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

### 3. Keep the runtime setting

Before running host commands or starting Claude Code, set the path printed by the installer. For the default setup:

```sh
export ARCHITECT_OS_RUNTIME_ROOT="$(cd "$HOME/.architect-os-runtime" && pwd -P)"
```

Repeat this in a new shell, or put it in your shell profile if you use this installation regularly. The runtime keeps private receipts, logs and temporary files outside the checkout.

## Configure your workflow

You only need the setup for the path you choose:

- **Use the Claude Code plugin.** Run `/plugin install architect-os --marketplace cdeust/architect-os` inside Claude Code. Then run `/architect-os:verify /absolute/path/to/architect-os` to check your host. `/architect-os:plan-preview` stops before approval, without starting a Step. See the [plugin guide](docs/install-claude-code.md) for compatibility and the two-command install.
- **Run a supervised Step.** Install and sign in to Claude Code for Claude sessions and reviews. Start with [Define](docs/define.md), then [prepare and approve a Plan](docs/plan.md). For a Codex Astra or Sol builder, use the [SBX setup](packages/sandbox/README.md#codex-in-docker-sbx) to provision the pinned tools, archive and request limits. Claude reviews still use SRT.
- **Connect another MCP client.** Follow the [local gateway guide](docs/operating.md#run-a-local-mcp-gateway) for a private broker key, a separate client token and an in-memory first run. The gateway and the Step loop are separate. You don't need the gateway to verify the host or use the plugin.

Running the repository's sandbox tests? See [Testing](docs/testing.md) for prerequisites, including `bubblewrap`, `socat` and `ripgrep` on Linux/WSL2.

## How it works

![The host turns approved requirements into an admitted Step, isolates the builder and reviewers, checks the result, and delivers a pull request or records a refusal.](docs/diagrams/workflow-overview.svg)

The gateway and the Step loop are separate paths. The gateway authenticates MCP calls and routes them to modules or task workers; only the data process holds the database URL and only the broker holds its provider key. The Step host checks admission, starts isolated sessions, and retains the patch and verdicts. The builder can write the worktree, not Git metadata; reviewers cannot write the worktree. Delivery opens a pull request, not a direct push to `main`.

## Full architecture

[![Full Architect OS architecture: Define, Plan, Step, Gate and Delivery, runtime isolation, the native gateway, the evidence desk, and Anthropic Watch.](docs/diagrams/architecture.svg)](docs/diagrams/architecture.svg)

[Open the full-size diagram](docs/diagrams/architecture.svg) · [Sandbox profiles](docs/diagrams/isolation-profiles.svg) · [Spec integration](docs/technical-reference.md#orchestration-with-spec) · [Repository layout](docs/technical-reference.md#layout)

## Evidence and limits

- [What is proven and how to replay it](docs/technical-reference.md#what-is-proven-and-how-to-replay-it), with links to the tests for the gate, sandbox and native builders.
- [What comes next](docs/technical-reference.md#what-comes-next) and [what is not proven](docs/technical-reference.md#what-is-not-proven). In particular, a production Step with a patch chosen by the subscription model and the first live prompt-specimen replays remain to be run.
- [Operating and delivery](docs/technical-reference.md#operating-and-delivery-reference) and [CI setup](docs/infrastructure.md), including prerequisites and repository commands.
- [Experiment journal](docs/design/journal.md) and [cost baseline](docs/technical-reference.md#cost-baseline-the-fixed-cost-of-a-sessions-context-on-short-fix-tasks).

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
