# Work from a Claude Code cloud session

A [cloud session](https://code.claude.com/docs/en/claude-code-on-the-web) on claude.ai/code runs Claude Code in an Ubuntu 24.04 VM that Anthropic hosts, from a fresh clone of this repository. It complements the [workstation](workstation.md); it does not replace it. Its use counts against your plan's limits, with no separate VM charge. This page says what to configure once on claude.ai, and what runs there and what stays on the workstation or in CI. What it states about the VM was measured on DATE in a cloud session (journal, §160); what was not measured is said so.

## Configure the environment once

On claude.ai/code, open the environment settings (or create an environment for this repository) and set:

1. **GitHub.** Install the Claude GitHub App on `cdeust/architect-os`, so that a session can clone it and push its branches. The GitHub proxy of the VM refuses GraphQL: `gh pr` and `gh issue` fail there, `gh api` (REST) works.
2. **Network access.** NETWORK
3. **Environment variables.** None is required: the SessionStart hook sets `ARCHITECT_OS_RUNTIME_ROOT` and puts the pinned Node first on `PATH` for every command of the session. To let long commands run, you may set `BASH_DEFAULT_TIMEOUT_MS` and `BASH_MAX_TIMEOUT_MS` (by default a command stops after 2 minutes and may ask for 10). Anyone who uses the environment can read its variables: never put a secret there.
4. **Secrets.** None. The setup holds none, and nothing in this page needs one. Do not add an Anthropic API key or a GitHub token: the session already reaches the API and GitHub through Anthropic's proxies.
5. **Setup script.** Paste the whole text of [`scripts/cloud-setup.sh`](../scripts/cloud-setup.sh), as it is on `main`. It runs as root before the session and is cached for about seven days when it ends within about five minutes. It installs the Node of `.nvmrc` into `/usr/local` (the archive and the binary are checked against `tools/runtime/node-bundle-pins` before anything is extracted), `bubblewrap`, `socat` and `ripgrep` from the Ubuntu archive, and marks the runtime root `/var/lib/architect-os-runtime` with the environment `cloud` of the [admission policy](../tools/runtime/admission.json). When `.nvmrc` moves, paste the script again: until then each session says the setup is stale.

The [SessionStart hook](../.claude/settings.json) runs `scripts/cloud-setup.sh session-start` at the start of every session and does nothing outside the cloud (`$CLAUDE_CODE_REMOTE` is not `true`). In the cloud it points the commands of the session at the runtime root and the pinned Node, and installs the locked dependencies (`./aos -- npm ci --ignore-scripts`) when the clone lacks them.

## What runs in the cloud, and what does not

RUNS

## What was not measured

UNMEASURED
