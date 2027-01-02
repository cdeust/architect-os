# Install the Architect OS companion in Codex

Use `$architect-os-start` for setup, a private Intent or a [supervised delivery](grounded-delivery.md).
Use `$review-sdlc-evidence` to inspect a Plan, checks and PR evidence without executing a Step.
Both require explicit invocation. A supervised delivery uses a separately installed trusted host.
On [macOS ARM64](../packages/sandbox/README.md#macos-arm64), the Mac controls a prebuilt Linux ARM64 Docker image without sharing host directories. An isolated Linux x64 workstation uses [rootless Docker](../packages/sandbox/README.md#rootless-docker). For OpenAI, run `./aos -- npm run --silent openai:check` before account setup. On a provisioned workstation, [four GitHub reviews](grounded-delivery.md#four-reviews-for-local-openai) cover the Intent, Spec, Plan and final pull request. The client handles all transitions with standard input closed. Claude keeps its existing SRT setup and approval flow.

## Install from a trusted repository ref

Use a reviewed tag or commit in place of `REVIEWED_REF`:

```sh
codex plugin marketplace add cdeust/architect-os --ref REVIEWED_REF
codex plugin list --marketplace architect-os --available --json
codex plugin add architect-os@architect-os
```

For a local checkout, pass its absolute path to `codex plugin marketplace add` instead. To discover the
skills in the desktop app, open the repository's marketplace in the Plugins Directory. Start a new session
after installation and invoke `$architect-os-start` or `$review-sdlc-evidence` explicitly. The plugin does not add project configuration or enable
itself for users. For a CLI-only installation smoke test with an isolated profile, run
`sh scripts/test-codex-marketplace` from the checkout. The smoke does not invoke a skill or a model.

The [Claude Code plugin](install-claude-code.md) keeps the existing workstation, intent, Plan, and delivery
entry points. Both interfaces can use the same delivery client in the trusted checkout. The OpenAI route
can run from Codex without installing Claude Code.

## Prepare release bundles

```sh
sh scripts/package-marketplace-plugins ./dist/plugin-bundles REVIEWED_REF
```

This produces separate ZIPs with their manifests at the archive root. The artifacts contain only tracked
files from the respective plugin directories at the selected commit, with archive timestamps pinned to that commit. Use a Git version that supports `git archive --mtime`. They do not contain a checkout, the
Architect OS runtime, credentials, or personal settings. The command does not upload anything.

- **Anthropic directory:** use the [Claude directory submission portal](https://claude.com/docs/plugins/submit)
  with the public repository, reviewed ref, and plugin folder `plugins/architect-os`. See the
  [pre-submission checklist](https://claude.com/docs/plugins/pre-submission-checklist). Validate the
  directory profile with Claude Code, then verify the cached Git install with the
  [existing marketplace smoke test](install-claude-code.md). Local validation is not directory approval.
- **OpenAI directory:** use the Codex ZIP and the [submission dashboard flow](https://developers.openai.com/plugins/deploy/submission).
  This is a skills-only package. Verify the publisher identity, listing information, and artwork before submitting.
  Do not publish this listing as a placeholder for a future MCP integration; the current directory flow
  does not support adding an MCP server to a published skills-only plugin.

The two repository marketplaces are installable independently of either official directory. No listing
or remote service is enabled by merging these manifests.
