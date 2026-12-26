"""Trusted guest bootstrap; the native client calls the scoped host Responses endpoint."""

import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
from urllib.parse import urlsplit

KIT = Path("/opt/aos-builder")
CLIENT = KIT / "bin/codex"
WIRE_LIMIT = (
    64 * 1024 * 1024
)  # packages/sandbox/code.json, authProxy.policy.maxBodyBytes


def emit(frame):
    print(json.dumps(frame, separators=(",", ":")), flush=True)


def read():
    raw = sys.stdin.buffer.readline(WIRE_LIMIT + 1)
    if not raw.endswith(b"\n") or len(raw) > WIRE_LIMIT:
        raise ValueError("pipe framing")
    return json.loads(raw)


def install(archive_hash):
    KIT.mkdir(mode=0o755)
    archive = Path("/tmp/aos-client.tgz")
    with archive.open("rb") as f:
        if (
            base64.b64encode(hashlib.file_digest(f, "sha512").digest()).decode()
            != archive_hash
        ):
            raise ValueError("archive digest")
    with tarfile.open(archive) as package:
        for member in (
            "bin/codex",
            "bin/codex-code-mode-host",
            "codex-resources/bwrap",
            "codex-path/rg",
        ):
            src = package.getmember(
                "package/vendor/aarch64-unknown-linux-musl/" + member
            )
            if not src.isfile():
                raise ValueError("archive member")
            dst = KIT / member
            dst.parent.mkdir(mode=0o755, exist_ok=True)
            with package.extractfile(src) as inp, dst.open("xb") as out:
                shutil.copyfileobj(inp, out)
            dst.chmod(0o555)


# What the Builder may never write in its worktree: the git metadata, the configurations of the clients, what the
# host publishes of each Step (steps/) and the base of errors only the host writes (reflection/,
# docs/design/orchestration-fable-5-2.md, §4). The same list as the denied writes of the SRT profile builder.
RESERVED = (".git", ".claude", ".codex", "steps", "reflection")
# A missing configuration directory is bound empty and read-only; a missing Step archive or base refuses the build:
# the host prepares steps/ and reads the base before any session, so their absence is an anomaly.
BOUND_EMPTY = (".claude", ".codex")


def reserved_binds(work, empty):
    binds = []
    for name in RESERVED:
        path = work / name
        if path.is_symlink():
            raise ValueError("reserved symlink")
        if path.exists():
            binds += ["--ro-bind", str(path), str(path)]
        elif name in BOUND_EMPTY:
            binds += ["--ro-bind", empty, str(path)]
        else:
            raise ValueError("reserved path missing")
    return binds


def role_policy(role):
    # The host names a role, never an arbitrary native sandbox or mount option.
    if role == "build":
        return ("--bind", "workspace-write")
    if role == "review":
        return ("--ro-bind", "read-only")
    raise ValueError("guest role")


def build(
    role="build",
    *,
    outer="sbx",
    expected_uid=65534,
    expected_gid=65534,
    received=None,
    snapshot_delta=None,
):
    mount_mode, sandbox_mode = role_policy(role)
    if outer not in ("sbx", "docker"):
        raise ValueError("guest outer runtime")
    groups = os.getgroups()
    if (
        os.getuid() != expected_uid
        or os.getgid() != expected_gid
        or (
            bool(groups) if outer == "sbx" else not set(groups).issubset({expected_gid})
        )
    ):
        raise ValueError("guest uid")
    spec = read() if received is None else received
    with CLIENT.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != spec["digest"]:
            raise ValueError("client digest")
    with tempfile.TemporaryDirectory(dir="/tmp") as home:
        env = {
            "HOME": home,
            "TMPDIR": home,
            "CODEX_HOME": home,
            "LANG": "C.UTF-8",
            "PATH": "/usr/local/bin:/usr/bin:/bin",
        }
        if outer == "sbx":
            # Only the public SBX egress proxy crosses into the native client environment.
            egress = os.environ["HTTP_PROXY"]
            proxy = urlsplit(egress)
            if (
                proxy.scheme != "http"
                or proxy.hostname != spec["gateway"]
                or proxy.username
                or proxy.password
            ):
                raise ValueError("guest proxy")
            env.update(
                dict(
                    HTTP_PROXY=egress,
                    HTTPS_PROXY=egress,
                    http_proxy=egress,
                    https_proxy=egress,
                )
            )
        elif spec["host"] != "127.0.0.1" or not isinstance(spec["port"], int):
            raise ValueError("guest local relay")
        version = (
            subprocess.check_output(
                [str(CLIENT), "--version"], env=env, stdin=subprocess.DEVNULL
            )
            .decode()
            .strip()
        )
        if version != spec["version"]:
            raise ValueError("client version")
        prompt = Path(home) / "instructions.md"
        prompt.write_text(spec["systemPrompt"])
        schema = Path(home) / "review.schema.json"
        if role == "review":
            # This file is the trusted host's review schema, not the proposed tree's.
            schema.write_text(
                json.dumps(json.loads(spec["schema"]), separators=(",", ":"))
            )
        work = Path.cwd()
        # SBX supplies an independent outer bwrap namespace. Docker supplies verified outer bind mounts
        # and a closed container network instead; the Codex native sandbox remains selected in both.
        command = []
        if outer == "sbx":
            command = [
                str(KIT / "codex-resources/bwrap"),
                "--die-with-parent",
                "--ro-bind",
                "/",
                "/",
                "--dev",
                "/dev",
                "--proc",
                "/proc",
                "--tmpfs",
                "/tmp",
                mount_mode,
                str(work),
                str(work),
                "--bind",
                home,
                home,
                "--ro-bind",
                str(prompt),
                str(prompt),
            ]
            command += reserved_binds(
                work,
                "/var/empty" if Path("/var/empty").is_dir() else str(KIT / "empty"),
            )
            if role == "review":
                command += ["--ro-bind", str(schema), str(schema)]
            command += ["--chdir", str(work), "--"]
        command += [
            str(CLIENT),
            "exec",
            "--sandbox",
            sandbox_mode,
            "--skip-git-repo-check",
            "--ignore-user-config",
            "--ignore-rules",
            "--ephemeral",
            "--json",
            "-m",
            spec["model"],
        ]
        if role == "review":
            command += ["--output-schema", str(schema)]
        for feature in (
            "plugins",
            "apps",
            "hooks",
            "multi_agent",
            "multi_agent_v2",
            "memories",
        ):
            command += ["--disable", feature]
        # A FIFO contains no on-disk data. Codex reads this one-run capability once,
        # before it can execute any model-authored command. Only the host has the account grant.
        capability = Path(home) / "run.fifo"
        os.mkfifo(capability, mode=0o600)
        for setting in (
            'model_provider="step"',
            'model_providers.step.name="step"',
            'model_providers.step.base_url="http://%s:%d/v1"'
            % (spec["host"], spec["port"]),
            'model_providers.step.auth.command="/usr/bin/head"',
            "model_providers.step.auth.args="
            + json.dumps(["-n", "1", str(capability)]),
            "model_providers.step.auth.refresh_interval_ms=0",
            "sandbox_workspace_write.network_access=true",
            'model_providers.step.wire_api="responses"',
            "model_providers.step.requires_openai_auth=false",
            "model_providers.step.supports_websockets=false",
            "model_providers.step.request_max_retries=0",
            "model_providers.step.stream_max_retries=0",
            "mcp_servers={}",
            'approval_policy="never"',
            "sandbox_workspace_write.exclude_tmpdir_env_var=true",
            "sandbox_workspace_write.exclude_slash_tmp=true",
            "analytics.enabled=false",
            "feedback.enabled=false",
            'web_search="disabled"',
            "check_for_update_on_startup=false",
            "model_instructions_file=" + json.dumps(str(prompt)),
            "model_reasoning_effort=" + json.dumps(spec["effort"]),
        ):
            command += ["-c", setting]
        completed = False
        report = ""
        threads = []
        terminal_count = 0
        terminal_failed = False
        with os.fdopen(
            os.open(capability, os.O_RDWR | os.O_NONBLOCK), "wb", buffering=0
        ) as writer:
            writer.write(spec.pop("token").encode("ascii") + b"\n")
            with subprocess.Popen(
                [*command, "--", "-"],
                cwd=work,
                env=env,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
            ) as client:
                client.stdin.write(spec["brief"].encode())
                client.stdin.close()
                for line in client.stdout:
                    event = json.loads(line)
                    if event.get("type") == "item.completed":
                        item = event.get("item", {})
                        if item.get("type") == "agent_message":
                            report = item["text"]
                    if event.get("type") == "thread.started":
                        threads.append(event.get("thread_id"))
                    if event.get("type") == "turn.completed":
                        completed = True
                        terminal_count += 1
                    if event.get("type") == "turn.failed":
                        completed = False
                        terminal_failed = True
                code = client.wait()
        if role == "review":
            if len(threads) != 1 or not isinstance(threads[0], str) or not threads[0]:
                raise ValueError("review thread identity")
            completed = completed and terminal_count == 1 and not terminal_failed
        emit(
            {
                "kind": "result",
                "guest": {
                    "exitCode": code,
                    "completed": completed,
                    "version": version,
                    "uid": os.getuid(),
                    "report": report,
                    **({"threadId": threads[0]} if role == "review" else {}),
                    **(
                        {"delta": snapshot_delta()}
                        if snapshot_delta is not None and completed and code == 0
                        else {}
                    ),
                },
            }
        )


if __name__ == "__main__":
    if sys.argv[1] == "install":
        install(sys.argv[2])
        (KIT / "empty").mkdir(mode=0o555)
    else:
        build(sys.argv[1])
