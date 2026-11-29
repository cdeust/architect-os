# Install Architect OS from an archive

Use a **trusted full commit SHA** that contains the installer, not the moving `main` archive. GitHub generates the snapshot without Git history. The project still needs the exact Node version in `.nvmrc`, npm, and network access to install the locked dependencies. There is no global install and no provider sign-in.

1. Download the `tar.gz` snapshot for the commit you intend to install:

   ```sh
   AOS_COMMIT='<trusted full commit SHA>'
   curl --fail --location --output architect-os.tar.gz \
     "https://github.com/cdeust/architect-os/archive/${AOS_COMMIT}.tar.gz"
   tar -xzf architect-os.tar.gz
   cd "architect-os-${AOS_COMMIT}"
   cat .nvmrc
   ```

   Install that exact Node version at a [trusted host location](../tools/runtime/node-locations) and make the matching Node and npm available on your shell's `PATH`. See the [quick start](../README.md#quick-start) for host requirements.

2. Install into this directory:

   ```sh
   sh scripts/install-workstation
   ```

   The installer creates `$HOME/.architect-os-runtime` with a private workstation marker if it does not exist. It never overwrites a marker or adopts an existing unmarked directory. To use a different volume, first [create and mark a runtime root](../README.md#2-configure-the-workstation-runtime-once), then export `ARCHITECT_OS_RUNTIME_ROOT` before running the installer. In either case, installation and compilation run through `./aos` with the normal admission checks.

3. In later shells, set `ARCHITECT_OS_RUNTIME_ROOT` to the physical path printed by the installer. To use this installation as a local MCP server, [configure and start the gateway](operating.md#run-a-local-mcp-gateway).

To upgrade, extract a new trusted commit into a **separate** directory instead of overwriting the installed launcher. Keep the old directory until the new installation is verified. The runtime lives outside the launcher.

**Scope.** The archive installs the launcher and its locked dependencies. It is not a self-contained offline binary. For contributing, Gate, or Deliver, use a Git checkout. Any Step target remains a separate, admitted Git worktree. A Claude marketplace plugin would be a client integration, not a substitute for installing the host runtime. No marketplace package is published by this installation.

## Desktop app and marketplace distribution

An Architect OS source archive is **not** an Anthropic Claude Artifact. Anthropic announced [Install as app](https://claude.com/resources/articles/install-as-app) on November 24, 2026. On supported Mac and Windows versions it installs a Claude Artifact in its own window. It still requires an online, signed-in Claude Desktop session to open. The [permissions and sharing restrictions](https://support.claude.com/en/articles/18516354-install-an-artifact-as-an-app) make full computer access unsuitable as the default way to distribute the Architect OS engine to other people.

**Proposed Desktop pilot:** an installable Artifact as an operator console over a separately installed engine. Start by proving it can display a real local run result through an explicitly configured, authenticated, read-only connection, without asking for full computer access. Do not grant the Artifact access to provider credentials, arbitrary shell commands or the engine's write paths. Loopback connectivity and authentication from the installed app are test criteria, not claims of compatibility.

**Fallback:** a small [Claude Code marketplace plugin](https://code.claude.com/docs/en/plugin-marketplaces) first, then a [Codex marketplace plugin](https://developers.openai.com/plugins/build/plugins) if useful. Package client skills and MCP configuration, not the broker key, platform runtime or a privileged installer. A marketplace install must not bypass the existing host admission checks. Neither a native app nor a marketplace plugin is shipped in this change.
