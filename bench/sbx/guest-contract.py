"""Exercise the trusted bootstrap with a synthetic kit and a process double. No child runs."""

import ast
import base64
import hashlib
import io
import json
import os
from contextlib import ExitStack, chdir, redirect_stdout
from pathlib import Path
import sys
import tarfile
import tempfile
import tomllib
from types import ModuleType, SimpleNamespace
from unittest.mock import MagicMock, patch

SOURCE = Path(__file__).resolve().parents[2] / "packages/sandbox/sbx/codex-guest.py"
MEMBERS = (
    "bin/codex",
    "bin/codex-code-mode-host",
    "codex-resources/bwrap",
    "codex-path/rg",
)


def refusal(message, operation):
    try:
        operation()
    except ValueError as failure:
        assert str(failure) == message
    else:
        raise AssertionError("bootstrap accepted " + message)


def framing(guest):
    guest.WIRE_LIMIT = 4
    for raw, accepted in [(b"{} \n", True), (b"{}  \n", False), (b"{}", False)]:
        with patch.object(sys, "stdin", SimpleNamespace(buffer=io.BytesIO(raw))):
            if accepted:
                assert guest.read() == {}
            else:
                refusal("pipe framing", guest.read)


def installation(guest):
    for kind in ("pinned", "wrong digest", "linked member"):
        with tempfile.TemporaryDirectory() as folder:
            install_case(guest, Path(folder), kind)


def install_case(guest, root, kind):
    """Install a fixture archive of the kit, as pinned, under a wrong digest or with a linked member."""
    guest.KIT = root / "kit"
    archive = root / "fixture.tgz"
    kit_archive(archive, linked=kind == "linked member")
    digest = base64.b64encode(hashlib.sha512(archive.read_bytes()).digest()).decode()
    with patch.object(
        guest,
        "Path",
        side_effect=lambda name: (
            archive if name == "/tmp/aos-client.tgz" else Path(name)
        ),
    ):
        if kind == "wrong digest":
            refusal("archive digest", lambda: guest.install("wrong"))
        elif kind == "linked member":
            refusal("archive member", lambda: guest.install(digest))
        else:
            guest.install(digest)
            assert_kit(guest)


def kit_archive(archive, linked):
    """The archive of the kit: each member holds its own name; with `linked`, the last one is a link."""
    with tarfile.open(archive, "w:gz") as tar:
        for member in MEMBERS:
            tar.addfile(*kit_member(member, linked and member == MEMBERS[-1]))


def kit_member(member, linked):
    info = tarfile.TarInfo("package/vendor/aarch64-unknown-linux-musl/" + member)
    info.size = len(member)
    if linked:
        info.type = tarfile.SYMTYPE
        info.linkname = "not-a-regular-member"
        info.size = 0
    return info, io.BytesIO(member.encode())


def assert_kit(guest):
    """Each member installed with its own content, read and execute only."""
    for member in MEMBERS:
        target = guest.KIT / member
        assert target.read_text() == member and target.stat().st_mode & 0o777 == 0o555


def native_options(guest, command, work, home, role):
    """Read the actual native CLI arguments and TOML configuration."""
    assert_command_frame(guest, command, work, home, role)
    disabled, entries = disabled_and_settings(command)
    assert sorted(disabled) == [
        "apps",
        "goals",
        "hooks",
        "memories",
        "plugins",
        "statsig_gates",
    ]
    assert tomllib.loads("\n".join(entries)) == expected_settings(home)


def assert_command_frame(guest, command, work, home, role):
    """The command starts the client under bwrap, in the work tree, with the fixed flags of a native turn."""
    cwd = command.index("--chdir")
    assert command[:2] == [
        str(guest.KIT / "codex-resources/bwrap"),
        "--die-with-parent",
    ]
    assert command[cwd : cwd + 5] == [
        "--chdir",
        str(work),
        "--",
        str(guest.CLIENT),
        "exec",
    ]
    flags = command[cwd + 5 : command.index("--disable")]
    assert flags == [
        "--sandbox",
        "read-only" if role == "review" else "workspace-write",
        "--skip-git-repo-check",
        "--ignore-user-config",
        "--ignore-rules",
        "--ephemeral",
        "--json",
        "-m",
        "fixture-model",
    ] + (["--output-schema", str(home / "review.schema.json")] if role == "review" else [])


def disabled_and_settings(command):
    """The features the command disables, and the settings it gives with -c, in their order."""
    pairs = command[command.index("--disable") : -2]
    assert len(pairs) % 2 == 0 and command[-2:] == ["--", "-"]
    disabled, entries = [], []
    for flag, value in zip(pairs[::2], pairs[1::2], strict=True):
        assert flag in {"--disable", "-c"}
        (disabled if flag == "--disable" else entries).append(value)
    return disabled, entries


def expected_settings(home):
    """The TOML configuration of the client: one provider, the host's, read through the run FIFO."""
    return {
        "model_provider": "step",
        "model_providers": {
            "step": {
                "name": "step",
                "base_url": "http://host.fixture:21345/v1",
                "auth": {
                    "command": "/usr/bin/head",
                    "args": ["-n", "1", str(home / "run.fifo")],
                    "refresh_interval_ms": 0,
                },
                "wire_api": "responses",
                "requires_openai_auth": False,
                "supports_websockets": False,
                "request_max_retries": 0,
                "stream_max_retries": 0,
                # As long as the host can wait: LONGEST_TIMER_MS of packages/contracts/src/timers.ts.
                "stream_idle_timeout_ms": 2**31 - 1,
            }
        },
        "approval_policy": "never",
        "mcp_servers": {},
        "agents": {"enabled": False},
        "tools": {"experimental_request_user_input": {"enabled": False}},
        "sandbox_workspace_write": {
            "exclude_tmpdir_env_var": True,
            "exclude_slash_tmp": True,
            "network_access": True,
        },
        "analytics": {"enabled": False},
        "feedback": {"enabled": False},
        "web_search": "disabled",
        "check_for_update_on_startup": False,
        "model_instructions_file": str(home / "instructions.md"),
        "model_reasoning_effort": "high",
    }


# Each case of the construction, and the refusal it expects; None: the guest builds.
CASES = {
    "normal": None,
    "failed turn": None,
    "no terminal": None,
    "missing thread": None,
    "missing settings": None,
    "uid": "guest uid",
    "gid": "guest uid",
    "groups": "guest uid",
    "digest": "client digest",
    "version": "client version",
    "scheme": "guest proxy",
    "authority": "guest proxy",
    "username": "guest proxy",
    "password": "guest proxy",
    "reserved link": "reserved symlink",
    "missing evidence": "reserved path missing",
}

# The egress proxy each case gives the guest, other than the gateway's.
PROXIES = {
    "scheme": "https://gateway.fixture",
    "authority": "http://other.fixture",
    "username": "http://fixture@gateway.fixture",
    "password": "http://:fixture@gateway.fixture",
}

# The real factory of temporary folders: a case patches the guest's, which is this module's too.
MAKE_TEMP = tempfile.TemporaryDirectory


def construction(guest):
    cases = [("build", kind, expected) for kind, expected in CASES.items()]
    cases += [("review", kind, None) for kind in ("normal", "failed turn", "no terminal", "duplicate terminal")]
    cases += [("review", kind, "review thread identity") for kind in ("missing thread", "duplicate thread", "invalid thread", "blank thread")]
    for role, kind, expected in cases:
        with MAKE_TEMP() as folder, ExitStack() as mocks:
            # Resolved: the guest compares its work tree with Path.cwd(), which resolves a linked temporary folder.
            case = SimpleNamespace(
                role=role,
                kind=kind,
                expected=expected,
                root=Path(folder).resolve(),
                proxy=PROXIES.get(kind, "http://gateway.fixture"),
            )
            construct(guest, case, mocks)


def construct(guest, case, mocks):
    """One case: the guest built in a fresh work tree, with doubles of its identity, spec, version and client."""
    case.work = case.root / "work"
    case.work.mkdir()
    guest.KIT = case.root / "kit"
    guest.CLIENT = case.root / "fixture-native"
    guest.CLIENT.write_bytes(b"fixture")
    spec = construction_spec(case.kind)
    if case.role == "review":
        spec["schema"] = '{"type":"object"}'
    reserve_paths(guest, case.work, case.kind)
    doubles = SimpleNamespace(version=enter_doubles(guest, case, spec, mocks))
    doubles.process = mocks.enter_context(patch.object(guest.subprocess, "Popen"))
    doubles.client = client_double(case.kind)
    doubles.process.side_effect = spawn_double(guest, case, doubles.client)
    with chdir(case.work), redirect_stdout(io.StringIO()) as output:
        if case.expected:
            refusal(case.expected, lambda: guest.build(case.role))
            if case.role == "review" and case.expected == "review thread identity":
                assert doubles.process.call_count == 1
            else:
                doubles.process.assert_not_called()
            return
        guest.build(case.role)
        assert_built(case, doubles, output)


def construction_spec(kind):
    spec = dict(
        digest=hashlib.sha256(b"fixture").hexdigest(),
        version="fixture 1",
        gateway="gateway.fixture",
        host="host.fixture",
        port=21345,
        token="fixture-run-only",
        brief="write a fixture",
        systemPrompt="trusted",
        model="fixture-model",
        effort="high",
    )
    if kind == "digest":
        spec["digest"] = "different"
    return spec


def reserve_paths(guest, work, kind):
    """The reserved paths of the guest in the work tree, but those the case leaves out or links."""
    for path in guest.RESERVED:
        if kind == "missing settings" and path in guest.BOUND_EMPTY:
            continue
        if kind == "missing evidence" and path == "steps":
            continue
        if kind == "reserved link" and path == ".git":
            (work / path).symlink_to(work / "other")
        else:
            (work / path).mkdir()


def enter_doubles(guest, case, spec, mocks):
    """The guest's environment, identity, spec and temporary folders as the case sets them; the double of its version."""
    kind = case.kind
    mocks.enter_context(patch.dict(os.environ, {"HTTP_PROXY": case.proxy}, clear=True))
    mocks.enter_context(
        patch.object(os, "getuid", return_value=0 if kind == "uid" else 65534)
    )
    mocks.enter_context(
        patch.object(os, "getgid", return_value=0 if kind == "gid" else 65534)
    )
    mocks.enter_context(
        patch.object(os, "getgroups", return_value=[7] if kind == "groups" else [])
    )
    mocks.enter_context(patch.object(guest, "read", return_value=spec))
    mocks.enter_context(
        patch.object(
            guest.tempfile,
            "TemporaryDirectory",
            side_effect=lambda dir: MAKE_TEMP(dir=case.root),
        )
    )
    return mocks.enter_context(
        patch.object(
            guest.subprocess,
            "check_output",
            return_value=b"other\n" if kind == "version" else b"fixture 1\n",
        )
    )


def client_double(kind):
    """The native client: its exit code and the events it writes, as the case has its turn end."""
    client = MagicMock()
    client.wait.return_value = 9 if kind == "failed turn" else 0
    events = [
        {
            "type": "item.completed",
            "item": {"type": "agent_message", "text": "reply"},
        },
        {
            "type": "item.started",
            "item": {"type": "agent_message", "text": "early"},
        },
        {
            "type": "item.completed",
            "item": {"type": "tool", "text": "tool data"},
        },
        {"type": "turn.completed"},
    ]
    if kind == "no terminal":
        events.pop()
    elif kind == "duplicate terminal":
        events.append({"type": "turn.completed"})
    if kind != "missing thread":
        thread = {"type": "thread.started", "thread_id": 3 if kind == "invalid thread" else "" if kind == "blank thread" else "fixture-thread"}
        events.insert(0, thread)
        if kind == "duplicate thread":
            events.insert(0, thread)
    if kind == "failed turn":
        events.append({"type": "turn.failed"})
    client.stdout = [json.dumps(event).encode() for event in events]
    return client


def spawn_double(guest, case, client):
    """The double of Popen: it checks how the guest starts its client, then hands it the client double."""

    def spawn(command, **options):
        # The keywords the guest must give, no other: those of the signature of the double.
        assert sorted(options) == ["cwd", "env", "stderr", "stdin", "stdout"]
        assert_launch(guest, case, command, options)
        handle = MagicMock()
        handle.__enter__.return_value = client
        return handle

    return spawn


def assert_launch(guest, case, command, options):
    """The client starts in the work tree, its token only in the FIFO, behind the case's proxy, under its mounts."""
    env = options["env"]
    assert options["cwd"] == case.work and command[-2:] == ["--", "-"]
    assert "fixture-run-only" not in repr((command, env))
    home = Path(env["HOME"])
    assert_run_fifo(home)
    assert (
        env["HTTP_PROXY"]
        == env["HTTPS_PROXY"]
        == env["http_proxy"]
        == env["https_proxy"]
        == case.proxy
    )
    assert (home / "instructions.md").read_text() == "trusted"
    assert all(isinstance(arg, str) for arg in command)
    assert_mounts(guest, command, case.work, home, case.role)
    native_options(guest, command, case.work, home, case.role)
    assert (options["stdin"], options["stdout"], options["stderr"]) == (
        guest.subprocess.PIPE,
        guest.subprocess.PIPE,
        guest.subprocess.DEVNULL,
    )


def assert_run_fifo(home):
    """The run token is in a FIFO of the owner alone, read once."""
    fifo = home / "run.fifo"
    assert fifo.is_fifo() and fifo.stat().st_mode & 0o777 == 0o600
    with fifo.open("rb", buffering=0) as reader:
        assert reader.readline() == b"fixture-run-only\n"


def assert_mounts(guest, command, work, home, role):
    """Every reserved path, the root and the instructions are bound read-only."""
    mounts = [
        tuple(command[i + 1 : i + 3])
        for i, word in enumerate(command)
        if word == "--ro-bind"
    ]
    for name in guest.RESERVED:
        assert str(work / name) in [dest for _, dest in mounts]
    writable = [tuple(command[i+1:i+3]) for i, word in enumerate(command) if word == "--bind"]
    assert (str(work), str(work)) in (mounts if role == "review" else writable)
    if role == "review":
        assert (str(work), str(work)) not in writable
        assert (str(home / "review.schema.json"), str(home / "review.schema.json")) in mounts
        assert json.loads((home / "review.schema.json").read_text()) == {"type": "object"}
    else:
        assert (str(home / "review.schema.json"), str(home / "review.schema.json")) not in mounts
        assert not (home / "review.schema.json").exists()
    assert ("/", "/") in mounts and (
        str(home / "instructions.md"),
        str(home / "instructions.md"),
    ) in mounts


def assert_built(case, doubles, output):
    """One version read, one client started, the brief written and closed, the result of the turn emitted."""
    client = doubles.client
    assert doubles.version.call_count == doubles.process.call_count == 1
    client.stdin.write.assert_called_once_with(b"write a fixture")
    client.stdin.close.assert_called_once_with()
    assert json.loads(output.getvalue()) == {
        "kind": "result",
        "guest": {
            "exitCode": client.wait.return_value,
            "completed": case.kind not in ("failed turn", "no terminal", "duplicate terminal"),
            "version": "fixture 1",
            "uid": 65534,
            "report": "reply",
            **({"threadId": "fixture-thread"} if case.role == "review" else {}),
        },
    }




def roles(guest):
    assert guest.role_policy("build") == ("--bind", "workspace-write")
    assert guest.role_policy("review") == ("--ro-bind", "read-only")
    refusal("guest role", lambda: guest.role_policy("other"))


SUITES = {"read": framing, "install": installation, "build": construction, "role_policy": roles}


def module(tree):
    guest = ModuleType("fixture_guest")
    # Ignore the command-line dispatch. The native scenarios invoke both real modes.
    definitions = ast.Module(
        body=[node for node in tree.body if not isinstance(node, ast.If)],
        type_ignores=[],
    )
    exec(compile(definitions, str(SOURCE), "exec"), guest.__dict__)
    return guest


def main():
    tree = ast.parse(SOURCE.read_text())
    for suite in SUITES.values():
        suite(module(tree))
    if sys.argv[1:] == ["--mutate-guards"]:
        killed = guard_mutations(tree)
        killed += option_mutations(tree)
        print(f"{killed} guest guard and option mutations detected")


def detected(run, survivor):
    """1 when `run` fails on a mutant; a mutant it passes survives, and is named."""
    try:
        run()
    except Exception:
        return 1
    raise AssertionError(survivor)


def guard_mutations(tree):
    """Each operand of each condition of the guarded guest functions, forced false then true, fails its suite."""
    killed = 0
    for fun in tree.body:
        if isinstance(fun, ast.FunctionDef) and fun.name in SUITES:
            for condition in [
                node for node in ast.walk(fun) if isinstance(node, ast.If)
            ]:
                killed += condition_mutations(tree, fun.name, condition)
    return killed


def condition_mutations(tree, name, condition):
    killed = 0
    test = condition.test
    operands = test.values if isinstance(test, ast.BoolOp) else [test]
    for index, operand in enumerate(list(operands)):
        for forced in (False, True):
            replacement = ast.copy_location(ast.Constant(forced), operand)
            operands[index] = replacement
            if not isinstance(test, ast.BoolOp):
                condition.test = replacement
            try:
                killed += detected(
                    lambda: SUITES[name](module(tree)),
                    f"survived at line {operand.lineno}, condition {index} = {forced}",
                )
            finally:
                operands[index] = operand
                condition.test = test
    return killed


def option_mutations(tree):
    """Each string of the loops that set the client's features and settings, altered, fails the construction."""
    # These loops control plugin execution, account access, and where Codex sends its requests.
    build = next(
        n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "build"
    )
    killed = 0
    for loop in ast.walk(build):
        if (
            isinstance(loop, ast.For)
            and isinstance(loop.target, ast.Name)
            and loop.target.id in ("feature", "setting")
        ):
            killed += loop_mutations(tree, loop)
    return killed


def loop_mutations(tree, loop):
    killed = 0
    for literal in ast.walk(loop):
        if not isinstance(literal, ast.Constant) or not isinstance(literal.value, str):
            continue
        original = literal.value
        literal.value += "_mutated"
        try:
            killed += detected(
                lambda: construction(module(tree)),
                f"survived native option at line {literal.lineno}",
            )
        finally:
            literal.value = original
    return killed


if __name__ == "__main__":
    main()
