# Configure a workstation

Use the [quick start](../README.md#quick-start) for a new installation on your home volume. Install the exact Node version in the repository's `.nvmrc` with npm from the [official downloads](https://nodejs.org/en/download). The launcher uses the first installed Node in its [trusted location list](../tools/runtime/node-locations). Node and npm on your shell's `PATH` must also match the pin. Git 2.40 or later is required: the host's closed git options pass `--attr-source` (2.40), and Step admission lists the committed specimens with `git ls-tree --format` (2.36); an older git refuses admission with `ADMIT_SPECIMENS_UNCOMMITTED`, because the first git call (the `git status` of `specimensCommitted`, under `--attr-source`) fails before the specimens are listed. On macOS, the official installer typically places Node in `/usr/local/bin`; a matching Homebrew installation works if it is first in the trusted list. On Linux/WSL2, use a trusted system location such as `/usr/local/bin`.

## Use a different disk or an existing runtime

The [admission policy](../tools/runtime/admission.json) gives the current thresholds. The runtime path must be physical, outside the checkout and on a volume with more than 32 GiB free. The home volume needs more than 2 GiB free.

**If you already have a workstation runtime**, export its physical path before running the installer and keep its existing marker. Don't create a new marker or use another tool's directory.

**For a new runtime on a different disk**, choose a new directory on a mounted local volume. Replace the example path and run this once from the trusted checkout or archive directory:

```sh
(
  set -eu
  umask 077
  runtime=/absolute/path/on/your/disk/architect-os-runtime
  mkdir "$runtime"
  ARCHITECT_OS_RUNTIME_ROOT="$(cd "$runtime" && pwd -P)"
  export ARCHITECT_OS_RUNTIME_ROOT
  (set -C; printf 'architect-os-runtime-root/v2\nenvironment=workstation\n' > "$ARCHITECT_OS_RUNTIME_ROOT/.architect-os-runtime-root")
  sh scripts/install-workstation
)
```

`mkdir` refuses an existing path; do not replace it with `mkdir -p`. The parent directory must already exist. After installation, export the path printed by the installer in the shell where you will use Architect OS. To verify again without reinstalling dependencies, run `./aos -- npm run typecheck` from the installation.

## If the check stops

- **`RUNTIME_NODE_MISSING` or `RUNTIME_NODE_UNSUPPORTED`:** check the first executable in the trusted location list and compare its version with `.nvmrc`. Changing only `PATH` does not fix the host check.
- **`RUNTIME_ROOT_REQUIRED`:** set `ARCHITECT_OS_RUNTIME_ROOT` in this shell, using the path from the successful installation.
- **Existing directory without a valid marker:** choose a different, new runtime directory. The installer will not adopt or overwrite a preexisting unmarked directory.
- **Not enough space:** move the runtime to a local volume with enough room and check free space in your home volume too.

For a managed Linux runner, use the [hosted setup](infrastructure.md) instead of creating a workstation marker. Use a Git checkout for [Gate and Deliver](technical-reference.md#operating-and-delivery-reference).
