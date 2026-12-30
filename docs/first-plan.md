# Install Architect OS and see your first Plan

You don't need a model account, an API key, a database or Docker for this path. It previews a real Plan from sample inputs before you connect a model or your project.

## What do you need to see a first Plan on your machine?

![E5: four cards. You take a trusted copy and the exact Node it names; one command makes a private folder and builds it, when the disks have the free space it says; the host checks sample files and shows you a Plan, without calling a model; then nothing has started, and you choose GitHub or Claude Code. The first three cards say what stops them.](diagrams/explain/first-plan.svg)

## 1. Get a trusted copy

To develop, or to run Gate or Deliver, use a Git checkout:

```sh
git clone https://github.com/cdeust/architect-os.git
cd architect-os
cat .nvmrc
```

Just trying it? A [versioned source archive](install-artifact.md) works too. On **macOS or Linux** (**WSL2** on Windows), install the exact Node version printed by `.nvmrc`, with npm. See [where to install Node](workstation.md); `nvm use` alone doesn't satisfy the host check. Allow more than **32 GiB free** on the runtime volume and **2 GiB free** on your home volume.

## 2. Install and verify

For a new default setup, with no custom runtime configured:

```sh
sh scripts/install-workstation
```

Look for **`Architect OS is installed and type-checked.`** The installer creates a private runtime under `$HOME/.architect-os-runtime` if it doesn't exist, installs locked dependencies and compiles the project. It won't add a marker to an existing folder. Use your own account, not the superuser's: file modes must bind every command.

If you need another disk, already have a runtime, or get a refusal, see the [workstation guide](workstation.md#use-a-different-disk-or-an-existing-runtime).

## 3. Preview the Plan

Before running host commands or starting Claude Code, set the path printed by the installer, in this shell and in each new one. For the default setup:

```sh
export ARCHITECT_OS_RUNTIME_ROOT="$(cd "$HOME/.architect-os-runtime" && pwd -P)"
```

Then run the included example from the installation directory:

```sh
./aos -- npm run --silent plan -- summary \
  docs/examples/first-plan/define.json docs/examples/first-plan/proposal.json docs/examples/first-plan/policy.json
```

This is a local example, not a live Step. It uses the production Plan command with sample inputs: an approved requirement, a proposal that covers it, and a sample host policy.

Look for `Plan: update-docs`, followed by its objective, verification, requirements, acceptance criteria and execution policy. The fingerprint binds the specific inputs and proposed files; it is not an approval. Tools that need a JSON preview can run the same example with `plan prepare` instead. The example doesn't write a Step folder, call an agent, modify a target project or open a pull request. Its builder name is deliberately a placeholder.

To see a refusal, copy the proposal and change its acceptance ID to `AC-099`. Pass your copy instead of the bundled proposal. The command returns `PLAN_INPUT_INVALID` and exits with status 2, without printing a preview.

The runtime keeps private receipts, logs and temporary files outside the checkout.

## Next

When ready to use actual project inputs, follow [Define](define.md) and [Plan and Step admission](plan.md), or [choose your path](loop-in-detail.md#choose-your-path). Those paths have separate prerequisites, trusted inputs and explicit approval.
