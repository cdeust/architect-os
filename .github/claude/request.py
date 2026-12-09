#!/usr/bin/env python3
"""Resolve a request to the @claude bot, record what the model changed, then publish it, without running any of it.

Three modes, two jobs of .github/workflows/claude.yml (journal §192, after Spec's scripts/ci-mention/request.py):

- `resolve`, in the job `prepare`, with the job's read-only token: the branch and the commit the request targets
  (the head of a pull request of this repository, or a new branch for an issue), and the earlier comments of the
  owner, for the model step (.github/claude/prepare.py).
- `record`, in the job `prepare`, after the session and with no token: the patch of what the session changed in its
  checkout, against the commit of the request, written for the publisher. Its git is given a store and an index made
  here after the session ended; of the git directory of the request (moved away before the session) only the objects
  are read, as an alternate, so no configuration, hook, attributes file or link of that directory is followed.
- `publish`, in the job `publish`, which runs no model and checks out no code of the request: it first asks the guard
  of the comments of claude[bot] (.github/claude-review/comment-guard.py, tool `claude_mention_answer`) about the
  reply; refused, the job fails with the fixed reason of the guard, before any token of the app exists, and nothing
  is pushed nor posted. Otherwise it exchanges the identity token of the run for a token of the Claude app, applies
  the patch to a bare object store, pushes one commit to the target branch, opens a draft pull request for an issue,
  posts the reply with the marker of the publication, and revokes the token.

The marker `<!-- claude-mention-run <run id> -->` ends every comment this publisher posts. The merge resolver of
pipeline-after-merge.yml never reads a verdict in a comment that holds it: the bot posts as claude[bot], the account
whose verdict decides a merge.

Every git of this script is the closed git of the host: what precedes its subcommand and its environment come from
packages/sandbox/git-closed.json, read by the one Python reader of that file, the guard of the checkout
(tools/test-gate/with-tree-lock.py, `closed_git`), which the workflow checks out with the files of the bot. No git here
reads a configuration of the machine nor runs a hook, a filter or a file monitor; what a call adds for itself (its
store, the header of the token, the identity of the commit) is added by its caller and may not be named by the file.
Only the standard library, and git.
"""

from __future__ import annotations

import base64
import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

GUARD = "claude_mention_answer"
# The root of the checkout of the files of the bot (`control`), which holds this directory, the guard of the comments,
# the descriptive file of the closed git and its Python reader.
CONTROL = Path(__file__).resolve().parents[2]
CLOSED_GIT_READER = CONTROL / "tools/test-gate/with-tree-lock.py"
THREAD_COMMENTS = 50
SHA = re.compile(r"[0-9a-f]{40}")


def marker(run_id: str) -> str:
    """The line that ends every comment of this publisher; pipeline-after-merge.yml reads no verdict in such a comment."""
    return f"<!-- claude-mention-run {int(run_id)} -->"


def request(url: str, token: str, method: str = "GET", data: object = None) -> object:
    body = None if data is None else json.dumps(data).encode()
    req = Request(
        url,
        body,
        {"Authorization": f"Bearer {token}", "Content-Type": "application/json", "Accept": "application/vnd.github+json"},
        method=method,
    )
    with urlopen(req, timeout=30) as response:
        raw = response.read()
        return json.loads(raw) if raw else None


@contextmanager
def installation_token():
    """A token of the Claude app for this repository, revoked when the publication ends.

    The exchange the pinned action makes (anthropics/claude-code-action at 4411a9e9, src/github/token.ts): the identity
    token of the run, audience `claude-code-github-action`, posted to Anthropic, which answers with a token of the app
    once it has checked that the workflow is the default branch's. Kept in this process.
    """
    url = os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"]
    url += ("&" if "?" in url else "?") + urlencode({"audience": "claude-code-github-action"})
    oidc = request(url, os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"])["value"]
    result = request(
        "https://api.anthropic.com/api/github/github-app-token-exchange",
        oidc,
        "POST",
        {"permissions": {"contents": "write", "issues": "write", "pull_requests": "write"}},
    )
    token = result.get("token") or result["app_token"]
    print(f"::add-mask::{token}", flush=True)
    try:
        yield token
    finally:
        request("https://api.github.com/installation/token", token, "DELETE")


class ClosedGitRefused(Exception):
    """The closed git could not be read, or names a variable a call of this script sets: no git is started."""


CLOSED_GIT_REFUSED = "The closed git of the host (packages/sandbox/git-closed.json) could not be read: no git started."


def closed_git(own: dict[str, str] | None = None) -> tuple[list[str], dict[str, str]]:
    """The argv that precedes a subcommand and the whole environment of a git of this script: those of the file, as
    its reader gives them (the options, the variables that close the configuration of the machine, a fixed PATH and
    locale), and what the caller sets for itself. A variable of the caller that the file names too is refused, as the
    reader refuses its own: one place decides each."""
    own = own or {}
    try:
        spec = importlib.util.spec_from_file_location("with_tree_lock", CLOSED_GIT_READER)
        reader = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(reader)
        argv, environment = reader.closed_git()
    # Whatever stops the reading (no reader, no file, a file its rules refuse) starts no git.
    except Exception as unread:
        raise ClosedGitRefused(CLOSED_GIT_REFUSED) from unread
    if any(name in environment for name in own):
        raise ClosedGitRefused(CLOSED_GIT_REFUSED)
    return list(argv), {**environment, **own}


@dataclass(frozen=True)
class Target:
    branch: str
    revision: str
    base: str
    pull_request: bool


def target(event: dict, repository: str, sha: str, run: str, get) -> Target:
    """The branch and the commit the request targets; a ValueError for any request the bot does not serve."""
    owner = event["repository"]["owner"]["login"]
    issue = event["issue"]
    if (
        event["repository"]["full_name"] != repository
        or event["sender"]["login"] != owner
        or issue["user"]["login"] != owner
        or issue["state"] != "open"
    ):
        raise ValueError("the request is no longer eligible")
    number = int(issue["number"])
    base = event["repository"]["default_branch"]
    if issue.get("pull_request"):
        pr = get(f"pulls/{number}")
        # A deleted fork leaves head.repo null: refused, not a crash.
        if (
            pr["state"] != "open"
            or (pr["head"].get("repo") or {}).get("full_name") != repository
            or (pr["base"].get("repo") or {}).get("full_name") != repository
            or pr["head"]["ref"] in (base, pr["base"]["repo"]["default_branch"])
        ):
            raise ValueError("publication requires an open pull request from a branch of this repository")
        branch, sha = pr["head"]["ref"], pr["head"]["sha"]
    else:
        branch = f"claude/issue-{number}-{int(run)}"
    if branch == base or branch.startswith("refs/"):
        raise ValueError("publication requires a branch other than the default one")
    if not SHA.fullmatch(sha):
        raise ValueError("invalid target revision")
    argv, environment = closed_git()
    subprocess.run(
        [*argv, "check-ref-format", "--branch", branch], env=environment, check=True, stdout=subprocess.DEVNULL
    )
    return Target(branch, sha, base, bool(issue.get("pull_request")))


def owner_thread(event: dict, api) -> list:
    """The owner's comments posted before the request and not edited since, oldest first; none for an issue event."""
    trigger = event.get("comment")
    if not trigger:
        return []
    owner = event["repository"]["owner"]["login"]
    comments, page = [], 1
    while True:
        rows = api(f"issues/{int(event['issue']['number'])}/comments?per_page=100&page={page}")
        comments += [
            {"created_at": row["created_at"], "body": row.get("body") or ""}
            for row in rows
            if (row.get("user") or {}).get("login") == owner
            and int(row["id"]) < int(trigger["id"])
            and (row.get("updated_at") or row["created_at"]) <= trigger["created_at"]
        ]
        if len(rows) < 100:
            return comments[-THREAD_COMMENTS:]
        page += 1


GUARD_UNREADABLE = "The guard could not read this call."
GUARD_UNEXPECTED = "The guard answered something other than silence or a refusal: the reply is refused."


def guard_refusal(guard: Path, answer: str) -> str | None:
    """The fixed reason the guard of the comments gives for the reply, or None when it lets it through.

    A closed list of one: the guard that ends with 0 and writes nothing lets the reply through. Its refusal, the object
    comment-guard.py writes whole (a `deny` and its reason, text), gives its reason; every other output (another
    decision, another shape, text that is not JSON, bytes that are not UTF-8) and a guard that cannot be started refuse
    with a reason written here. Nothing is raised: the publisher asks for no token of the app after any of them.
    """
    call = json.dumps({"tool_name": GUARD, "tool_input": {"body": answer}}).encode()
    try:
        run = subprocess.run(
            [sys.executable, "-I", str(guard)], input=call, capture_output=True, env={"PATH": "/usr/bin:/bin"}
        )
    except OSError:
        return GUARD_UNREADABLE
    if run.returncode != 0:
        return GUARD_UNREADABLE
    if run.stdout.strip() == b"":
        return None
    try:
        answered = json.loads(run.stdout.decode("utf-8"))
    except (ValueError, RecursionError):
        return GUARD_UNEXPECTED
    decision = answered.get("hookSpecificOutput") if isinstance(answered, dict) else None
    if isinstance(decision, dict) and decision.get("permissionDecision") == "deny":
        reason = decision.get("permissionDecisionReason")
        if isinstance(reason, str) and reason.strip():
            return reason
    return GUARD_UNEXPECTED


ATTRIBUTES = b".gitattributes"
GITLINK = b"160000"


def nested_repository(workspace: Path) -> bool:
    """Whether the checkout holds a `.git` below its root, of any kind, links not followed: a repository git would
    enter. The one at the root is not read: the git of the record is told its store and its work tree."""
    return any(
        ".git" in (*directories, *files)
        for at, directories, files in os.walk(workspace, followlinks=False)
        if Path(at) != workspace
    )


def unrecordable(listed: bytes) -> str | None:
    """Why a revision cannot be recorded against, from its `ls-tree -r -z` (`<mode> <type> <object>`, a tab, the path,
    NUL), or None: it records a nested repository, or holds an attributes file, which the record does not read."""
    for entry in filter(None, listed.split(b"\0")):
        described, name = entry.split(b"\t", 1)
        if described.startswith(GITLINK):
            return "the revision holds a nested repository"
        if name.rsplit(b"/", 1)[-1] == ATTRIBUTES:
            return "the revision holds an attributes file: its edits cannot be recorded as they are"
    return None


def record(revision: str, workspace: Path, objects: Path, scratch: Path) -> bytes:
    """The patch of what the session changed in its checkout, against the revision of the request.

    The store and the index are made here, in a directory that did not exist while the session ran; the objects of the
    request are read as an alternate, and nothing else of its git directory is. The closed git reads the attributes of
    the empty tree: the bytes of the checkout are recorded as they are. A revision that holds an attributes file is
    therefore refused (the checkout may have converted its files, and every one of them would come out changed). So is
    a nested repository, recorded in the revision or left in the checkout, before any call that would enter it: it
    would be recorded as a link to a commit nobody has."""
    if nested_repository(workspace):
        raise ValueError("the checkout holds a nested repository")
    with tempfile.TemporaryDirectory(dir=scratch) as store:
        argv, environment = closed_git({"GIT_ALTERNATE_OBJECT_DIRECTORIES": str(objects)})

        def git(*args: str) -> bytes:
            return subprocess.run(
                [*argv, "--git-dir", store, "--work-tree", str(workspace), *args],
                env=environment,
                check=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
            ).stdout

        git("init", "--quiet")
        refused = unrecordable(git("ls-tree", "-r", "-z", revision))
        if refused is not None:
            raise ValueError(refused)
        git("read-tree", revision)
        git("add", "--all")
        return git(
            "diff", "--cached", "--binary", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all", revision
        )


def push(url: str, token: str, candidate: Target, revision: str, patch: bytes, stamp: str, scratch: Path) -> None:
    """One commit of the patch on the revision, pushed to the target branch, from a bare object store only."""
    header = base64.b64encode(f"x-access-token:{token}".encode()).decode()
    with tempfile.TemporaryDirectory(dir=scratch) as store:
        # What this call sets for itself, beside the closed git: a home that holds nothing (curl would read a .netrc
        # of the runner's), no prompt, the token as a header read from the environment, a fixed identity and date.
        argv, environment = closed_git(
            {
                "HOME": store,
                "GIT_TERMINAL_PROMPT": "0",
                "GIT_CONFIG_COUNT": "1",
                "GIT_CONFIG_KEY_0": "http.https://github.com/.extraheader",
                "GIT_CONFIG_VALUE_0": f"AUTHORIZATION: basic {header}",
                "GIT_AUTHOR_NAME": "Claude",
                "GIT_COMMITTER_NAME": "Claude",
                "GIT_AUTHOR_EMAIL": "claude[bot]@users.noreply.github.com",
                "GIT_COMMITTER_EMAIL": "claude[bot]@users.noreply.github.com",
                "GIT_AUTHOR_DATE": stamp,
                "GIT_COMMITTER_DATE": stamp,
            }
        )

        def git(*args: str, data: bytes | None = None) -> str:
            return subprocess.run(
                [*argv, "--git-dir", store, *args], env=environment, check=True, capture_output=True, input=data
            ).stdout.decode().strip()

        git("init", "--bare", "--quiet")
        git("fetch", "--no-tags", "--depth=1", "--recurse-submodules=no", url, revision)
        git("read-tree", revision)
        git("apply", "--cached", "--binary", "--whitespace=nowarn", "-", data=patch)
        tree = git("write-tree")
        commit = git("commit-tree", tree, "-p", revision, "-m", "Apply the changes the owner asked of Claude")
        if candidate.revision not in {revision, commit}:
            raise ValueError("the target advanced during preparation")
        git("push", "--recurse-submodules=no", url, f"{commit}:refs/heads/{candidate.branch}")


def comment(api, number: int, body: str) -> None:
    """Posts the body once: a run already published (a rerun of the job) posts nothing."""
    end = body.rsplit("\n", 1)[-1]
    path = f"issues/{number}/comments"
    page = 1
    while True:
        rows = api(f"{path}?per_page=100&page={page}")
        if any(
            (row.get("user") or {}).get("login") == "claude[bot]" and (row.get("body") or "").endswith(end)
            for row in rows
        ):
            return
        if len(rows) < 100:
            break
        page += 1
    api(path, "POST", {"body": body})


def reply(scratch: Path) -> str:
    return (scratch / "proposal/answer.md").read_text(encoding="utf-8").strip()


def publish(event: dict, repository: str, token: str, candidate: Target, api, scratch: Path) -> None:
    revision = os.environ["BASE_SHA"]
    if candidate.branch != os.environ["EXPECTED_BRANCH"] or not SHA.fullmatch(revision):
        raise ValueError("the target changed during preparation")
    number = int(event["issue"]["number"])
    if api(f"issues/{number}")["state"] != "open":
        raise ValueError("the request was closed during preparation")
    patch = (scratch / "proposal/change.patch").read_bytes()
    answer = reply(scratch)
    if patch:
        stamp = (event.get("comment") or event["issue"])["created_at"]
        push(f"https://github.com/{repository}.git", token, candidate, revision, patch, stamp, scratch)
        if not candidate.pull_request:
            query = urlencode(
                {"state": "all", "head": f"{repository.split('/')[0]}:{candidate.branch}", "base": candidate.base}
            )
            existing = api("pulls?" + query)
            pr = (
                existing[0]
                if existing
                else api(
                    "pulls",
                    "POST",
                    {
                        "head": candidate.branch,
                        "base": candidate.base,
                        "title": event["issue"]["title"],
                        "body": f"Requested in #{number}.",
                        "draft": True,
                    },
                )
            )
            answer += f"\n\nDraft pull request: {pr['html_url']}"
    elif candidate.revision != revision:
        raise ValueError("the target advanced during preparation")
    if answer:
        comment(api, number, answer + "\n\n" + marker(os.environ["GITHUB_RUN_ID"]))


def main(mode: str) -> int:
    scratch = Path(os.environ["RUNNER_TEMP"])
    if mode == "record":
        revision = os.environ["BASE_SHA"]
        if not SHA.fullmatch(revision):
            raise ValueError("invalid target revision")
        workspace = Path(os.environ["GITHUB_WORKSPACE"]) / "candidate"
        patch = record(revision, workspace, scratch / "request-index/objects", scratch)
        (scratch / "proposal/change.patch").write_bytes(patch)
        return 0
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))
    repository = os.environ["GITHUB_REPOSITORY"]

    def run(token: str) -> int:
        def api(path: str, method: str = "GET", body: object = None):
            return request(f"https://api.github.com/repos/{repository}/{path}", token, method, body)

        candidate = target(event, repository, os.environ["GITHUB_SHA"], os.environ["GITHUB_RUN_ID"], api)
        if mode == "publish":
            publish(event, repository, token, candidate, api, scratch)
            return 0
        (scratch / "owner-thread.json").write_text(json.dumps(owner_thread(event, api)), encoding="utf-8")
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            print(f"revision={candidate.revision}", file=output)
            print(f"branch={candidate.branch}", file=output)
        return 0

    if mode == "resolve":
        return run(os.environ["GH_TOKEN"])
    if mode == "publish":
        guard = Path(os.environ["GITHUB_WORKSPACE"]) / "control/.github/claude-review/comment-guard.py"
        reason = guard_refusal(guard, reply(scratch))
        if reason is not None:
            print(f"::error title=Reply of the @claude bot refused, nothing published::{reason}", flush=True)
            return 1
        with installation_token() as token:
            return run(token)
    raise ValueError(mode)


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1]))
    except ClosedGitRefused as refused:
        print(f"::error title=Git of the @claude bot refused::{refused}", flush=True)
        sys.exit(2)
