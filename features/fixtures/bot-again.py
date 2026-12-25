"""The owner mention of claude.yml, when GitHub does not answer one of its writes and the job is started again.

  bot-again.py <pull request|issue> <what> <done|not done>   the answer to that write is lost, once
  bot-again.py <pull request|issue> <what it meets>          what stands on the branch when the job starts again
  bot-again.py <pull request|issue> <what main does>         before the job starts again

The forge is the one of bot-publication.py, and it keeps what it is given: the branches, the commits and the comments. It
refuses what GitHub refuses, a branch that exists and a head that moved. What a run leaves that lost an answer has to be
what a run without a loss leaves.
"""

import base64
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
from urllib.parse import parse_qs

HERE = Path(__file__).resolve().parent
bot = runpy.run_path(str(HERE / "bot-publication.py"))
Forge, NEW, SOURCE = bot["Forge"], bot["NEW"], bot["SOURCE"]
ANSWER = {"answer": "word " * 14_000, "changes": bot["PROPOSAL"]["changes"]}
SILENCE = "::notice title=No answer::GITHUB\n"
BOT, STRANGER = {"login": "github-actions[bot]"}, {"login": "someone"}
# What GitHub could name in the place of the commit it was to make: the head that was there, None, or no commit at all.
NO_COMMIT = {"the commit is the head it stands on": None, "the commit is main": "main"}
WRITES = {"the branch": "/git/refs", "the commit": "graphql", "a comment": "/issues/17/comments"}


def failed(message):
    return subprocess.CalledProcessError(1, "gh", stderr=f"gh: {message}".encode())


class Kept(Forge):
    """A forge that keeps what it is given. `lost`: the write whose answer does not come, once; `done`: whether GitHub
    did it all the same."""

    def __init__(self, pr, lost=None, done=False):
        super().__init__(pr)
        self.pr, self.lost, self.done = pr, lost, done
        # GitHub gives every branch whose name begins with the one that is asked for.
        self.refs = {**({self.branch: self.head} if pr else {}), f"{self.branch}5": "8" * 40}
        # A comment of the bot that no run marked, and of another account enough to fill a page, or one.
        others = [{"user": STRANGER, "body": "Thanks."}] * (1 if pr else 110)
        self.comments = [{"user": BOT, "body": "An earlier answer."}, *others]
        self.earlier = len(self.comments)
        self.main = [self.env["GITHUB_SHA"]]

    def write(self, path, body):
        lost = path == self.lost
        if lost:
            self.lost = None
        if not lost or self.done:
            data = self.keep(path, body)
        if lost:
            raise failed("Bad Gateway (HTTP 502)")
        return data

    def keep(self, path, body):
        if path == "/git/refs" and self.branch in self.refs:
            raise failed("Reference already exists (HTTP 422)")
        if path == "graphql" and self.refs.get(self.branch) != body["variables"]["input"]["expectedHeadOid"]:
            return b'{"data":{"createCommitOnBranch":null},"errors":[{"message":"Expected branch to point to another"}]}'
        data = super().write(path, body)
        if path == "/git/refs":
            self.refs[self.branch] = body["sha"]
        elif path == "graphql":
            value = body["variables"]["input"]
            files = {held["path"]: base64.b64decode(held["contents"]) for held in value["fileChanges"]["additions"]}
            self.commit(NEW, value["message"]["headline"], [value["expectedHeadOid"]], files)
        else:
            self.comments.append({"user": BOT, "body": body["body"]})
        return data

    def commit(self, sha, message, parents, files):
        """The branch moves to a commit that holds these files of docs/, and no other."""
        def object_of(data):
            return hashlib.sha1(data).hexdigest()

        entries = []
        for path, held in files.items():
            folder, name = path.split("/")
            assert folder == "docs"
            blob = object_of(held)
            entries.append({"path": name, "type": "blob", "mode": "100644", "sha": blob, "size": len(held)})
            self.routes[f"/git/blobs/{blob}"] = {
                "sha": blob, "encoding": "base64", "content": base64.b64encode(held).decode()}
        docs, tree = object_of(json.dumps(entries).encode()), object_of(sha.encode())
        self.routes[f"/git/trees/{docs}"] = {"sha": docs, "truncated": False, "tree": entries}
        self.routes[f"/git/trees/{tree}"] = {
            "sha": tree, "truncated": False, "tree": [{"path": "docs", "type": "tree", "sha": docs}]}
        self.routes[f"/git/commits/{sha}"] = {
            "sha": sha, "message": message, "parents": [{"sha": held} for held in parents], "tree": {"sha": tree}}
        self.refs[self.branch] = sha
        if self.pr:
            self.routes["/pulls/17"]["head"]["sha"] = sha
            self.routes["/branches/feature%2Fdocs"]["commit"]["sha"] = sha

    def move(self, main):
        """The default branch is at the last of these commits, each on the one before it."""
        self.main = main
        self.routes["/branches/main"]["commit"]["sha"] = main[-1]

    def read(self, path):
        place, _, query = path.partition("?")
        if place.startswith("/compare/"):
            base, _, head = place.removeprefix("/compare/").partition("...")
            assert (head, query) == ("main", "per_page=1"), path
            status = "identical" if base == self.main[-1] else "ahead" if base in self.main else "diverged"
            return json.dumps({"status": status}).encode()
        if place == "/issues/17/comments":
            asked = parse_qs(query, strict_parsing=True)
            assert set(asked) == {"per_page", "page"} and asked["per_page"] == ["100"], path
            start = 100 * (int(asked["page"][0]) - 1)
            return json.dumps(self.comments[start : start + 100]).encode()
        if place.startswith("/git/matching-refs/"):
            assert query == "", path
            named = place.removeprefix("/git/matching-refs/")
            found = {f"refs/heads/{name}": sha for name, sha in self.refs.items()}
            return json.dumps([
                {"ref": ref, "object": {"sha": sha}} for ref, sha in found.items() if ref.startswith(f"refs/{named}")
            ]).encode()
        return super().read(path)

    def attempt(self, number):
        """What the job wrote, and whether it ended well."""
        said = io.StringIO()
        self.env["GITHUB_RUN_ATTEMPT"] = str(number)
        try:
            with contextlib.redirect_stdout(said):
                self.invoke("publish")
        except SystemExit as stopped:
            assert stopped.code, stopped
            return said.getvalue(), False
        return said.getvalue(), True

    def left(self):
        return self.refs, self.comments, self.routes


def started(*how):
    """A forge on which the owner asked, with the answer of the session, in a folder of its own."""
    os.chdir(tempfile.mkdtemp(dir=WORK))
    forge = Kept(*how)
    forge.start()
    forge.env["ANSWER"] = "answer.json"
    Path("answer.json").write_text(json.dumps(ANSWER))
    return forge


def lost(pr, what, done):
    whole = started(pr)
    assert whole.attempt(1) == ("", True)
    first = whole.earlier
    assert len(whole.comments) == first + 3, "the answer is not in three comments"
    if what == "the last comment":
        cut = started(pr)
        assert cut.attempt(1) == ("", True)
        cut.comments.pop() if not done else None
    else:
        cut = started(pr, WRITES[what], done)
        assert cut.attempt(1) == (SILENCE, False)
        # Another account copies what the bot was to say, its mark too.
        if what == "a comment" and not done:
            copied = {"user": STRANGER, "body": whole.comments[first]["body"]}
            cut.comments.append(copied)
            whole.comments.insert(first, copied)
    assert cut.attempt(2) == ("", True)
    assert cut.left() == whole.left()
    # And a third one finds nothing to do.
    assert cut.attempt(3) == ("", True) and cut.left() == whole.left()


def moved(pr, what):
    """The answer about the commit was lost, and the default branch is not where it was when the job starts again."""
    whole, cut = started(pr), started(pr, "graphql", True)
    assert whole.attempt(1) == ("", True) and cut.attempt(1) == (SILENCE, False)
    follows = {"has another commit": True, "no longer has the commit of the run": False}[what]
    for forge in (whole, cut):
        forge.move([*(forge.main if follows else []), "7" * 40])
    before = json.dumps(cut.left())
    assert cut.attempt(2) == ("", follows)
    if follows:
        assert cut.left() == whole.left()
    else:
        assert json.dumps(cut.left()) == before, "the bot wrote for a commit that main does not have"


def met(pr, what):
    """The answer about the commit was lost, and something else is on the branch, or on the thread."""
    forge = started(pr, "graphql", what != "the head that was asked for")
    assert forge.attempt(1) == (SILENCE, False)
    message = forge.routes.get(f"/git/commits/{NEW}", {}).get("message")
    text = SOURCE.replace("two", "deux").encode()
    if what == "the commit of somebody else on it":
        forge.commit("9" * 40, "Another change", [NEW], {"docs/note.md": text})
    elif what == "another text under the same message":
        forge.commit("9" * 40, message, [forge.head], {"docs/note.md": b"another\n"})
    elif what == "a merge under the same message":
        forge.commit("9" * 40, message, [forge.head, "8" * 40], {"docs/note.md": text})
    elif what == "the same change on another head":
        forge.commit("9" * 40, message, ["8" * 40], {"docs/note.md": text})
    else:
        raise ValueError(what)
    before = json.dumps(forge.left())
    assert forge.attempt(2) == ("", False)
    assert json.dumps(forge.left()) == before, "the bot wrote on what it did not make"


def refused(pr, message, said):
    """GitHub answers the commit with an error."""
    forge = started(pr)
    keep = forge.keep

    def answer(path, body):
        if path != "graphql":
            return keep(path, body)
        if message.endswith(")"):
            raise failed(message)
        if message in NO_COMMIT:
            named = NO_COMMIT[message] or forge.head
            return json.dumps({"data": {"createCommitOnBranch": {"commit": {"oid": named}}}}).encode()
        return json.dumps({"data": {"createCommitOnBranch": None}, "errors": [{"message": message}]}).encode()

    forge.keep = answer
    assert forge.attempt(1) == (said, False)
    assert len(forge.comments) == forge.earlier, "the bot told of a commit that is not there"


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as WORK:
        previous = Path.cwd()
        try:
            where, kind, what, *rest = sys.argv[1:]
            pr = {"pull request": True, "issue": False}[where]
            if kind == "loses":
                lost(pr, what, {"done": True, "not done": False}[rest[0]])
            elif kind == "meets":
                met(pr, what)
            elif kind == "main":
                moved(pr, what)
            else:
                refused(pr, what, {"silence": SILENCE, "refusal": ""}[rest[0]])
            print("as expected")
        finally:
            os.chdir(previous)
