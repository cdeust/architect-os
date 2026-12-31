"""Trusted Docker entrypoint: no Docker socket, no network interface except loopback.
The portable guest uses stdio. The Linux host mounts its single-run proxy socket.
The shared native Codex bootstrap retains its own role sandbox and receipt parsing.
"""

from __future__ import annotations

import importlib.util
import os
import select
import socket
import socketserver
import stat
import sys
import threading
from pathlib import Path

KIT = Path("/opt/aos-builder")
WORK = Path("/workspace")
SOCKET = Path("/run/aos-responses.sock")


def inspect_guest(role: str, uid: int, gid: int, *, portable=False) -> None:
    roles = ("seed", "build", "review") if portable else ("build", "review")
    if role not in roles or uid <= 0 or gid <= 0:
        raise ValueError("docker role")
    if (
        os.getuid() != uid
        or os.getgid() != gid
        or not set(os.getgroups()).issubset({gid})
    ):
        raise ValueError("docker uid")
    status = dict(
        line.split(":", 1)
        for line in Path("/proc/self/status").read_text().splitlines()
        if ":" in line
    )
    if (
        status.get("NoNewPrivs", "").strip() != "1"
        or status.get("Seccomp", "").strip() != "2"
        or int(status.get("CapEff", "-1").strip(), 16) != 0
        or int(status.get("CapPrm", "-1").strip(), 16) != 0
    ):
        raise ValueError("docker process policy")
    if (
        set(os.listdir("/sys/class/net")) != {"lo"}
        or Path("/var/run/docker.sock").exists()
    ):
        raise ValueError("docker network policy")
    if portable:
        if os.path.lexists(SOCKET) or Path.cwd() != WORK:
            raise ValueError("docker portable worktree")
    elif not stat.S_ISSOCK(SOCKET.stat().st_mode):
        raise ValueError("docker proxy mount")
    if (
        not os.statvfs("/").f_flag & os.ST_RDONLY
        or not os.statvfs(KIT).f_flag & os.ST_RDONLY
    ):
        raise ValueError("docker root policy")
    if bool(os.statvfs(WORK).f_flag & os.ST_RDONLY) != (role == "review"):
        raise ValueError("docker worktree mode")
    if role == "build" or portable:
        for name in (".git", ".claude", ".codex", "steps", "reflection"):
            path = WORK / name
            if (
                path.is_symlink()
                or not path.exists()
                or (role != "seed" and not os.statvfs(path).f_flag & os.ST_RDONLY)
                or (portable and (not path.is_dir() or any(path.iterdir())))
            ):
                raise ValueError("docker reserved mount")


class Relay(socketserver.BaseRequestHandler):
    """Only bytes between a loopback client and the fixed mounted Unix socket, never another target."""

    def handle(self):
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as upstream:
            upstream.connect(str(SOCKET))
            peers = {self.request: upstream, upstream: self.request}
            while peers:
                # A model may think in silence for as long as it needs: only the end of a connection ends this wait.
                ready, _, _ = select.select(list(peers), [], [])
                for src in ready:
                    dst = peers[src]
                    data = src.recv(65536)
                    if data:
                        dst.sendall(data)
                    else:
                        del peers[src]
                        try:
                            dst.shutdown(socket.SHUT_WR)
                        except OSError:
                            pass


class Server(socketserver.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = False


def load_module(name, file):
    spec = importlib.util.spec_from_file_location(name, KIT / file)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    role, uid, gid = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    inspect_guest(role, uid, gid)
    guest = load_module("aos_guest", "guest.py")
    delta = load_module("aos_delta", "delta.py")
    before, base = delta.snapshot(WORK) if role == "build" else (None, None)
    received = guest.read()
    with Server(("127.0.0.1", 0), Relay) as relay:
        thread = threading.Thread(target=relay.serve_forever, daemon=True)
        thread.start()
        received["host"] = "127.0.0.1"
        received["port"] = relay.server_address[1]
        try:
            guest.build(
                role,
                outer="docker",
                expected_uid=uid,
                expected_gid=gid,
                received=received,
                snapshot_delta=(lambda: delta.delta(WORK, before, base))
                if role == "build"
                else None,
            )
        finally:
            try:
                if role == "build":
                    delta.release_owned_directories(WORK, uid)
            finally:
                relay.shutdown()
                thread.join()


if __name__ == "__main__":
    main()
