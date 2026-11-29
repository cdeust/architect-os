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
