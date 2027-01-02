"""Produce the ARM64 Docker artifact from the exact sources checked out by the main job."""

import base64
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import subprocess
import tempfile
from threading import Timer
import urllib.request

SOURCES = ("arm64.json", "arm64.dockerfile", "install-kit.py", "app-server.py", "codex-guest.py", "delta.py", "portable.py")


def docker(*args):
    return subprocess.check_output(["docker", *args], stdin=subprocess.DEVNULL).decode().strip()


def build(context, source):
    digest = hashlib.sha256()
    for name in SOURCES:
        path = Path(__file__).parent / name
        if path.is_symlink() or not path.is_file():
            raise ValueError(name)
        data = path.read_bytes()
        (context / name).write_bytes(data)
        digest.update(data)
    kit = digest.hexdigest()
    pin = json.loads((context / "arm64.json").read_bytes())
    if not re.fullmatch(r"docker\.io/library/node@sha256:[0-9a-f]{64}", pin["image"]):
        raise ValueError("base image digest")
    if pin["architecture"] != "arm64" or not re.fullmatch(r"codex-\d+\.\d+\.\d+-linux-arm64\.tgz", pin["archive"]):
        raise ValueError("client platform")
    url = "https://registry.npmjs.org/@openai/codex/-/" + pin["archive"]
    with urllib.request.urlopen(url) as archive, (context / "client.tgz").open("xb") as target:
        shutil.copyfileobj(archive, target)
    # install-kit verifies the full archive before extraction, then the extracted client.
    tag = "aos-openai:arm64-" + source
    subprocess.run([
        "docker", "buildx", "build", "--platform", "linux/arm64", "--load", "--provenance=false",
        "--build-arg", "BASE=" + pin["image"],
        "--build-arg", "ARCHIVE_SHA512=" + pin["archiveSha512"],
        "--build-arg", "CLIENT_SHA256=" + pin["clientSha256"],
        "--label", "org.architect-os.kit=" + kit,
        "--label", "org.opencontainers.image.revision=" + source,
        "--tag", tag, "--file", str(context / "arm64.dockerfile"), str(context),
    ], check=True)
    image, = json.loads(docker("image", "inspect", tag))
    config = image["Config"]
    if (image["Os"] != "linux" or image["Architecture"] != "arm64"
            or not re.fullmatch("sha256:[0-9a-f]{64}", image["Id"])
            or config["User"] != "10001:10001" or config["WorkingDir"] != "/workspace"
            or config.get("Entrypoint") or config.get("Cmd") or config.get("Volumes")
            or config["Labels"]["org.architect-os.kit"] != kit
            or config["Labels"]["org.opencontainers.image.revision"] != source):
        raise ValueError("unexpected guest image")
    smoke_test(image["Id"], pin)
    return {"source": source, "imageId": image["Id"], "kitSha256": kit}


# Match bench/docker/native-codex.mjs. Only the Responses service is simulated.
TURN_SECONDS = 120
PATCH = b"native docker patch"
RESULT = "nested/result.txt"
VERDICT = {"verdict": "accept"}


def respond(wire, model, number, item):
    response = {"id": f"resp_fixture_{number}", "object": "response", "model": model}
    events = [
        {"type": "response.created", "response": {**response, "status": "in_progress"}},
        {"type": "response.output_item.done", "output_index": 0, "item": item},
        {"type": "response.completed", "response": {**response, "status": "completed", "output": [item],
         "usage": {"input_tokens": 5, "output_tokens": 3, "total_tokens": 8}}},
    ]
    sse = "".join("event: " + e["type"] + "\ndata: " + json.dumps(e) + "\n\n" for e in events)
    wire.send({"kind": "head", "status": 200, "headers": {"content-type": "text/event-stream"}})
    wire.send({"kind": "chunk", "body": base64.b64encode(sse.encode()).decode()})
    wire.send({"kind": "end"})


def native_turn(wire, role, pin, base):
    review = role == "review"
    model = "gpt-6.2-sol" if review else "gpt-6.3-astra"
    call = "docker-read" if review else "docker-write"
    spec = {
        "model": model, "effort": "medium", "version": pin["clientVersion"], "digest": pin["clientSha256"],
        "token": "offline-fixture-" + role, "baseSha256": base,
        "systemPrompt": "Offline fixture. Only the requested change.",
        "brief": "Return the fixture verdict only" if review else "Write result.txt with native docker patch.",
    }
    if review:
        spec["schema"] = json.dumps({"type": "object", "required": ["verdict"],
                                    "properties": {"verdict": {"const": "accept"}}, "additionalProperties": False})
    wire.send(spec)
    for number in (1, 2):
        frame = wire.receive()
        if frame["kind"] != "request" or frame["token"] != spec["token"]:
            raise ValueError("fixture request")
        request = json.loads(base64.b64decode(frame["body"], validate=True))
        groups = [g for i in request["input"] if i.get("type") == "additional_tools" for g in i["tools"]]
        offered = [(g["name"], [t["name"] for t in g["tools"]]) for g in groups]
        if request["model"] != model or request["store"] is not False or request["stream"] is not True or offered != [
            ("functions", ["exec", "wait", "send_message_to_user_async"]), ("clock", ["sleep"])
        ]:
            raise ValueError("unexpected client request")
        if number == 1:
            cmd = (
                "test \"$(cat nested/result.txt)\" = 'native docker patch' && test ! -w nested/result.txt "
                "&& printf 'review-readonly-ok'" if review else
                "mkdir -p nested && printf 'native docker patch' > nested/result.txt && printf 'build-write-ok'"
            )
            item = {"type": "function_call", "name": "exec_command", "call_id": call, "id": "fc_1",
                    "arguments": json.dumps({"cmd": cmd})}
        else:
            output, = [i["output"] for i in request["input"]
                       if i.get("type") == "function_call_output" and i["call_id"] == call]
            if ("review-readonly-ok" if review else "build-write-ok") not in output:
                raise ValueError("missing native tool witness")
            text = json.dumps(VERDICT, separators=(",", ":")) if review else "Done."
            item = {"type": "message", "role": "assistant", "id": "msg_1",
                    "content": [{"type": "output_text", "text": text, "annotations": []}]}
        respond(wire, model, number, item)
    result = wire.receive()
    guest = result["guest"]
    if (result["kind"] != "result" or guest["completed"] is not True or guest["exitCode"] != 0
            or guest["version"] != pin["clientVersion"] or guest["uid"] != 10001):
        raise ValueError("native turn failed")
    if review:
        if ("delta" in guest or not re.fullmatch(r"[A-Za-z0-9_-]{1,200}", guest["threadId"])
                or json.loads(guest["report"]) != VERDICT):
            raise ValueError("invalid review receipt")
    else:
        change = {"op": "write", "path": RESULT, "executable": False,
                  "content": base64.b64encode(PATCH).decode(), "sha256": hashlib.sha256(PATCH).hexdigest()}
        if guest["delta"] != {"base_sha256": base, "changes": [change]} or guest["report"] != "Done.":
            raise ValueError("invalid build receipt")


def probe(create, image, role, pin, entries):
    base = hashlib.sha256(json.dumps(sorted(entries), separators=(",", ":")).encode()).hexdigest()
    wire_type = runpy.run_path(str(Path(__file__).with_name("portable.py")))["Wire"]
    limit = runpy.run_path(str(Path(__file__).with_name("app-server.py")))["WIRE_LIMIT"]
    container = docker(*create, "--entrypoint", "/usr/bin/python3", image, "-I", "-B",
                       "/opt/aos-builder/portable.py", role, "10001", "10001")
    try:
        with subprocess.Popen(["docker", "start", "-ai", container], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE) as client:
            timer = Timer(TURN_SECONDS, client.kill)
            timer.start()
            try:
                wire = wire_type(client.stdout, client.stdin, limit)
                if role == "seed":
                    wire.send({"path": "sample", "content": "", "executable": False})
                    wire.send({"end": base})
                    if wire.receive() != {"kind": "seeded", "sha256": base}:
                        raise ValueError("seed receipt")
                else:
                    native_turn(wire, role, pin, base)
                client.stdin.close()
                if client.stdout.read(1) or client.wait() != 0:
                    raise ValueError("guest exit")
            finally:
                timer.cancel()
                if client.poll() is None:
                    client.kill()
    finally:
        docker("rm", "--force", container)


def smoke_test(image, pin):
    # Keep the fixture volume for Review. Recompute its base independently of the Build receipt.
    volume = docker("volume", "create", "--driver", "local")
    try:
        create = ["create", "-i", "--platform=linux/arm64", "--pull=never", "--network=none", "--read-only",
                  "--cap-drop=ALL", "--init=false", "--ipc=none", "--security-opt=no-new-privileges",
                  "--cgroupns=private", "--log-driver=none", "--user=10001:10001", "--workdir=/workspace",
                  "--pids-limit", str(pin["pidsLimit"]), "--memory", str(pin["memoryBytes"]),
                  "--memory-swap", str(pin["memoryBytes"]), "--cpus", str(pin["nanoCpus"] / 1e9),
                  "--tmpfs=/tmp:rw,nosuid,nodev,size=" + str(pin["tmpBytes"])]
        mount = "type=volume,source=" + volume + ",target=/workspace"
        entries = [["sample", "file", hashlib.sha256(b"").hexdigest(), False]]
        probe([*create, "--mount", mount], image, "seed", pin, entries)
        masks = ["--tmpfs=/workspace/" + path + ":ro,nosuid,nodev,noexec"
                 for path in (".git", ".claude", ".codex", "steps", "reflection")]
        probe([*create, *masks, "--mount", mount], image, "build", pin, entries)
        entries.append([RESULT, "file", hashlib.sha256(PATCH).hexdigest(), False])
        probe([*create, "--mount", mount + ",readonly"], image, "review", pin, entries)
        print("ARM64 offline fixture passed. Two native requests per role, zero model calls.")
    finally:
        docker("volume", "rm", volume)


def main():
    source = os.environ["GITHUB_SHA"]
    if source != subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip():
        raise ValueError("source revision")
    root = Path(os.environ["RUNNER_TEMP"])
    with tempfile.TemporaryDirectory(dir=root) as context:
        receipt = build(Path(context), source)
    out = root / "openai-image"
    out.mkdir(mode=0o700)
    archive = out / "image.tar"
    docker("image", "save", "--output", str(archive), receipt["imageId"])
    with archive.open("rb") as stream:
        receipt["archiveSha256"] = hashlib.file_digest(stream, "sha256").hexdigest()
    (out / "image.tar.sha256").write_text(receipt["archiveSha256"] + "  image.tar\n")
    record = json.dumps(receipt, indent=2) + "\n"
    (out / "receipt.json").write_text(record)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
        summary.write("### OpenAI Linux ARM64\n\n" + "".join("    " + line for line in record.splitlines(True)))


if __name__ == "__main__":
    main()
