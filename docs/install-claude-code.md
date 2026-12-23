# Install the Architect OS plugin in Claude Code

One installation from this repository's marketplace gives Claude Code the whole of Architect OS: four skills, one intent template and an MCP server whose `setup` tool installs the engine, the pinned Spec server and the pinned Codebase binary ([journal §428](design/journal/428.md)). It is not in the Anthropic directory. It changes no permission and starts no model when it is installed.

## Install

You need Claude Code 2.1.275 or later signed in to your Claude account, Node 22 or later on the `PATH` Claude Code sees, Git 2.40 or later, and macOS on Apple silicon or Linux on x86-64. Allow **32 GiB free** on the disk of your home for the private runtime ([other disks](workstation.md#use-a-different-disk-or-an-existing-runtime)).

1. In Claude Code, run:

   ```text
   /plugin install architect-os --marketplace cdeust/architect-os
   ```

   Or from a terminal:

   ```sh
   claude plugin marketplace add cdeust/architect-os
   claude plugin install architect-os@architect-os
   ```

2. Start a new session and run `/architect-os:verify`. It says what is missing, calls `setup`, then compiles the engine and checks its architecture rules. The first setup downloads about 1 GB and takes a few minutes. After an interruption, the next call goes on from there.

No other version has to be chosen. The engine is the commit of the installed plugin, and that commit names the exact Node, Spec server and Codebase binary by their SHA-256.

## What setup installs, and where

| Part            | From                                         | Checked against                                                |
| --------------- | -------------------------------------------- | -------------------------------------------------------------- |
| The engine      | This repository, at the commit of the plugin | The history of `main`, then every file of the installed plugin |
| Node and npm    | nodejs.org                                   | `tools/runtime/node-bundle-pins`                               |
| Dependencies    | The npm registry                             | `package-lock.json`                                            |
| Spec server     | The Spec repository                          | `tools/define/producer.json`                                   |
| Codebase binary | The Codebase releases                        | `tools/runtime/codebase-pins`                                  |

Everything goes in the private data directory Claude Code gives the plugin, `~/.claude/plugins/data/`, except the runtime root: `~/.architect-os-runtime`, or the directory `ARCHITECT_OS_RUNTIME_ROOT` names before Claude Code starts. The engine of a version that nobody used for fourteen days is removed.

To drive an engine you installed yourself, set `ARCHITECT_OS_LAUNCHER` to its absolute path before you start Claude Code. A plugin added from a checkout (`claude plugin marketplace add /absolute/path/to/checkout`) drives that checkout. The project you work on never chooses the engine.

## Deliver a feature

Run `/architect-os:deliver-feature` and describe the change, or first write an intent with `/architect-os:capture-intent`. Claude uses these tools, in this order:

| Tool                                    | What it does                                                                 |
| --------------------------------------- | ---------------------------------------------------------------------------- |
| `status`, `setup`, `verify`             | Say what is installed, install what is missing, check the engine             |
| `prepare_project`                       | Make the Step worktree of your project on a new branch                       |
| `request`                               | Prepare the planning from your description or your intent                    |
| `plan_start`, `plan_resume`             | Plan with Spec, ask you its questions, go on after an interruption           |
| `plan_summary`                          | Show the reviewed Plan                                                       |
| `plan_materialize`, `admit`, `run_step` | Write the inputs of the Step, admit it, build and review it in its sandboxes |
| `deliver`                               | Push the work branch and open the pull request. It never merges              |

**You approve in your own terminal.** No tool approves a Plan. `plan_summary` gives a command: run it, read the Plan it prints, type `approve` and press Enter. An intent is confirmed the same way before the planning starts. A chat answer or piped input approves nothing.

**Who pays.** The model sessions use the Claude login of your account: the macOS keychain, or `~/.claude/.credentials.json` ([details](workstation.md#sign-in-to-claude)). After each planning call the engine gives an estimate of its cost at the public API price. It is not an invoice.

**When something stops.** Each refusal has a code. When your account or the machine stops a planning (`SPEC_ACCOUNT_REFUSED`, `SPEC_HOST_UNAVAILABLE`, `SPEC_MODEL_UNAVAILABLE`), the session is kept and `plan_resume` goes on without paying the finished turns again. A Step that no pass improves ends with its reason and comes back to you.

`/architect-os:plan-preview` shows the reviewed Plan of a Step again. The host renders it in the parts and order of `tools/plan/plan-form.json`: there is no template to fill.

## Capture an intent

Run `/architect-os:capture-intent` and describe the problem in your own words. The skill asks the questions an analyst would ask and fills the template `templates/intent.md` with your answers. The parts, their order, which are required and the field of Spec's feature form each one answers are those of the host's intent form, `tools/plan/intent-form.json`, its one source: the template is written whole from it by `./aos -- npm run intent:template`. The skill writes the draft as a new file in a private directory (mode `0700`) you name, outside every checkout, and never commits it. The skill only helps: the host reads the file and decides, and what it refuses is written once, in `docs/design/journal/191.md`.

## From a terminal

The tools run the two executables of the plugin's `cli/` directory, and so can you. `architect-os-deliver <subcommand> --launcher <engine>` takes every path as an option; `architect-os-check <engine>` compiles the engine and checks its architecture rules. `status` gives the path of the engine. The Spec server has no option: it is the one of the engine's pin (`SPEC_PIN_ARGUMENT_REFUSED`). By default `admit` transfers the specimen proof in memory; [keep it separately](plan.md#issue-the-step-admission-receipt) with `--specimens-out`.

## Maintainer smoke test

```sh
./aos -- npm run test:files -- features/repository/marketplace.feature
```

The gate plays it on each pull request, with the Claude Code the lockfile pins. It uses a fresh Claude Code profile, installs the real marketplace package, checks that the skills and the MCP server are found, reads the tools through the server, and runs the packaged executables against the selected engine. It starts no model. To remove the plugin, run `claude plugin uninstall architect-os@architect-os`.
