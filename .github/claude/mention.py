#!/usr/bin/env python3
"""The owner mention of claude.yml (journal §248). Both jobs run only this run's default-branch files.

The model sees text and suggests literal edits. It chooses neither an API call nor a destination.
Before writing, reconstruct the recipient from GitHub and compare the bound request, including the
head. No checkout of proposed files; createCommitOnBranch checks the head again atomically.

A job that GitHub left without an answer says it (silence.py) and starts again. What it did before stays, the commit or
the comment whose answer was lost too: it is found again, and nothing is written twice (journal §445).
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import sys
import tempfile
from urllib.parse import quote

HERE = Path(__file__).resolve().parent
review = runpy.run_path(str(HERE.parent / "claude-review" / "publish.py"))
guard = runpy.run_path(str(HERE / "bot-guard.py"))
shared = review["shared"]
comment = review["guard"]
silence = shared.silence
SHA = review["SHA"]
PATH = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]*(?:/[A-Za-z0-9_][A-Za-z0-9_.-]*)*")
COMMIT = """mutation ($input: CreateCommitOnBranchInput!) {
  createCommitOnBranch(input: $input) { commit { oid } }
}"""


def require(condition):
    if not condition:
        raise ValueError("the owner request, target or proposal was refused")


def api(path, body=None, timeout=30):
    """Fixed endpoints and a JSON request on stdin. No branch, answer or file content as a command."""
    route = path if path == "graphql" else f"repos/{os.environ['GITHUB_REPOSITORY']}{path}"
    cmd = ["gh", "api", route]
    if body is not None:
        cmd.extend(["--input", "-"])
    with tempfile.TemporaryDirectory() as home:
        env = {
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            "GH_CONFIG_DIR": home,
            "GH_PROMPT_DISABLED": "1",
        }
        if "GH_TOKEN" in os.environ:
            env["GH_TOKEN"] = os.environ["GH_TOKEN"]
        given = json.dumps(body).encode() if body is not None else b""
        said = silence.answer_of(cmd, input=given, env=env, timeout=timeout)
    answer = json.loads(said.decode("utf-8", "replace"))
    # GraphQL gives its errors with the status 200, and can give a part of the data beside them.
    # source: https://spec.graphql.org/October2021/#sec-Errors
    errors = (answer.get("errors") or []) if path == "graphql" else []
    if any(silence.is_silent(None, str(error.get("message")), said=True) for error in errors):
        raise silence.Unanswered("gh")
    require(not errors)
    return answer


def on_main(call, base, sha, first):
    """Whether the run still answers for the default branch: when it starts, that branch is at its commit. Others are
    merged while a job that GitHub did not answer waits for its next attempt, and what the attempt before wrote stands on
    this commit: it then has to be one of the history of that branch, whose tip is this commit or is ahead of it.
    source: https://docs.github.com/en/rest/commits/commits#compare-two-commits"""
    branch = quote(base, safe="")
    if first:
        return call(f"/branches/{branch}")["commit"]["sha"] == sha
    return call(f"/compare/{sha}...{branch}?per_page=1")["status"] in ("identical", "ahead")


def resolve(env, event, call):
    """The same closed recipient and request before spending and before writing."""
    repo, sha = env["GITHUB_REPOSITORY"], env["GITHUB_SHA"]
    run = int(env["GITHUB_RUN_ID"])
    snapshot = event["repository"]
    live = call("")
    base = live["default_branch"]
    require(live["id"] == snapshot["id"] and live["full_name"] == snapshot["full_name"] == repo)
    require(base == snapshot["default_branch"] and env["GITHUB_REF"] == f"refs/heads/{base}")
    require(SHA.fullmatch(sha) and on_main(call, base, sha, env["GITHUB_RUN_ATTEMPT"] == "1"))

    original = event["issue"]
    number = int(original["number"])
    issue = call(f"/issues/{number}")
    require(issue["state"] == "open" and issue["id"] == original["id"] and issue["number"] == number)
    require(issue["title"] == original["title"] and issue["body"] == original["body"])
    if env["GITHUB_EVENT_NAME"] == "issue_comment":
        require(event["action"] == "created")
        request = event["comment"]
        current = call(f"/issues/comments/{int(request['id'])}")
        require(current["issue_url"] == issue["url"] and current["id"] == request["id"])
        text = current["body"]
    else:
        require(env["GITHUB_EVENT_NAME"] == "issues" and event["action"] in ("opened", "assigned"))
        request, current = original, issue
        text = issue["title"] + "\n" + (issue["body"] or "")
    require(int(env["GITHUB_ACTOR_ID"]) == live["owner"]["id"])
    require(current["user"]["id"] == request["user"]["id"] == live["owner"]["id"])
    require(request["author_association"] == current["author_association"] == "OWNER")
    require(current["body"] == request["body"] and "@claude" in text.lower())

    is_pr = "pull_request" in original
    require(is_pr == ("pull_request" in issue))
    if is_pr:
        pr = call(f"/pulls/{number}")
        require(pr["state"] == "open" and pr["base"]["ref"] == base)
        require(pr["base"]["repo"]["id"] == pr["head"]["repo"]["id"] == live["id"])
        branch, head = pr["head"]["ref"], pr["head"]["sha"]
        require(SHA.fullmatch(head) and PATH.fullmatch(branch) and not branch.startswith("refs/"))
        info = call(f"/branches/{quote(branch, safe='')}")
        require(info["name"] == branch and info["protected"] is False and info["commit"]["sha"] == head)
    else:
        branch, head = f"claude/issue-{number}-{run}", sha
    require(branch.casefold() != base.casefold())
    return {
        "repository": repo, "run": run, "event": current["id"], "issue": number, "base": sha,
        "pr": is_pr, "branch": branch, "head": head, "request": text,
        "context": {"title": original["title"], "body": original["body"]},
    }


def binding(target):
    return hashlib.sha256(json.dumps(target, sort_keys=True).encode()).hexdigest()


def prepare(env, target):
    out = Path("review-input")
    if target["pr"]:
        reader = runpy.run_path(str(HERE.parents[1] / "scripts" / "ci_review_input.py"))
        written = reader["write_input"](reader["gh_api"], {
            "GH_REPO": target["repository"], "PR": str(target["issue"]),
            "HEAD_SHA": target["head"], "HEAD_FILES": "1",
            "GITHUB_SERVER_URL": env["GITHUB_SERVER_URL"], "GH_TOKEN": env["GH_TOKEN"],
        }, out)
        # An answer approves nothing: the diff itself tells the model of a file that nobody reads.
        require(not written.refused and not written.differing)
    else:
        out.mkdir()
    with (out / "request.json").open("x", encoding="utf-8") as handle:
        json.dump(target, handle)
    with open(env["GITHUB_OUTPUT"], "a", encoding="utf-8") as handle:
        print(f"binding={binding(target)}", file=handle)


def unique(items):
    result = dict(items)
    require(len(items) == len(result))
    return result


def proposal(raw):
    data = json.loads(raw, object_pairs_hook=unique, parse_constant=shared._no_constant)
    shared.check(data, json.loads((HERE / "proposal.schema.json").read_text(encoding="utf-8")))
    require(comment.visible(data["answer"]).strip())
    for text in guard["strings"](data):
        text.encode("utf-8")
        require(all(ord(char) >= 32 or char in "\n\r\t" for char in text))
    paths = {}
    patterns = comment.credential_shapes()
    for change in data["changes"]:
        path = change["path"]
        require(PATH.fullmatch(path) and not path.endswith("."))
        require(change["before"] != change["after"])
        require(not any(pattern.search(comment.visible(change["after"])) for pattern in patterns))
        paths.setdefault(path, []).append((change["before"], change["after"]))
    require(len(paths) == len({path.casefold() for path in paths}))
    return data["answer"], paths


def edit(source, edits):
    """Match every original range once. Never feed an earlier replacement to a later match."""
    if source is None:
        require(len(edits) == 1 and edits[0][0] == "")
        return edits[0][1]
    matches = []
    for before, after in edits:
        start = source.find(before)
        require(before and start >= 0 and source.find(before, start + 1) == -1)
        matches.append((start, start + len(before), after))
    result, offset = "", 0
    for start, end, after in sorted(matches):
        require(start >= offset)
        result += source[offset:start] + after
        offset = end
    result += source[offset:]
    # A proposal may not silently remove a file.
    require(result and result != source)
    return result


def folder(call, read, tree_id):
    """The entries of one folder, read once. The whole tree in one answer is cut past 100,000 entries or 7 MB
    (docs.github.com/en/rest/git/trees), so only the folders of the proposed paths are read, whatever the repository."""
    if tree_id not in read:
        tree = call(f"/git/trees/{tree_id}")
        require(tree["sha"] == tree_id and tree["truncated"] is False)
        read[tree_id] = {item["path"].casefold(): item for item in tree["tree"]}
        require(len(read[tree_id]) == len(tree["tree"]))
    return read[tree_id]


def commit_of(call, head):
    commit = call(f"/git/commits/{head}")
    require(commit["sha"] == head and SHA.fullmatch(commit["tree"]["sha"]))
    return commit


def texts(call, commit, paths):
    """Each of these files at this commit, None for one that is not there. Never materialise proposed paths or run their
    contents."""
    folders = {}
    for path in paths:
        *parents, name = path.split("/")
        at = commit["tree"]["sha"]
        for parent in parents:
            directory = folder(call, folders, at)[parent.casefold()]
            require(directory["type"] == "tree" and directory["path"] == parent)
            at = directory["sha"]
        entry = folder(call, folders, at).get(name.casefold())
        text = None
        if entry is not None:
            require(entry["path"] == name and entry["type"] == "blob" and entry["mode"] == "100644")
            require(SHA.fullmatch(entry["sha"]))
            blob = call(f"/git/blobs/{entry['sha']}")
            require(blob["sha"] == entry["sha"] and blob["encoding"] == "base64")
            raw = base64.b64decode(blob["content"].replace("\n", ""), validate=True)
            require(len(raw) == entry["size"])
            text = raw.decode("utf-8")
        require(text is None or "\x00" not in text)
        yield path, text


def edited(call, head, paths):
    """Each proposed file as the proposal leaves it."""
    held = {path: edit(text, paths[path]) for path, text in texts(call, commit_of(call, head), paths)}
    require(not any("\x00" in text for text in held.values()))
    return held


def parent(call, oid, message):
    """The commit this one was made on, when it is alone and this one has this message; else None."""
    commit = commit_of(call, oid)
    above = [held["sha"] for held in commit["parents"]]
    return above[0] if commit["message"] == message and len(above) == 1 else None


def tip(call, branch):
    """The commit of this branch, None when there is no such branch. A longer name that begins so is one too.
    source: https://docs.github.com/en/rest/git/refs#list-matching-references"""
    found = call(f"/git/matching-refs/heads/{quote(branch)}")
    return next((ref["object"]["sha"] for ref in found if ref["ref"] == f"refs/heads/{branch}"), None)


def proposed(call, target, message, files):
    """The commit of the proposal, on the head of the target. `at` is where its branch is: nowhere, and it is made; at
    that head; or at the commit of an attempt before this one, which is not made twice. Its message is the word of
    whoever pushed it, and what its files hold is not. CommittableBranch accepts an unqualified branchName, not the REST
    ref used when creating a branch."""
    branch, head, at = target["branch"], target["head"], target["at"]
    if at not in (None, head):
        require(parent(call, at, message) == head and dict(texts(call, commit_of(call, at), files)) == files)
        return at
    if at is None:
        ref = f"refs/heads/{branch}"
        created = call("/git/refs", {"ref": ref, "sha": head})
        require(created["ref"] == ref and created["object"]["sha"] == head)
    additions = [
        {"path": path, "contents": base64.b64encode(text.encode()).decode("ascii")} for path, text in files.items()
    ]
    response = call("graphql", {"query": COMMIT, "variables": {"input": {
        "branch": {"repositoryNameWithOwner": target["repository"], "branchName": branch},
        "expectedHeadOid": head,
        "message": {"headline": message},
        "fileChanges": {"additions": additions},
    }}})
    oid = response["data"]["createCommitOnBranch"]["commit"]["oid"]
    require(SHA.fullmatch(oid) and oid != head)
    return oid


def checked(tool, payload):
    call = {"tool_name": tool, "tool_input": payload}
    require(guard["decide"](call) is None and comment.decide(call) is None)


def posts(text):
    """The comments that carry the text, once the guard of the comments let the whole of it through, so that no cut hides
    a credential, and once each guard let each comment through."""
    require(comment.decide({"tool_name": comment.TRACKING, "tool_input": {"body": text}}) is None)
    held = shared.comments(text, each=shared.mark())
    for body in held:
        checked(comment.TRACKING, {"body": body})
    return held


def thread(call, number):
    """The comments of the bot on this issue, or pull request, the oldest first."""
    held, page = [], 1
    while found := call(f"/issues/{number}/comments?per_page=100&page={page}"):
        held += [post["body"] for post in found if post["user"]["login"] == "github-actions[bot]"]
        page += 1
    return held


def publish(env, event, call):
    answer, paths = proposal(shared.answer(env))
    live, again = resolve(env, event, call), env["GITHUB_RUN_ATTEMPT"] != "1"
    number, branch, head = live["issue"], live["branch"], live["head"]
    message = f"Apply the owner request in #{number} (Claude bot, run {live['run']})"
    # Where the branch is. The head of a pull request can be the commit of an attempt before this one, which stands on
    # the head that was asked for; the branch of an issue is made here.
    at = head if live["pr"] else tip(call, branch) if again else None
    target = {**live, "head": again and live["pr"] and parent(call, head, message) or head}
    require(binding(target) == env["BINDING"])
    checked("mcp__github_file_ops__commit_files", {"message": message, "files": list(paths)})
    note = f"Branch: `{branch}`." if paths else "No files changed."
    body = (f"### Claude bot · owner request\n\nSource: `{target['head']}`. {note}\n\n"
            f"{review['span'](answer)}\n\nRun {target['run']}. This is not a review.")
    posts(answer)
    posts(body)
    # Prepare the whole proposal before creating anything, including for an issue.
    files = edited(call, target["head"], paths) if paths else {}

    # Check every mutable input again after reading files and before the first write.
    require(resolve(env, event, call) == live)
    if paths:
        body += f"\n\nCommit: `{proposed(call, {**target, 'at': at}, message, files)}`."
    written = posts(body)
    for part in written[shared.taken(written, thread(call, number) if again else []) :]:
        call(f"/issues/{number}/comments", {"body": part})


def main(mode, env, call=api):
    event = json.loads(Path(env["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))
    if mode == "prepare":
        prepare(env, resolve(env, event, call))
    elif mode == "publish":
        publish(env, event, call)
    else:
        raise ValueError("unknown mode")


if __name__ == "__main__":
    try:
        main(sys.argv[1], os.environ)
    except Exception as stopped:
        if getattr(stopped, "silent", False):
            print(silence.SILENCE)
        # Never print an API response, request, model field or proposed file.
        sys.exit("The owner request could not be processed. Check its target and proposal before rerunning.")
