# Architect OS

Turn an approved software requirement into a pull request with a traceable record of what was built, reviewed and tested. Architect OS runs agents in isolated sessions. The host controls what they can access, keeps the evidence and decides whether a change can proceed.

[Quick start](#quick-start) · [How it works](#how-it-works) · [Full architecture](#full-architecture) · [Evidence and limits](#evidence-and-limits)

## Quick start

**Use the Claude Code plugin:** after installing the host below, run `/plugin install architect-os --marketplace cdeust/architect-os`. The [plugin guide](docs/install-claude-code.md) shows how to verify the host and prepare a Plan preview without starting a Step.

**To use Architect OS without cloning:** extract a [versioned source archive](docs/install-artifact.md) and run `sh scripts/install-workstation`. Use the clone instructions below if you intend to contribute or run Git-based repository checks. Neither installation check requires a model account, API key, database or Docker.

![Three setup stages: install the pinned Node, configure a private runtime root, then install dependencies and type-check through aos.](docs/diagrams/setup-overview.svg)

### 1. Get the source and the pinned Node

```sh
git clone https://github.com/cdeust/architect-os.git
cd architect-os
cat .nvmrc
```

Install the exact version printed by `.nvmrc`, with npm. Use the [official Node.js downloads](https://nodejs.org/en/download) and select the version, OS and architecture that match. On macOS, the Node installer places it in `/usr/local/bin`; a matching Homebrew installation also works. On Linux or Windows, do this in the Linux environment (WSL2 on Windows) and use a host location such as `/usr/local/bin`.

`aos` checks the **first** installed Node in [its trusted location list](tools/runtime/node-locations), in order. `nvm use` alone only changes your shell's `PATH` and does not satisfy that check. Your shell's `node --version` should use the same pinned version for npm scripts.

### 2. Configure the workstation runtime once

The runtime stores private logs, receipts and temporary files outside the checkout. Choose a local volume with **more than 32 GiB free** for the workstation runtime and **more than 2 GiB free** on your home volume. The current thresholds are in [the admission policy](tools/runtime/admission.json).

```sh
(umask 077; mkdir -p "$HOME/.local/state/architect-os-runtime")
export ARCHITECT_OS_RUNTIME_ROOT="$(cd "$HOME/.local/state/architect-os-runtime" && pwd -P)"
(umask 077; set -C; printf 'architect-os-runtime-root/v2\nenvironment=workstation\n' > "$ARCHITECT_OS_RUNTIME_ROOT/.architect-os-runtime-root")
```

For later shells, repeat only the `export` or add it to your shell profile. Do not overwrite a marker. For a different volume, change the directory in both commands.

### 3. Install and verify

```sh
./aos -- npm ci --ignore-scripts
./aos -- npm run typecheck
```

A zero exit status from both commands confirms dependency installation and compilation. On Linux/WSL2, install `bubblewrap`, `socat` and `ripgrep` before running sandbox tests. For the full test suite and its host dependencies, see [Testing](docs/testing.md). If you see `RUNTIME_NODE_MISSING` or `RUNTIME_NODE_UNSUPPORTED`, check the trusted location list before changing your shell's Node version.

### Choose what to configure next

| I want to…                                  | Setup                                                                                                                                                                                           |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Take an approved requirement through a Step | Install and sign in to Claude Code on the host for Claude sessions, including reviews. Follow [Define](docs/define.md) then [Plan and Step admission](docs/plan.md).                            |
| Build with Codex Astra or Sol               | Provision the pinned Docker SBX tools, archive and request limits, then sign in using the [SBX setup](packages/sandbox/README.md#codex-in-docker-sbx). Step reviews still use Claude under SRT. |
| Run the native MCP gateway                  | Follow [Run a local MCP gateway](docs/operating.md#run-a-local-mcp-gateway) to configure the broker key and start with an in-memory database.                                                   |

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
