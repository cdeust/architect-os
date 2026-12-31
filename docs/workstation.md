# Configure a workstation

Use the [quick start](first-plan.md) for a new installation on your home volume. Install the exact Node version in the repository's `.nvmrc` with npm from the [official downloads](https://nodejs.org/en/download). The launcher uses the first installed Node in its [trusted location list](../tools/runtime/node-locations). Node and npm on your shell's `PATH` must also match the pin. Git 2.40 or later is required: the host's closed git options pass `--attr-source` (2.40), and Step admission lists the committed specimens with `git ls-tree --format` (2.36); an older git refuses admission with `ADMIT_SPECIMENS_UNCOMMITTED`, because the first git call (the `git status` of `specimensCommitted`, under `--attr-source`) fails before the specimens are listed. On macOS, the official installer typically places Node in `/usr/local/bin`; a matching Homebrew installation works if it is first in the trusted list. On Linux/WSL2, use a trusted system location such as `/usr/local/bin`.

## Use a different disk or an existing runtime

The [admission policy](../tools/runtime/admission.json) gives the current thresholds. The runtime path must be physical, outside the checkout and on a volume with more than 32 GiB free. The filesystem holding the command's home needs more than 2 GiB free. Keep the runtime path at 43 bytes or fewer; a letter outside ASCII counts for its bytes. The sandbox puts a Unix socket below `run/<id>/tmp`, and macOS limits a socket path to 103 bytes. With a longer root, the scripts that start a sandbox (`check`, `pretest`, `test`, `gate`, `step`, `review`, `reflect`, `specimens` and `plan:spec`) and the platform entry `gateway/dist/src/serve.js` stop right after the admission with `aos: RUNTIME_ROOT_TOO_LONG` and exit 2. `test:files` and a bare `cucumber-js` are not checked: their sandbox and PostgreSQL scenarios fail ([journal §256](design/journal/256.md)).

**If you already have a workstation runtime**, export its physical path before running the installer and keep its existing marker. Don't create a new marker or use another tool's directory.

**For a new runtime on a different disk**, put the checkout and a new runtime directory on the mounted volume. Use the `volume-workstation` marker below. Admission checks that the account home and runtime are on different devices before cleaning released runs. Both workstation reserves apply to the runtime volume. A missing root or a failed home allocation stops the command.

Each command gets a fresh `HOME` at `run/<id>/home`. The next admission retires it after the owner has exited, and names on stderr anything it could not remove (`aos: RUNTIME_REMOVAL_FAILED <path>`); the command runs all the same. When a session was cut short, that line ends with `To remove it: sh '<program>'`: run it once, without root. It removes the container first and stops if that fails, then the files, then itself. Until then the run stays, and the caches of this root do not expire. Tools that rely on a login or Git configuration under the account home will no longer find it there. The launcher copies no credentials. Keep durable outputs outside the run. This setting governs the command environment. It cannot redirect absolute paths, system swap or applications that consult the OS account record.

The [Gate checkout lease](design/journal/349.md) validates the same command `HOME`. Changing it after admission invalidates a volume run. Sandbox protections continue to use the OS account home.

For the usual account home on either disk, use `environment=workstation` instead. Replace the example path and run this once from the trusted checkout or archive directory:

```sh
(
  set -eu
  umask 077
  runtime=/absolute/path/on/your/disk/architect-os-runtime
  mkdir "$runtime"
  ARCHITECT_OS_RUNTIME_ROOT="$(cd "$runtime" && pwd -P)"
  export ARCHITECT_OS_RUNTIME_ROOT
  (set -C; printf 'architect-os-runtime-root/v2\nenvironment=volume-workstation\n' > "$ARCHITECT_OS_RUNTIME_ROOT/.architect-os-runtime-root")
  sh scripts/install-workstation
)
```

`mkdir` refuses an existing path; do not replace it with `mkdir -p`. The parent directory must already exist. After installation, export the path printed by the installer in the shell where you will use Architect OS. To verify again without reinstalling dependencies, run `./aos -- npm run typecheck` from the installation.

## Prepare a project for Step

For a separate, trusted Git checkout, install and prepare a Step worktree in one command from the Architect OS **source checkout**:

```sh
sh scripts/install-workstation --project /absolute/path/to/project demo-feature
```

The last line reports the worktree path, base commit and prepared commit as JSON. The installer creates a new local `step/demo-feature` branch under the project's local Claude worktree directory (the JSON output gives its exact absolute path). It preserves the source checkout's current branch, files and index. If the base commit has no reflection ledger, it adds the canonical empty `reflection/errors.json` in a single commit on the new branch, built from Git objects before the branch and the worktree exist, so the project's ignore rules, index and hooks take no part. It never replaces an existing branch, worktree or ledger. It does not push, sign in, approve a Plan or issue a Step receipt.

If the workstation runtime is already installed, export its physical path and run just the preparation from the same trusted launcher: `./aos -- node scripts/prepare-project.mjs /absolute/path/to/project demo-feature`. Use a new Step name instead of overwriting an existing branch. Project setup refuses partial clones, submodules, custom Git filters, hooks declared in the Git configuration (`hook.<name>.command`, which the launcher's empty hook directory does not turn off), include directives in the checkout's Git configuration (a conditional include can hold in the new worktree and not in the checkout, so the configuration it would add there cannot be checked beforehand) and a redirected worktree directory; it does not adopt these configurations automatically. Every refusal happens before the branch and the worktree are created, except the checks of the created worktree itself (Git registered it, its ledger is valid, its tree is its commit): if one of those fails, inspect the worktree before removing it or retrying with a new name.

This option needs a source checkout; the [preview bundle](preview-bundle.md) stops at Plan. Once prepared, write an operator target description outside the worktree (see `tools/deliver/examples/third-party-target.json`; its `skills` key names the `.claude/skills/<name>/SKILL.md` of the repository that [planning](define.md#drive-spec-planning) and Build receive as data, read at the destination commit; left out, it reads as `"none"`, [journal §222](design/journal/222.md)), use [Plan and the separate admission command](plan.md#issue-the-step-admission-receipt) with that target path, run Step, and run `"$LAUNCHER/aos" -- npm --prefix "$LAUNCHER" run deliver -- <name>` from the worktree root to push the work branch and open an audited pull request.

## Developer Claude Code setup

Keep local interactive sessions fast without weakening CI or sandbox boundaries:

- **Auto mode (user scope only):** Claude Code ignores `defaultMode: "auto"` in project `.claude/settings.json` as a security precaution, and CI keeps `disableAutoMode: "disable"` in every managed settings file. For trusted local development, set `"permissions": { "defaultMode": "auto" }` in your user-level `~/.claude/settings.json` (or pass `--permission-mode auto` for one session). Project `.claude/settings.json` already allows the checks of the repository through `./aos` (`typecheck`, `lint`, `format`, `arch`, `test:files`, `test`, `check`, `gate`). Any other command follows the refusals of the project, your permission mode and your own settings: in auto mode a classifier decides, and may run it without asking you. The project also refuses edits to generated files (regenerate them from their source). It has no hook of its own (the two security plugins it enables run theirs from your plugin folder): the `format` script formats, and the lint checks it. Those scripts run with your rights: after a sandboxed build, read its change before you open a session in that worktree. A repository script started without `./aos` refuses by itself.
- **Developer MCP servers (user scope only):** never commit `.mcp.json` at the repository root (`features/descriptive/subprocess-token.feature` refuses it so CI sessions holding tokens never load project MCP servers). Copy entries from `docs/examples/dev-mcp.json` (which runs the official `github/github-mcp-server` binary natively as `github-mcp-server stdio --read-only` with `GITHUB_READ_ONLY=1`, avoiding container tooling in the repository) into your user-level `~/.claude.json` (or configure read-only connectors via `claude mcp add --scope user`) with a fine-grained read-only `GITHUB_PERSONAL_ACCESS_TOKEN` exported in your host environment.
- **Worktrees:** keep three to five local worktrees, for work that needs the macOS sandbox, Postgres or a local Gate. Remove a merged and clean one with `git worktree remove`: they share the free space the runtime needs.

## If the check stops

- **`RUNTIME_NODE_MISSING` or `RUNTIME_NODE_UNSUPPORTED`:** check the first executable in the trusted location list and compare its version with `.nvmrc`. Changing only `PATH` does not fix the host check.
- **`RUNTIME_ACCOUNT_UNBOUND`:** you started the command as the superuser, whom file modes do not bind, so refusals that rest on a mode would let everything through. On Linux, the launcher first tries to give that exemption up with `/usr/bin/setpriv`; it refuses when it cannot. On macOS, it always refuses. Use your own account ([journal §436](design/journal/436.md)).
- **`RUNTIME_ROOT_REQUIRED`:** set `ARCHITECT_OS_RUNTIME_ROOT` in this shell, using the path from the successful installation.
- **Existing directory without a valid marker:** choose a different, new runtime directory. The installer will not adopt or overwrite a preexisting unmarked directory.
- **Not enough space:** move the runtime to a local volume with enough room and check both reserves against the filesystems chosen by the marker.

For a managed Linux runner, use the [hosted setup](infrastructure.md) instead of creating a workstation marker. Use a Git checkout for [Gate and Deliver](technical-reference.md#operating-and-delivery-reference).
