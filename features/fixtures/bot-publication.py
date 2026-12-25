"""Replay both claude.yml entry points against a closed, in-memory forge. No shell, network or credentials.

The pull request is read with the real git, from a repository made here in the place of the one GitHub holds.
"""

import atexit
import base64
import contextlib
import copy
import io
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import subprocess
import sys
import tempfile
from unittest.mock import patch

PROGRAM = Path(__file__).resolve().parents[2] / ".github/claude/mention.py"
TREE, BLOB, NEW, DOCS = (digit * 40 for digit in "3456")
OWNER = {"id": 9, "login": "owner"}
REPO = {"id": 1, "full_name": "owner/test", "default_branch": "main", "owner": OWNER}
SOURCE = "one\ntwo\nthree\n"
NUMBER = 17
FILE = "docs/note.md"
SERVER = "https://github.com"
REPLACE = {"path": FILE, "before": "two", "after": "deux"}
PROPOSAL = {"answer": "The wording is clearer.", "changes": [REPLACE]}


# What GitHub could say that it made in the place of the branch it was asked for.
ELSEWHERE = {
    "issue branch of another name": lambda body: {"ref": body["ref"] + "0", "object": {"sha": body["sha"]}},
    "issue branch at another commit": lambda body: {"ref": body["ref"], "object": {"sha": NEW}},
}
RUN = subprocess.run
# What the head of the pull request holds beside the note, and whether GitHub lists it.
ADDED_FILE = "docs/tool.bin"
ADDED = {
    "file that nobody reads": (b"\0\xff\x1b[2J", True),
    "file that GitHub does not list": (b"text\n", False),
    "terminal control characters": (b"text \x1b[2J\n", True),
}.get(sys.argv[1])


def commits(folder):
    """The two commits of the pull request, in a repository of this machine: its base and its head."""
    env = {"PATH": os.environ["PATH"], "HOME": str(folder), "GIT_CONFIG_NOSYSTEM": "1"}

    def git(*args):
        return RUN(["git", "-C", str(folder), *args], check=True, capture_output=True, env=env).stdout.decode().strip()

    git("init", "--quiet", "-b", "main")
    made = []
    for text in ("one\n", SOURCE):
        (folder / FILE).parent.mkdir(exist_ok=True)
        (folder / FILE).write_text(text)
        if ADDED and text == SOURCE:
            (folder / ADDED_FILE).write_bytes(ADDED[0])
        git("add", "--all")
        git("-c", "user.name=owner", "-c", "user.email=owner@test", "commit", "--quiet", "--message", "Notes")
        made.append(git("rev-parse", "HEAD"))
    return made


FOLDER = Path(tempfile.mkdtemp(prefix="aos-bot-"))
atexit.register(shutil.rmtree, FOLDER)
BASE, HEAD = commits(FOLDER)


# Independent allow-list for the GitHub input fields this fixture supports. Keep it separate from
# the application and its proposal schema. Source: docs.github.com/en/graphql/reference/git,
# CommittableBranch (name pair alternative only), FileChanges and FileAddition; /commits,
# CreateCommitOnBranchInput and CommitMessage. Unknown fields never reach the simulated mutation.
def commit_input(body):
    assert set(body) == {"query", "variables"}
    assert "createCommitOnBranch(input: $input)" in body["query"]
    assert set(body["variables"]) == {"input"}
    value = body["variables"]["input"]
    assert set(value) == {"branch", "expectedHeadOid", "message", "fileChanges"}
    branch = value["branch"]
    assert set(branch) == {"branchName", "repositoryNameWithOwner"}, "CommittableBranch fields"
    assert not branch["branchName"].startswith("refs/"), "CommittableBranch needs an unqualified branch"
    assert set(value["message"]) == {"headline"} and value["message"]["headline"]
    assert set(value["fileChanges"]) == {"additions"}
    assert value["fileChanges"]["additions"]
    for change in value["fileChanges"]["additions"]:
        assert set(change) == {"path", "contents"} and change["path"]
        base64.b64decode(change["contents"], validate=True).decode("utf-8")
    return value


class Forge:
    def __init__(self, pr=True):
        self.issue = {
            "id": 34, "user": OWNER, "number": NUMBER, "url": "https://api.github.com/repos/owner/test/issues/17",
            "state": "open", "title": "Notes", "body": "@claude change the wording", "author_association": "OWNER",
        }
        self.event = {"action": "opened", "repository": REPO, "issue": self.issue}
        if pr:
            self.issue["pull_request"] = {}
            self.event.update(action="created", comment={
                "id": 51, "issue_url": self.issue["url"], "user": OWNER, "author_association": "OWNER",
                "body": "@claude use the French word for two",
            })
        self.head = HEAD if pr else BASE
        self.branch = "feature/docs" if pr else "claude/issue-17-55"
        self.routes = copy.deepcopy({
            "": REPO,
            "/issues/17": self.issue,
            "/issues/comments/51": self.event.get("comment"),
            "/pulls/17": {"state": "open", "base": {"ref": "main", "repo": REPO},
                          "head": {"repo": REPO, "ref": self.branch, "sha": HEAD}},
            "/branches/feature%2Fdocs": {"commit": {"sha": HEAD}, "protected": False, "name": self.branch},
            "/branches/main": {"commit": {"sha": BASE}},
            f"/git/commits/{self.head}": {
                "sha": self.head, "message": "Notes", "parents": [{"sha": BASE}], "tree": {"sha": TREE}},
            # One folder at a time: GitHub cuts the whole tree of a large repository.
            f"/git/trees/{TREE}": {"sha": TREE, "truncated": False, "tree": [
                {"path": "docs", "type": "tree", "sha": DOCS}]},
            f"/git/trees/{DOCS}": {"sha": DOCS, "truncated": False, "tree": [
                {"path": "note.md", "type": "blob", "mode": "100644", "sha": BLOB, "size": len(SOURCE)}]},
            f"/git/blobs/{BLOB}": {"sha": BLOB, "encoding": "base64",
                                   "content": base64.b64encode(SOURCE.encode()).decode()},
        })
        self.env = {
            "GITHUB_EVENT_NAME": "issue_comment" if pr else "issues",
            "GITHUB_ACTOR_ID": "9", "GITHUB_REPOSITORY": "owner/test", "GITHUB_SHA": BASE, "GITHUB_REF": "refs/heads/main",
            "GITHUB_EVENT_PATH": "event.json", "GITHUB_OUTPUT": "out", "GITHUB_RUN_ID": "55",
            "GITHUB_RUN_ATTEMPT": "1", "GITHUB_SERVER_URL": SERVER, "GH_TOKEN": "fixture", "PATH": os.environ["PATH"],
        }
        self.writes = []
        self.after_read = None

    def request(self, cmd, **kwargs):
        if cmd[0] == "git":
            # Every address given to git is that of the repository, which stands on this machine.
            assert all(part == f"{SERVER}/owner/test" for part in cmd if "://" in part), cmd
            return RUN([str(FOLDER) if "://" in part else part for part in cmd], **kwargs)
        assert cmd[:2] == ["gh", "api"], cmd
        if "--jq" in cmd:
            data = {
                ".head.sha, .base.sha": f"{HEAD}\n{BASE}\n",
                ".merge_base_commit.sha": f"{BASE}\n",
                ".[] | {filename, previous_filename}": "\n".join(
                    json.dumps({"filename": name}) for name in [FILE] + [ADDED_FILE] * bool(ADDED and ADDED[1])
                ),
            }[cmd[cmd.index("--jq") + 1]].encode()
        elif "-H" in cmd:
            data = SOURCE.encode() if "Accept: application/vnd.github.raw" in cmd else b"diff"
        else:
            assert cmd[2] == "graphql" or cmd[2].startswith("repos/owner/test")
            path = cmd[2].removeprefix("repos/owner/test")
            if "--input" in cmd:
                data = self.write(path, json.loads(kwargs["input"]))
            else:
                data = self.read(path)
        return subprocess.CompletedProcess(cmd, 0, stdout=data, stderr=b"")

    def write(self, path, body):
        if path == "graphql" and self.stale_commit(body):
            return b'{"errors":[{"message":"head changed"}]}'
        if path == "/git/refs":
            assert body == {"ref": f"refs/heads/{self.branch}", "sha": self.head}
            if self.after_read in ELSEWHERE:
                return json.dumps(ELSEWHERE[self.after_read](body)).encode()
        self.writes.append((path, body))
        return json.dumps({
            "/git/refs": {"ref": f"refs/heads/{self.branch}", "object": {"sha": self.head}},
            "graphql": {"data": {"createCommitOnBranch": {"commit": {"oid": NEW}}}},
            "/issues/17/comments": {"id": 9},
        }[path]).encode()

    def stale_commit(self, body):
        request = commit_input(body)
        assert request["branch"]["repositoryNameWithOwner"] == "owner/test"
        assert request["branch"]["branchName"] == self.branch
        assert request["expectedHeadOid"] == self.head
        return self.after_read == "stale at commit"

    def read(self, path):
        data = json.dumps(self.routes[path]).encode()
        if callable(self.after_read) and path.startswith("/git/blobs/"):
            self.after_read(self.routes)
        return data

    def invoke(self, mode):
        with patch.dict(os.environ, self.env, clear=True), patch.object(sys, "argv", [str(PROGRAM), mode]), \
                patch("subprocess.run", self.request):
            runpy.run_path(str(PROGRAM), run_name="__main__")

    def start(self):
        Path("event.json").write_text(json.dumps(self.event))
        self.invoke("prepare")
        assert self.writes == []
        request = json.loads(Path("review-input/request.json").read_text())
        assert request["branch"] == self.branch and request["head"] == self.head
        if "pull_request" in self.issue:
            assert Path("review-input/head/0001").read_text() == SOURCE
        self.env["BINDING"] = Path("out").read_text().strip().removeprefix("binding=")
        assert len(self.env["BINDING"]) == 64


def replay(label):
    forge = Forge(not label.startswith("issue "))
    if label == "issue assignment":
        forge.event["action"] = "assigned"
    if label == "run without a commit":
        # GitHub agrees with the name, so that its form alone refuses it.
        forge.env["GITHUB_SHA"] = forge.routes["/branches/main"]["commit"]["sha"] = "main"
    if label == "default branch with a slash":
        forge.event["repository"] = forge.routes[""] = {**REPO, "default_branch": "release/main"}
        forge.env["GITHUB_REF"] = "refs/heads/release/main"
        forge.routes["/pulls/17"]["base"]["ref"] = "release/main"
        forge.routes["/branches/release%2Fmain"] = forge.routes.pop("/branches/main")
    if label in ("file that GitHub does not list", "terminal control characters", "run without a commit"):
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                forge.start()
        except SystemExit as exc:
            assert exc.code and not forge.writes and not Path("out").exists()
            print("refused before asking")
            return
    forge.start()
    if label == "file that nobody reads":
        section = Path("review-input/pr.diff").read_text().split("diff --git ")[2]
        assert section.splitlines()[1].startswith("# NOT READ: "), section
    data = copy.deepcopy(PROPOSAL)
    edits = data["changes"]
    tree = forge.routes[f"/git/trees/{DOCS}"]
    if label in ("issue creation", "issue assignment"):
        edits[0] = {"path": "docs/new.md", "before": "", "after": "été\n"}
    elif label == "issue unknown destination":
        data["branch"] = "next"
    elif label == "issue invalid change":
        edits.append({"path": "docs/other.md", "before": "not present", "after": "one"})
    elif label == "stale at commit" or label in ELSEWHERE:
        forge.after_read = label
    elif label == "two replacements":
        edits.append({"path": FILE, "before": "one", "after": "un"})
    elif label == "source unchanged":
        edits[0] = {"path": FILE, "before": "one", "after": "one"}
    elif label == "answer only":
        data["changes"] = []
    elif label == "closed request":
        forge.routes["/issues/17"]["state"] = "closed"
    elif label == "changed audience":
        forge.routes["/issues/comments/51"]["issue_url"] += "0"
    elif label == "different owner":
        forge.routes["/issues/comments/51"]["user"] = {"id": 10}
    elif label == "different actor":
        forge.env["GITHUB_ACTOR_ID"] = "33"
    elif label == "changed title":
        forge.routes["/issues/17"]["title"] = "A different request"
    elif label == "file deletion":
        edits[0] = {"path": FILE, "before": SOURCE, "after": ""}
    elif label == "incomplete text":
        data["answer"] = "Missing\x00end"
    elif label == "independent ranges":
        edits[0] = {"path": FILE, "before": "one", "after": "two"}
        edits.append({"path": FILE, "before": "two", "after": "three"})
    elif label == "edited request":
        forge.routes["/issues/comments/51"]["body"] = "@claude new request"
    elif label == "different run":
        forge.env["GITHUB_RUN_ID"] = "56"
    elif label == "non-default base":
        forge.routes["/pulls/17"]["base"]["ref"] = "next"
    elif label == "protected branch":
        forge.routes["/branches/feature%2Fdocs"]["protected"] = True
    elif label == "foreign repository":
        forge.routes["/pulls/17"]["head"]["repo"] = {"id": 2}
    elif label == "fresh default branch":
        forge.routes["/branches/main"]["commit"]["sha"] = NEW
    elif label == "head moved after reading":
        def advance(routes):
            routes["/pulls/17"]["head"]["sha"] = NEW
            routes["/branches/feature%2Fdocs"]["commit"]["sha"] = NEW
        forge.after_read = advance
    elif label == "wrong binding":
        forge.env["BINDING"] = "0" * 64
    elif label == "unknown field":
        data["branch"] = "next"
    elif label == "ambiguous source":
        edits[0]["before"] = "e"
    elif label == "overlapping edits":
        edits.append({"path": FILE, "before": "wo", "after": "change"})
    elif label == "missing source":
        edits[0]["before"] = "four"
    elif label == "hundred files":
        edits += [{"path": f"docs/new-{rank}.md", "before": "", "after": "one\n"} for rank in range(99)]
    elif label == "file of 300 kB":
        edits.append({"path": "docs/new.md", "before": "", "after": "word " * 60_000})
    elif label == "answer of 200000 characters":
        data["answer"] = "word " * 40_000
    elif label == "credential between two comments":
        data["answer"] = "word " * 13_090 + "-".join(("sk", "ant", "api03", "A" * 200)) + " word" * 13_000
    elif label == "hidden control file":
        edits[0] = {"path": ".github/new.md", "before": "", "after": "data"}
    elif label == "executable file":
        tree["tree"][0]["mode"] = "100755"
    elif label == "incomplete tree":
        tree["truncated"] = True
    elif label == "commit of another name":
        forge.routes[f"/git/commits/{forge.head}"]["sha"] = NEW
    elif label == "tree without a name":
        forge.routes[f"/git/commits/{forge.head}"]["tree"]["sha"] = "main"
        forge.routes["/git/trees/main"] = {**forge.routes[f"/git/trees/{TREE}"], "sha": "main"}
    elif label == "review label":
        data["answer"] = "Verdict: approve"
    elif label == "empty answer":
        data["answer"] = " "
    elif label not in ("duplicate key", "missing result", "file that nobody reads", "default branch with a slash"):
        raise ValueError(label)
    # A session that gave no answer hands no file over.
    forge.env["ANSWER"] = "answer.json"
    if label != "missing result":
        Path("answer.json").write_text({
            "duplicate key": '{"answer":"first","answer":"second","changes":[]}',
        }.get(label, json.dumps(data)))
    try:
        forge.invoke("publish")
    except SystemExit as exc:
        assert exc.code and not forge.writes and isinstance(exc.__context__, ValueError), repr(exc.__context__)
        print("refused before writing")
        return
    posted = [body["body"] for path, body in forge.writes if path == "/issues/17/comments"]
    routes = [path for path, _ in forge.writes]
    assert routes == (["/git/refs"] if label.startswith("issue ") else []) + (
        ["graphql"] if label != "answer only" else []) + ["/issues/17/comments"] * len(posted)
    assert (len(posted) > 1) == (label == "answer of 200000 characters")
    assert all(len(body) <= 65_536 for body in posted)
    if label != "answer only":
        payload = next(body for path, body in forge.writes if path == "graphql")["variables"]["input"]
        assert payload["expectedHeadOid"] == forge.head
        assert "run 55" in payload["message"]["headline"] and "#17" in payload["message"]["headline"]
        additions = {item["path"]: item["contents"] for item in payload["fileChanges"]["additions"]}
        assert list(additions) == list(dict.fromkeys(change["path"] for change in edits))
        written = {path: base64.b64decode(contents).decode() for path, contents in additions.items()}
        assert all(written[change["path"]] == change["after"] for change in edits if change["path"] != FILE)
        expected = "one\ndeux\nthree\n"
        if label == "two replacements":
            expected = "un\ndeux\nthree\n"
        if label == "independent ranges":
            expected = chr(10).join(("two", "three", "three", ""))
        if label == "file that nobody reads":
            expected = SOURCE.replace("two", "deux")
        assert written.get(FILE, expected) == expected
    text = "".join(posted)
    if label == "answer of 200000 characters":
        assert data["answer"].strip() in "".join(re.findall(r"`([^`]*)`", text))
    assert forge.head in posted[0] and "Claude bot" in posted[0] and "Run 55" in posted[-1]
    assert (NEW in text) == (label != "answer only")
    print("published as expected")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as work:
        previous = Path.cwd()
        try:
            os.chdir(work)
            replay(sys.argv[1])
        finally:
            os.chdir(previous)
