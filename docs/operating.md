# Operating the platform as one process

This page is for whoever runs the platform on a host: what the process needs, what it refuses, how it stops, and what it leaves. It describes the native path (`docs/design/platform-v3-srt.md`, §2 and §6): one process, started by `./aos -- node gateway/dist/src/serve.js`, which starts `data` and the broker as its children and isolates every module and worker. Each statement names the scenario or the measure that holds it.

## Hosts

| Host                  | Means of isolation | Proven by                                                                                                                                |
| --------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| macOS                 | `srt`              | `features/sandbox/` in the CI job `gate-macos`                                                                                           |
| Linux                 | `srt`              | `features/sandbox/` in the CI job `gate-linux`                                                                                           |
| Windows, through WSL2 | `srt`              | the suite passed, the srt bench gave the result of Linux CI test by test, and the overhead measures were also taken there (journal, §38) |

Native Windows is not planned. There is one means of isolation, `srt`: Docker is not one (design, decisions 21 and 22).

## Run a local MCP gateway

Complete the [workstation quick start](../README.md#quick-start) first. The gateway is separate from the Step loop and its Claude Code sign-in. This example uses an in-memory store: data is lost on restart.

1. Save an Anthropic API key in `.config/architect-os/broker/anthropic-key` under the home of the account, as plain text, outside the checkout. The home of the account is the one the account database gives (the passwd entry), never `$HOME`: the broker resolves the `${home}` of its configuration from it, so a key laid under a `$HOME` that points elsewhere is not found. Create the directory and the file privately, and enter the key with a trusted local editor. Do not put the key in a shell command or commit it.

   ```sh
   ACCOUNT_HOME="$(node -p 'require("node:fs").realpathSync(require("node:os").userInfo().homedir)')"
   (umask 077; mkdir -p "$ACCOUNT_HOME/.config/architect-os/broker")
   (umask 077; set -C; : > "$ACCOUNT_HOME/.config/architect-os/broker/anthropic-key")
   ```

   The last command refuses to overwrite an existing file. The file must have mode `0600` or otherwise deny all access to its group and others. The shipped broker configuration uses this path.

2. From the checkout, with the runtime root still exported, create a separate client bearer token and start the gateway:

   ```sh
   TOKEN="$(openssl rand -base64 32)"
   GATEWAY_TOKENS="$TOKEN=local" GATEWAY_PORT=8080 GATEWAY_QUOTA_PER_MINUTE=60 GATEWAY_PROFILE=owner \
     BROKER_CONFIG="$PWD/modules/broker/broker.json" DATABASE_URL=memory \
     ./aos -- node gateway/dist/src/serve.js
   ```

3. In your MCP client, use HTTP at `http://127.0.0.1:8080/mcp` with `Authorization: Bearer <client token>`, using the generated token, never the broker key. The gateway and broker ports (8080 and 8084 in this example) must be free. Stop the local process with Ctrl+C.

## Configuration

Every variable is required unless said otherwise, and none has a default. A refusal names the variable and what is expected of it, never its value (`gateway/features/native-config.feature`). Nothing else of the environment reaches the children: `data` is given its database URL, the broker its configuration file.

| Variable                   | What it is                                                                                                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GATEWAY_TOKENS`           | `token=subject` pairs separated by `;`. A token has at least 32 characters among letters, digits and `-._~+/`; a subject has no blank                                                |
| `GATEWAY_PORT`             | The port of the clients, on the loopback only. Put a reverse proxy in front of it to serve another interface (`deploy/edge/Caddyfile`)                                               |
| `GATEWAY_QUOTA_PER_MINUTE` | Calls per minute, for one subject and one tool, a whole number of at least 1                                                                                                         |
| `GATEWAY_PROFILE`          | The client profile of `topology/clients.json`. One exists, `owner`: every authenticated client has its rights                                                                        |
| `BROKER_CONFIG`            | Absolute path of the broker's JSON file (`modules/broker/broker.json`): its port, its upstream, and the file that holds the API key, giving no permission to its group nor to others |
| `DATABASE_URL`             | A `postgres://` URL, or `memory` for the store that keeps nothing across a restart                                                                                                   |
| `NODE_EXTRA_CA_CERTS`      | Optional: the absolute path of a certificate authority, given to the broker alone, for a host behind an inspecting proxy                                                             |

## Stopping

`SIGTERM` or `SIGINT` stops the process: it ends its connections, closes its tasks, kills the sandboxes still alive after 10 s, then closes its two children, each given 5 s. At worst 17 s pass between the signal and the end: 10 s, then 2 s that `srt` gives a group it kills, then 5 s for a child (the two bounds of the process are held by `gateway/features/serve-native.feature`). Give the supervisor more than that before it kills: launchd leaves 20 s by default (`ExitTimeOut`), systemd 90 s (`TimeoutStopSec`).

A signal that arrives while the process starts waits for the start to end.

The exit code is 0 when the process was asked to stop, 1 otherwise: a refused configuration, a child that ended. The process does not outlive `data` or the broker.

## What the process writes, and what it leaves

- **Standard output**: the audit log, one JSON object per line: every call of a client, by its subject, with its outcome.
- **Standard error**: its own refusals (`gateway: ...`) and what its children write, each line prefixed by the name of its process.
- **Temporary files**: `$ARCHITECT_OS_RUN_DIR/tmp/aos-sb`, mode 0700, holds one folder per sandbox, removed when the sandbox ends.
- **After a clean stop**: the gateway closes its listening port and removes the sessions it started. The admitted run directory and its admission receipt remain under the runtime root.
- **After a kill that cannot be caught** (`SIGKILL`, a power cut): the two children end with their standard input. A sandbox may be left: its processes (measured: killing `srt` alone leaves most of its descendants, journal, §1, T-06). Folders may be left under `aos-sb`. Nothing removes them at the next start: that is not built.

## What this page does not cover

Postgres in production (backups, roles); the edge in front of the loopback port (TLS, rate limits by address); several gateways on one host or one daemon; rotation of the client tokens and of the API key. None of it is built or measured for the native path yet.
