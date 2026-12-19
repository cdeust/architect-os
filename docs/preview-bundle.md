# Preview bundle: macOS arm64 and Linux x86-64

[Release `v0.1.0-alpha.1`](https://github.com/cdeust/architect-os/releases/tag/v0.1.0-alpha.1) publishes two preview bundles: `darwin-arm64` for Apple Silicon macOS and `linux-x64` for Linux x86-64. Each archive has a `.sha256` file. The bundles include the Node and npm versions pinned at that release. Install locked dependencies over HTTPS, then prepare the bundled example with the regular admitted Plan command. The bundle does not sign in, start a model or connect a target project. It is not a distribution for Git-based Gate, Step or Deliver.

## Download and verify the published preview

Use the release page above or download with GitHub CLI as shown below. The CLI verification requires a signed-in `gh` session. Start in a new, empty directory and choose exactly one target. Use [GitHub CLI's `gh release verify-asset`](https://cli.github.com/manual/gh_release_verify-asset) to verify each local file against the attestation for this repository and tag, not merely against a checksum you downloaded alongside it. If verification fails, stop before extraction.

```sh
set -e
tag=v0.1.0-alpha.1
target=darwin-arm64 # use linux-x64 for Linux x86-64
archive="architect-os-preview-a6a8e61d05477d4960ae51632a41ec2190442dc8-${target}.tar.gz"
gh release download "$tag" --repo cdeust/architect-os --pattern "$archive" --pattern "$archive.sha256"
gh release verify-asset "$tag" "./$archive" --repo cdeust/architect-os
gh release verify-asset "$tag" "./$archive.sha256" --repo cdeust/architect-os
case "$target" in
  darwin-arm64) shasum -a 256 -c "$archive.sha256" ;;
  linux-x64) sha256sum -c "$archive.sha256" ;;
esac
```

A successful verification identifies the release asset; it does not test the bundle on the target system.

## Build a candidate

From a trusted, committed source checkout with Git, curl, tar and system SHA-256 tools:

```sh
mkdir -p /absolute/output
sh scripts/build-preview-bundle darwin-arm64 /absolute/output
```

Use `linux-x64` for Ubuntu x86-64. The builder copies only committed source, checks the official Node archive against a pinned SHA-256 before extraction, checks the extracted binary again, and includes the upstream Node license. The pin file records the official release key and public-key revision used to authenticate Node's signed checksum list. The bundle name and `BUNDLE-INFO` bind the source revision, target and Node version. No publisher credential is used.

## Try the verified bundle

For the published preview, complete the verification above. For a locally built candidate, the generated `.sha256` file can check your copy but is not publisher authentication. Do not treat someone else’s candidate as a verified release. Extract the verified archive into a fresh directory, and from the extracted directory run:

```sh
sh scripts/install-workstation
export ARCHITECT_OS_RUNTIME_ROOT="$(cd "$HOME/.architect-os-runtime" && pwd -P)"
./aos -- npm run --silent plan -- prepare \
  docs/examples/first-plan/define.json docs/examples/first-plan/proposal.json \
  docs/examples/first-plan/policy.json
```

If you configured a nondefault runtime, export the path printed by the installer. The standard disk-space floors and admission checks remain in effect. Only a verified Node binary at the fixed path inside the trusted release is used. A missing, modified, linked or wrong-platform bundled Node is refused rather than silently falling back. The original system Node path for a source checkout is unchanged.

To remove the extracted bundle, delete the extracted program directory. The private runtime is separate; keep it if you want to preserve receipts and caches or reuse it with a later version. Update by verifying and extracting into a new directory rather than replacing installed files in place.

Before publishing a new candidate: verify both hosted smoke jobs and a comparable clean-workstation run for each supported target, publish an authenticated digest or signed provenance from a protected release workflow, and document the measured first-use path. No immutable release or official marketplace submission is made by this builder.
