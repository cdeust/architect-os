# Architect OS

**From an approved requirement to a pull request you can audit.** Architect OS runs engineering agents in isolated sessions. You approve the work up front; the host keeps the patch, test results and review decisions, and stops the change if a required check fails.

**Who it is for.** A team that lets coding agents write changes and still has to answer for what reaches `main`.

**What you get.**

- A Plan in plain words, which you approve before the build starts.
- A change built, tested and reviewed in isolated sessions. The model credential stays with the host.
- A pull request, never a direct push, that opens with the host's report: what was built, the proof for each acceptance criterion, the checks, who reviewed it, and what is not proved.

**Where it stands (30 December 2026).** No hosted run has yet opened its final pull request, let alone merged one. On GitHub, [Intent 434](https://github.com/cdeust/architect-os/pull/434) has a merged Spec, a merged Plan and a Build accepted on 28 December 2026, but its delivery stopped before it opened a pull request. [How far real runs have gone](docs/loop-in-detail.md#how-far-real-runs-have-gone) · [What is not proven](docs/technical-reference.md#what-is-not-proven)

[Quick start](#quick-start) · [How it works](#how-it-works) · [Configure your workflow](#configure-your-workflow) · [More questions](#more-questions-one-picture-each) · [Full architecture](#full-architecture) · [Evidence and limits](#evidence-and-limits)

![In one screen: a sentence in, a pull request out. You write an intent. You approve three merges, one after the other: Intent, Spec, Plan. Isolated sessions build, test and review, and the credential stays with the host. GitHub proves it again, a person approves, then it is merged. Last, how far the example went.](docs/diagrams/hero.svg)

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

## How it works

**One request, three repositories.** Architect OS runs [Codebase](https://github.com/cdeust/ai-architect-mcp-codebase) and [Spec](https://github.com/cdeust/ai-architect-mcp-spec) one after the other; they never call each other. The names in the picture come from Intent 412, and each station says what stops it. Its Spec and its Plan were merged; its first build was refused, so nothing of it is on `main`. It shows how the loop works; [the catalogue](docs/catalogue.md) says how far each brick is built.

![One request, from a sentence to main, in six stations. You write an intent and approve it on GitHub. Codebase, without network, finds the files and declarations it names, and the host seals the answer. Spec asks, holding no credential, and the host calls the models; on GitHub, a refused Spec is repaired within a fixed bound. You approve each merge, and each merge opens the next stage. Isolated sessions build, test and review; the credential stays with the host, and a refused build goes back to its builder, within a fixed bound. GitHub proves it again, a person approves, then it is merged. Each station says what stops it, and a green seal marks where the host checks Codebase's digest again.](docs/diagrams/three-repositories.svg)

What the host checks and keeps at each station is in [the loop in detail](docs/loop-in-detail.md#what-the-host-holds-at-each-station). Where each station stands is in [the pictures](docs/pictures.md#where-does-each-station-of-the-loop-stand).

## Configure your workflow

You only need the setup for the path you choose. [Each path in full](docs/loop-in-detail.md#choose-your-path).

- **Review a feature on GitHub.** [Submit an intent for review](docs/loop-in-detail.md#from-an-intent-to-a-spec-pull-request-on-github). Merging an approved intent starts Spec generation and can incur model charges.
- **Use the Claude Code plugin.** Run `/plugin install architect-os --marketplace cdeust/architect-os` inside Claude Code, then `/architect-os:verify /absolute/path/to/architect-os` to check your host. See the [plugin guide](docs/install-claude-code.md).
- **Use Codex.** Install the [Codex companion](docs/install-codex.md).
- **Run a supervised Step.** [Pin the Spec producer](docs/define.md#pin-the-spec-producer) for [Define](docs/define.md), then [prepare and approve a Plan](docs/plan.md).
- **Connect another MCP client.** Follow the [local gateway guide](docs/operating.md#run-a-local-mcp-gateway). The gateway and the Step loop are separate.

Running the repository's sandbox tests? See [Testing](docs/testing.md) for prerequisites, including `bubblewrap`, `socat` and `ripgrep` on Linux/WSL2.

## More questions, one picture each

Each picture is a few cards read from top to bottom, drawn for a phone.

- [Where does each station of the loop stand?](docs/pictures.md#where-does-each-station-of-the-loop-stand)
- [How does a feature reach GitHub?](docs/pictures.md#how-does-a-feature-reach-github)
- [Which process holds which credential, what crosses each boundary instead, and what can a session never see?](docs/pictures.md#which-process-holds-which-credential-what-crosses-each-boundary-instead-and-what-can-a-session-never-see)
- [Once deliver opens a pull request, what runs on GitHub, from whose files, and what merges it?](docs/pictures.md#once-deliver-opens-a-pull-request-what-runs-on-github-from-whose-files-and-what-merges-it)
- [Which decisions of architect-os are proved rather than tested, who checks the proof, and what happens without it?](docs/pictures.md#which-decisions-of-architect-os-are-proved-rather-than-tested-who-checks-the-proof-and-what-happens-without-it)
- [When a check fails or a review blocks, what does the host keep, how does the next pass start, and how does a lesson reach the passes after it?](docs/pictures.md#when-a-check-fails-or-a-review-blocks-what-does-the-host-keep-how-does-the-next-pass-start-and-how-does-a-lesson-reach-the-passes-after-it)
- [Which jobs does GitHub start by itself, what may each one do, and what waits for the owner?](docs/pictures.md#which-jobs-does-github-start-by-itself-what-may-each-one-do-and-what-waits-for-the-owner)
- [What happens when a client calls a tool?](docs/pictures.md#what-happens-when-a-client-calls-a-tool)
- [Which of the playbook's practices does architect-os cover, and where are its gaps?](docs/pictures.md#which-of-the-playbooks-practices-does-architect-os-cover-and-where-are-its-gaps)

## Full architecture

Every brick of architect-os is in [the catalogue](docs/catalogue.md), one picture per part: each station of the loop, then what the host and its sessions run inside, the MCP platform, and where architect-os holds more than the playbook. Each brick says what is on `main` (`ready`, with its scenarios), decided (`next`), not shown to work yet (`gap`, a practice of the playbook, with the correction that closes it) or not applicable, and the practice of the playbook it realises. The catalogue is generated from one file per brick, so a pull request changes its own brick and never another's.

[Open the catalogue](docs/catalogue.md) · [What each part runs and who holds it](docs/diagrams/architecture.svg?raw=true) · [Sandbox profiles](docs/diagrams/isolation-profiles.svg?raw=true) · [Spec integration](docs/technical-reference.md#orchestration-with-spec) · [Repository layout](docs/technical-reference.md#layout)

## Evidence and limits

- [What is proven and how to replay it](docs/technical-reference.md#what-is-proven-and-how-to-replay-it), with links to the tests for the gate, sandbox and native builders.
- [What comes next](docs/technical-reference.md#what-comes-next) and [what remains unproven](docs/technical-reference.md#what-is-not-proven).
- [Operating and delivery](docs/technical-reference.md#operating-and-delivery-reference) and [CI setup](docs/infrastructure.md), including prerequisites and repository commands.
- The cost of an accepted Step, every pass of its series included, and the share of each prompt read from the cache: `./aos -- npm run step:cost` computes them from the records the commit at HEAD holds in `steps/`, never the working directory (journal §148).
- [Experiment journal](docs/design/journal.md), closed at its section 143, then [one file per section](docs/design/journal/), and [cost baseline](docs/technical-reference.md#cost-baseline-the-fixed-cost-of-a-sessions-context-on-short-fix-tasks).

For contributors: [the one-page project instructions](CLAUDE.md) keep the build, test and review rules in view. Look up individual commands and boundary details in the [engineering reference](docs/engineering.md).

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
