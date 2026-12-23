# Preview bundle: macOS arm64 and Linux x86-64

The [latest release](https://github.com/cdeust/architect-os/releases/latest) is the version users are sent to; until the owner authorises one, that page lists the candidates. `release.yml` publishes them ([journal 422](design/journal/422.md)). The bundle packages the exact Node and npm already pinned by Architect OS. Install locked dependencies over HTTPS, then prepare the bundled example with the regular admitted Plan command. The bundle does not sign in, start a model or connect a target project. It is not a distribution for Git-based Gate, Step or Deliver.

## Build a candidate

From a trusted, committed source checkout with Git, curl, tar and system SHA-256 tools:

```sh
mkdir -p /absolute/output
sh scripts/build-preview-bundle darwin-arm64 /absolute/output
```

Use `linux-x64` for Ubuntu x86-64. The builder copies only committed source, checks the official Node archive against a pinned SHA-256 before extraction, checks the extracted binary again, and includes the upstream Node license. The pin file records the official release key and public-key revision used to authenticate Node's signed checksum list. The bundle name and `BUNDLE-INFO` bind the source revision, target and Node version. No publisher credential is used.

## Verify and try

GitHub shows the SHA-256 digest it computed beside each file of a release: compare it with the archive before extraction. `sh scripts/fetch-preview-version <tag> linux-x64 /absolute/directory` does both. The generated `.sha256` sidecar is for local testing; an untrusted archive and an untrusted checksum file do not authenticate one another. Compare the checksum, extract into a fresh directory, and from the extracted directory run:

```sh
sh scripts/install-workstation
export ARCHITECT_OS_RUNTIME_ROOT="$(cd "$HOME/.architect-os-runtime" && pwd -P)"
./aos -- npm run --silent plan -- prepare \
  docs/examples/first-plan/define.json docs/examples/first-plan/proposal.json \
  docs/examples/first-plan/policy.json
```

If you configured a nondefault runtime, export the path printed by the installer. The standard disk-space floors and admission checks remain in effect. Only a verified Node binary at the fixed path inside the trusted release is used. A missing, modified, linked or wrong-platform bundled Node is refused rather than silently falling back. The original system Node path for a source checkout is unchanged.

To remove this candidate, delete the extracted program directory. The private runtime is separate; keep it if you want to preserve receipts and caches or reuse it with a later version. Update by verifying and extracting into a new directory rather than replacing installed files in place.

A release is immutable: its tag and its files cannot change after it is published. `release-try.yml` installs each version on a clean machine of both systems before users are sent to it. This builder makes no official marketplace submission.
