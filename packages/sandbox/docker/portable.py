"""Transfer a private Docker volume and relay one native turn on the attached pipes."""

import base64
import ctypes
import hmac
import io
import json
import os
import runpy
import sys
import threading
from contextlib import redirect_stdout
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path


def unique(pairs):
    value = dict(pairs)
    if len(value) != len(pairs):
        raise ValueError("duplicate key")
    return value


class Wire:
    def __init__(self, source, sink, limit):
        self.source, self.sink, self.limit = source, sink, limit

    def receive(self):
        raw = self.source.readline(self.limit + 1)
        if len(raw) > self.limit or not raw.endswith(b"\n"):
            raise ValueError("guest framing")
        value = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
        if not isinstance(value, dict):
            raise ValueError("guest frame")
        return value

    def send(self, value):
        raw = json.dumps(value, separators=(",", ":")).encode() + b"\n"
        if len(raw) > self.limit:
            raise ValueError("guest framing")
        self.sink.write(raw)
        self.sink.flush()


def checked_path(name, excluded):
    # Match pathSchema in docker-worktree.ts before Path normalizes the input.
    if not isinstance(name, str) or not 0 < len(name) <= 1024 or any(c in name for c in "\0\r\n\\"):
        raise ValueError("guest path")
    parts = name.split("/")
    if parts[0].casefold() in excluded or any(p.casefold() in ("", ".", "..", "node_modules") for p in parts):
        raise ValueError("guest path")
    return name


def seed(root, delta, wire):
    if set(os.listdir(root)) != delta.EXCLUDED:
        raise ValueError("occupied volume")
    total = 0
    links = []
    while True:
        frame = wire.receive()
        if frame.keys() == {"end"}:
            break
        path = root / checked_path(frame.get("path"), delta.EXCLUDED)
        path.parent.mkdir(parents=True, exist_ok=True)
        if frame.keys() == {"path", "symlink"}:
            target = frame["symlink"]
            if not isinstance(target, str) or not target or os.path.isabs(target):
                raise ValueError("guest link")
            # Reject an escape before creating or resolving any link.
            depth = len(path.parent.relative_to(root).parts)
            for part in Path(target).parts:
                depth += -1 if part == ".." else 1
                if depth < 0:
                    raise ValueError("guest link")
            links.append((path, target))
            continue
        if frame.keys() != {"path", "content", "executable"} or type(frame["executable"]) is not bool:
            raise ValueError("guest file")
        data = base64.b64decode(frame["content"], validate=True)
        total += len(data)
        # Same per-file and aggregate limits as delta.snapshot.
        if len(data) > delta.LIMIT or total > 512 * 1024 * 1024:
            raise ValueError("guest volume limit")
        with path.open("xb") as file:
            file.write(data)
        path.chmod(0o700 if frame["executable"] else 0o600)
    # No link exists during file creation. A link used as a parent is now
    # an existing directory, so symlink_to fails without following it.
    for path, target in links:
        path.symlink_to(target)
    for path, _ in links:
        resolved = path.resolve()
        if not resolved.is_relative_to(root):
            raise ValueError("guest link")
        checked_path(str(resolved.relative_to(root)), delta.EXCLUDED)
    _, digest = delta.snapshot(root)
    if frame["end"] != digest:
        raise ValueError("guest base")
    wire.send({"kind": "seeded", "sha256": digest})


class Relay(BaseHTTPRequestHandler):
    """HTTP/1.0 closes after each response. The host chooses the only destination."""

    def log_message(self, *args):
        pass  # Never log client input or the ephemeral capability.

    def do_POST(self):
        wire = self.server.wire
        lengths = self.headers.get_all("content-length", [])
        auth = self.headers.get_all("authorization", [])
        state = self.headers.get_all("x-codex-turn-state", [])
        if (
            self.server.failed
            or self.requestline.split()[1] != "/v1/responses"
            or "transfer-encoding" in self.headers
            or "upgrade" in self.headers
            or len(auth) != 1
            or not hmac.compare_digest(auth[0].encode("latin1"), self.server.authorization)
            or len(state) > 1
            or len(lengths) != 1
            or not lengths[0].isascii()
            or not lengths[0].isdecimal()
            or not 0 < int(lengths[0]) <= wire.limit
        ):
            self.send_error(403)
            return
        size = int(lengths[0])
        body = self.rfile.read(size)
        if len(body) != size:
            raise ValueError("guest request length")
        request = {
            "kind": "request",
            "token": auth[0][len("Bearer "):],
            "body": base64.b64encode(body).decode("ascii"),
        }
        if state:
            request["state"] = state[0]
        wire.send(request)
        head = wire.receive()
        if (
            head.keys() != {"kind", "status", "headers"}
            or head["kind"] != "head"
            or head["status"] != 200
            or not isinstance(head["headers"], dict)
        ):
            raise ValueError("guest response")
        self.send_response_only(head["status"])
        # ResponsesProxy already selected only the allowed response headers.
        for key, value in head["headers"].items():
            if any(c in key or c in value for c in "\r\n"):
                raise ValueError("guest response header")
            self.send_header(key, value)
        self.send_header("Connection", "close")
        self.end_headers()
        while True:
            frame = wire.receive()
            if frame == {"kind": "end"}:
                return
            if frame.keys() != {"kind", "body"} or frame["kind"] != "chunk":
                raise ValueError("guest response frame")
            self.wfile.write(base64.b64decode(frame["body"], validate=True))


class Server(HTTPServer):
    # Serial by construction. A framing failure permanently closes this turn.
    failed = False

    def handle_error(self, request, client_address):
        self.failed = True


def protect_pipes():
    # Linux prctl(2), PR_SET_DUMPABLE in linux/prctl.h. Deny same-UID tools
    # access to /proc/1/fd and memory. No other init may inherit the pipes.
    if os.getpid() != 1 or ctypes.CDLL(None).prctl(4, 0, 0, 0, 0) != 0:
        raise ValueError("guest pipe isolation")


def main():
    role, uid, gid = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    trusted = runpy.run_path(str(Path(__file__).with_name("codex-guest.py")))
    trusted["inspect_guest"](role, uid, gid, portable=True)
    root = trusted["WORK"]
    guest = trusted["load_module"]("aos_guest", "guest.py")
    delta = trusted["load_module"]("aos_delta", "delta.py")
    wire = Wire(sys.stdin.buffer, sys.stdout.buffer, guest.WIRE_LIMIT)
    if role == "seed":
        seed(root, delta, wire)
        return
    protect_pipes()
    native_turn(role, uid, gid, root, guest, delta, wire)


def native_turn(role, uid, gid, root, guest, delta, wire):
    before, base = delta.snapshot(root)
    spec = wire.receive()
    if spec.pop("baseSha256") != base:
        raise ValueError("guest base")
    with Server(("127.0.0.1", 0), Relay) as relay:
        relay.wire = wire
        relay.authorization = ("Bearer " + spec["token"]).encode("ascii")
        spec["host"], spec["port"] = relay.server_address
        thread = threading.Thread(target=relay.serve_forever, daemon=True)
        thread.start()
        # Keep the native result private until the last reply has finished.
        result = io.StringIO()
        try:
            with redirect_stdout(result):
                guest.build(
                    role,
                    outer="docker",
                    expected_uid=uid,
                    expected_gid=gid,
                    received=spec,
                    snapshot_delta=(lambda: delta.delta(root, before, base)) if role == "build" else None,
                )
        finally:
            relay.shutdown()
            thread.join()
        if relay.failed:
            raise ValueError("guest relay")
        sys.stdout.write(result.getvalue())
        sys.stdout.flush()


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("portable guest refused")
