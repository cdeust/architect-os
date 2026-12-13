# Install the Architect OS plugin in Claude Code

This is a repository-hosted marketplace. It is not the Anthropic directory and it does not install the engine, change permissions, or register a gateway. It ships four skills that require an explicit user invocation (`verify`, `capture-intent`, `plan-preview`, `deliver-feature`), one template (`templates/intent.md`) and two host entry executables under the plugin’s `cli/` directory (`architect-os-check`, `architect-os-deliver`). Skills use their packaged paths rather than adding them to PATH.

## Install and verify

1. Install the [Architect OS host](../README.md#quick-start) from a trusted revision. Keep the launcher outside any target worktree and export its admitted `ARCHITECT_OS_RUNTIME_ROOT` in the shell from which you start Claude Code.
2. In a Claude Code session (2.1.275 or later; tested on 2.1.332), run:

   ```text
   /plugin install architect-os --marketplace cdeust/architect-os
   ```

   To register and install separately from a terminal:

   ```sh
   claude plugin marketplace add cdeust/architect-os
   claude plugin install architect-os@architect-os
   ```

   For a checked-out revision, use `claude plugin marketplace add /absolute/path/to/checkout`, then `claude plugin install architect-os@architect-os`. To test a review revision without cloning the marketplace, add it with `claude plugin marketplace add 'cdeust/architect-os#<reviewed-commit-sha>'`, then use the same install command. Use a separate Claude profile for this test. See the [Claude Code marketplace documentation](https://code.claude.com/docs/en/plugins/create-marketplace).

3. Start a new Claude Code session if prompted, then run `/architect-os:verify` with the absolute path to the trusted launcher directory. You can approve the requested shell action using Claude Code's usual permission prompt. The command runs compilation and the dependency-architecture check through the actual host launcher. It is not the full delivery gate and it does not need a provider key.

Use `/architect-os:plan-preview` after [Define](define.md) to prepare a local [Plan preview](plan.md#prepare-and-approve-one-step-input-bundle) with your chosen inputs and policy. The plugin has no Plan template: the host renders the Plan in the parts and order of `tools/plan/plan-form.json`. It stops before approval. The operator still reviews the exact preview, supplies the decision and uses the existing admission and Step process.

## Capture an intent

Run `/architect-os:capture-intent` and describe the problem in your own words. The skill asks the questions an analyst would ask and fills the template `templates/intent.md` with your answers. The parts, their order, which are required and the field of Spec's feature form each one answers are those of the host's intent form, `tools/plan/intent-form.json`, its one source: the template is written whole from it by `./aos -- npm run intent:template`. The skill writes the draft as a new file in your existing private directory (mode `0700`), outside every checkout, and never commits it. The skill only helps: the host reads the file and decides, and what it refuses is written once, in `docs/design/journal/191.md`.

## Deliver a feature

Run `/architect-os:deliver-feature` in Claude Code and describe the change, or give it the intent file: it passes the file with `architect-os-deliver request --intent <file>` instead of `--feature`, never both. Install the launcher separately and [pin the compatible Spec producer](define.md#pin-the-spec-producer) before planning. The plugin resolves an explicitly selected `--spec-revision` to the reviewed digest at request time, or accepts the operator’s existing digest. It does not install Spec, choose a default pin or infer `--spec-root`. The skill uses structured choices through `AskUserQuestion` when available; the host still verifies the answer against the pending question. A clarification is not an approval.

The request and policy go in two new files in the same existing private host directory (mode `0700`), outside the target checkout. Before publishing either file, the host validates the preset and checks that the selected Step routes have committed prompt evidence. The normal preset selects Sonnet 5.5 and an independent Opus 5.5 review of the acceptance criteria, without a dimension-specific rubric. Fast requests currently stop with `ADMIT_SPECIMENS_NOT_HELD`: the default Haiku 5.5 build route has no committed build specimen. The host does not silently choose another route. This early check does not issue an admission receipt.

Read the Markdown Plan. Approve only the exact displayed Plan in your own terminal and type `approve` followed by Enter. A chat answer or piped input does not approve it. The host binds the decision to the displayed document and its execution manifest and records it in its own authority directory, which the sessions cannot write; admission before Step reads it there, never from a file you pass. By default `admit` transfers the specimen proof in memory, not through an intermediate file. Use the plugin and launcher from the same revision. If requested, [keep the proof separately](plan.md#issue-the-step-admission-receipt) with `--specimens-out`.

A refused Step can resume only through the host's admission process, up to its pass limit. Review the audited pull request when one is delivered. The Step summary reports elapsed time for the passes and leaves total Step cost unknown if any pass lacks a cost; it does not report a cost or duration for the whole workflow. The plugin does not contain or request a broker key or gateway token.

## Maintainer smoke test

With the host installed and an admitted runtime already configured, run the smoke test from the marketplace checkout. It uses a fresh Claude Code profile, installs the real marketplace package, checks that all four skills are discoverable and runs the packaged executables against the selected host from an unrelated directory.

```sh
sh scripts/test-claude-marketplace /absolute/path/to/trusted/architect-os
```

This verifies installation and the deterministic host entry point without using model quota. It does not exercise a prompt in a signed-in Claude session. To test that interaction separately, invoke the relevant skill using your own Claude subscription and check the host's actual output. To remove the package, run `claude plugin uninstall architect-os@architect-os`.
