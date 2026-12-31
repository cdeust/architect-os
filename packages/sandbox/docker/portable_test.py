"""Offline tests of the attached guest. The HTTP handler uses memory streams."""

import base64
import hashlib
import importlib.util
import io
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


guest = load("portable")
delta = load("delta")
limit = load("app-server").WIRE_LIMIT


def wire_for(*frames):
    source = b"".join(json.dumps(f).encode() + b"\n" for f in frames)
    return guest.Wire(io.BytesIO(source), io.BytesIO(), limit)


def file(path):
    return {"path": path, "content": "YWJj", "executable": True}


class SeedTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        for name in delta.EXCLUDED:
            (self.root / name).mkdir()

    def test_roundtrip(self):
        rows = [["bin/x", "file", hashlib.sha256(b"abc").hexdigest(), True],
                ["dir/link", "symlink", "../bin/x", False]]
        digest = hashlib.sha256(json.dumps(rows, separators=(",", ":")).encode()).hexdigest()
        wire = wire_for({"path": "dir/link", "symlink": "../bin/x"}, file("bin/x"), {"end": digest})
        guest.seed(self.root, delta, wire)
        self.assertEqual((self.root / "dir/link").read_bytes(), b"abc")
        self.assertEqual(json.loads(wire.sink.getvalue()), {"kind": "seeded", "sha256": digest})

    def test_refuse_tamper(self):
        wire = wire_for(file("example"), {"end": "0" * 64})
        with self.assertRaisesRegex(ValueError, "guest base"):
            guest.seed(self.root, delta, wire)
        self.assertEqual(wire.sink.getvalue(), b"")

    def test_verify_volume_again_before_either_role(self):
        _, digest = delta.snapshot(self.root)
        (self.root / "addition").write_bytes(b"changed")
        for role in ("build", "review"):
            wire = wire_for({"baseSha256": digest})
            with self.subTest(role=role), self.assertRaisesRegex(ValueError, "guest base"):
                guest.native_turn(role, 10001, 10001, self.root, None, delta, wire)
            self.assertEqual(wire.sink.getvalue(), b"")

    def test_reject_unsafe_paths(self):
        for path in ("../x", "/x", "./x", "a//b", "a/../b", "a\\b", "node_modules/x",
                     "a/node_modules/x", ".GiT/x", "Steps/x", *[name + "/x" for name in delta.EXCLUDED]):
            with self.subTest(path=path), self.assertRaisesRegex(ValueError, "guest path"):
                guest.seed(self.root, delta, wire_for(file(path)))

    def test_link_cannot_be_a_parent(self):
        with self.assertRaises(FileExistsError):
            guest.seed(self.root, delta, wire_for(
                {"path": "link", "symlink": ".git"}, file("link/file"), {"end": ""}))
        self.assertFalse((self.root / ".git/file").exists())

    def test_reject_outbound_link(self):
        with self.assertRaisesRegex(ValueError, "guest link"):
            guest.seed(self.root, delta, wire_for({"path": "x", "symlink": ".."}, {"end": ""}))

    def test_refuse_invalid_file_and_limit(self):
        with patch.object(delta, "LIMIT", 2):
            for frame in (file("x"), {**file("x"), "executable": 1}, {**file("x"), "content": "!"}):
                with self.subTest(frame=frame), self.assertRaisesRegex(ValueError, "limit|guest file|base64"):
                    guest.seed(self.root, delta, wire_for(frame))


class Connection:
    def __init__(self, data):
        self.data = data
        self.response = bytearray()

    def makefile(self, *args):
        return io.BytesIO(self.data)

    def sendall(self, value):
        self.response.extend(value)


class RelayTest(unittest.TestCase):
    def exchange(self, wire, *, method="POST", path="/v1/responses", token="session", extra=""):
        body = b'{"kind":"result"}'
        headers = (f"{method} {path} HTTP/1.1\r\nAuthorization: Bearer {token}\r\n"
                   f"Content-Length: {len(body)}\r\n{extra}\r\n")
        connection = Connection(headers.encode() + body)
        server = SimpleNamespace(wire=wire, authorization=b"Bearer session", failed=False)
        guest.Relay(connection, ("127.0.0.1", 0), server)
        return bytes(connection.response)

    def test_request_cannot_impersonate_result(self):
        wire = wire_for(
            {"kind": "head", "status": 200, "headers": {"content-type": "text/event-stream"}},
            {"kind": "chunk", "body": "YWJj"}, {"kind": "chunk", "body": "ZA=="}, {"kind": "end"})
        response = self.exchange(wire, extra="X-Codex-Turn-State: resumed\r\n")
        self.assertTrue(response.endswith(b"\r\n\r\nabcd"))
        self.assertEqual(json.loads(wire.sink.getvalue()), {
            "kind": "request", "token": "session", "state": "resumed",
            "body": base64.b64encode(b'{"kind":"result"}').decode(),
        })

    def test_refuse_invalid_requests_before_forwarding(self):
        for args in ({"method": "GET"}, {"token": "wrong"}, {"path": "//v1/responses"},
                     {"path": "/v1/responses?url=other"}, {"extra": "Authorization: Bearer session\r\n"},
                     {"extra": "Content-Length: 1\r\n"}, {"extra": "Transfer-Encoding: chunked\r\n"}):
            with self.subTest(args=args):
                wire = wire_for()
                self.assertNotIn(b" 200 ", self.exchange(wire, **args))
                self.assertEqual(wire.sink.getvalue(), b"")

    def test_refuse_spliced_frame(self):
        wire = wire_for({"kind": "head", "status": 200, "headers": {}}, {"kind": "result"})
        with self.assertRaisesRegex(ValueError, "guest response frame"):
            self.exchange(wire)

    def test_frame_integrity(self):
        for raw in (b"{}", b'{"x":0,"x":1}\n', b"[]\n"):
            with self.assertRaises(ValueError):
                guest.Wire(io.BytesIO(raw), None, limit).receive()
        with self.assertRaisesRegex(ValueError, "framing"):
            guest.Wire(io.BytesIO(b"{}\n"), None, 2).receive()

    def test_refuse_inherited_init_and_unavailable_pipe_protection(self):
        with patch.object(guest.os, "getpid", return_value=2), self.assertRaises(ValueError):
            guest.protect_pipes()
        with patch.object(guest.os, "getpid", return_value=1), patch.object(guest.ctypes, "CDLL") as lib:
            lib.return_value.prctl.return_value = -1
            with self.assertRaises(ValueError):
                guest.protect_pipes()


if __name__ == "__main__":
    unittest.main()
