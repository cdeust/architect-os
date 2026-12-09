#!/usr/bin/env python3
"""Resolve a request to the @claude bot, then publish what the model proposed, without running any of it.

Two modes, two jobs of .github/workflows/claude.yml (journal §192, after Spec's scripts/ci-mention/request.py):

- `resolve`, in the job `prepare`, with the job's read-only token: the branch and the commit the request targets
  (the head of a pull request of this repository, or a new branch for an issue), and the earlier comments of the
  owner, for the model step (.github/claude/prepare.py).
- `publish`, in the job `publish`, which runs no model and checks out no code of the request: it first asks the guard
  of the comments of claude[bot] (.github/claude-review/comment-guard.py, tool `claude_mention_answer`) about the
  reply; refused, the job fails with the fixed reason of the guard, before any token of the app exists, and nothing
  is pushed nor posted. Otherwise it exchanges the identity token of the run for a token of the Claude app, applies
  the patch to a bare object store, pushes one commit to the target branch, opens a draft pull request for an issue,
  posts the reply with the marker of the publication, and revokes the token.

The marker `<!-- claude-mention-run <run id> -->` ends every comment this publisher posts. The merge resolver of
pipeline-after-merge.yml never reads a verdict in a comment that holds it: the bot posts as claude[bot], the account
whose verdict decides a merge. Only the standard library, and git.
"""

from __future__ import annotations

import base64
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
    subprocess.run(["git", "check-ref-format", "--branch", branch], check=True, stdout=subprocess.DEVNULL)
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


def git_environment(token: str, scratch: str) -> dict[str, str]:
    """git with no configuration of the machine, the token as a header read from the environment, a fixed identity."""
    header = base64.b64encode(f"x-access-token:{token}".encode()).decode()
    return {
        "PATH": "/usr/bin:/bin",
        "HOME": scratch,
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_TERMINAL_PROMPT": "0",
        "GIT_CONFIG_COUNT": "2",
        "GIT_CONFIG_KEY_0": "http.https://github.com/.extraheader",
        "GIT_CONFIG_VALUE_0": f"AUTHORIZATION: basic {header}",
        "GIT_CONFIG_KEY_1": "core.hooksPath",
        "GIT_CONFIG_VALUE_1": os.devnull,
        "GIT_AUTHOR_NAME": "Claude",
        "GIT_COMMITTER_NAME": "Claude",
        "GIT_AUTHOR_EMAIL": "claude[bot]@users.noreply.github.com",
        "GIT_COMMITTER_EMAIL": "claude[bot]@users.noreply.github.com",
    }


def push(repository: str, token: str, candidate: Target, revision: str, patch: bytes, stamp: str, scratch: Path) -> None:
    """One commit of the patch on the revision, pushed to the target branch, from a bare object store only."""
    with tempfile.TemporaryDirectory(dir=scratch) as store:
        env = {**git_environment(token, store), "GIT_AUTHOR_DATE": stamp, "GIT_COMMITTER_DATE": stamp}

        def git(*args: str, data: bytes | None = None) -> str:
            return subprocess.run(
                ["git", "--git-dir", store, *args], env=env, check=True, capture_output=True, input=data
            ).stdout.decode().strip()

        url = f"https://github.com/{repository}.git"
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
        push(repository, token, candidate, revision, patch, stamp, scratch)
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
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))
    repository = os.environ["GITHUB_REPOSITORY"]
    scratch = Path(os.environ["RUNNER_TEMP"])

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
    sys.exit(main(sys.argv[1]))
