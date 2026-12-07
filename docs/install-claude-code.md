# Install the Architect OS plugin in Claude Code

This is a repository-hosted marketplace. It is not the Anthropic directory and it does not install the engine, change permissions, or register a gateway. It ships three skills that require an explicit user invocation (`verify`, `plan-preview`, `deliver-feature`) and two host entry executables (`architect-os-check`, `architect-os-deliver`).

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

Use `/architect-os:plan-preview` after [Define](define.md) to prepare a local [Plan preview](plan.md#prepare-and-approve-one-step-input-bundle) with your chosen inputs and policy. It stops before approval. The operator still reviews the exact preview, supplies the decision and uses the existing admission and Step process.

Use `/architect-os:deliver-feature` to drive the end-to-end feature delivery workflow through `architect-os-deliver` while hiding internal host plumbing (`plan:spec`, `plan prepare`/`materialize`, `admit proof`, `admit`, `admit next`, `step`, `step:next`, `deliver`, `specimens.json`, `decision.json`, `ARCHITECT_OS_STEP_EVIDENCE`). The operator only answers plain-language clarifying questions, approves or rejects the human-readable Markdown Plan summary, and reviews the final audited pull request; review refusals are automatically retried behind the scenes within the host pass limit. The plugin does not contain or request a broker key or gateway token.

## Maintainer smoke test

With the host installed and an admitted runtime already configured, run the smoke test from the marketplace checkout. It uses a fresh Claude Code profile, installs the real marketplace package, checks that both skills are discoverable and runs the packaged executable against the selected host from an unrelated directory.

```sh
sh scripts/test-claude-marketplace /absolute/path/to/trusted/architect-os
```

This verifies installation and the deterministic host entry point without using model quota. It does not exercise a prompt in a signed-in Claude session. To test that interaction separately, invoke the two skills using your own Claude subscription and check the host's actual output. To remove the package, run `claude plugin uninstall architect-os@architect-os`.
