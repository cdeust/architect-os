#!/usr/bin/env python3
"""A `gh api` that keeps a forge in one file: the issues, their comments, the releases, the runs and the jobs.

It stands beside a file `forge.json` (features/steps/oncall.ts) and answers the routes oncall.py asks for, in the shape
of docs.github.com/en/rest. A route it does not know, a field GitHub does not take or a page nobody asked for by its
size stops the script: nothing is answered by chance. The answer to the write that `lost` names does not come, once,
whether GitHub did it (`done`) or not."""

import base64
import json
import pathlib
import re
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
REPOSITORY = "repos/cdeust/architect-os"
BOT = {"id": 41898282, "login": "github-actions[bot]"}
forge = json.loads((HERE / "forge.json").read_text())
assert sys.argv[1] == "api"
route = sys.argv[2]
body = json.load(sys.stdin) if sys.argv[3:] == ["--input", "-"] else None


COMMIT, BLOB = "c" * 40, "b" * 40


def missing():
    sys.exit("gh: Not Found (HTTP 404)")


def page(items, query):
    found = re.fullmatch(r"(?:labels=incident&state=(?:open|closed)&)?per_page=100&page=([1-9][0-9]*)", query)
    assert found, query
    start = (int(found[1]) - 1) * 100
    return items[start : start + 100]


def now():
    forge["clock"] += 1
    return f"2026-12-24T10:{forge['clock'] // 60:02}:{forge['clock'] % 60:02}Z"


def write(path):
    forge["written"].append({"path": path, "body": body})
    if path == "graphql":
        value = body["variables"]["input"]
        assert set(value) == {"branch", "expectedHeadOid", "message", "fileChanges"}
        branch = value["branch"]["branchName"]
        if forge["branches"][branch] != value["expectedHeadOid"]:
            return {"data": {"createCommitOnBranch": None}, "errors": [{"message": "Expected branch to point to another"}]}
        forge["branches"][branch] = COMMIT
        [added] = value["fileChanges"]["additions"]
        forge["committed"] = {"message": value["message"]["headline"], "parents": [{"sha": value["expectedHeadOid"]}],
                              "path": added["path"], "contents": added["contents"]}
        return {"data": {"createCommitOnBranch": {"commit": {"oid": COMMIT}}}}
    if path == "/git/refs":
        branch = body["ref"].removeprefix("refs/heads/")
        if branch in forge["branches"]:
            sys.exit("gh: Reference already exists (HTTP 422)")
        forge["branches"][branch] = body["sha"]
        return {"ref": body["ref"], "object": {"sha": body["sha"]}}
    if path == "/labels":
        assert body["name"] not in forge["labels"]
        forge["labels"].append(body["name"])
        return body
    assert len(body["body"]) <= 65536
    # GitHub refuses one post, once: what a secondary limit of its API does.
    if forge.get("refuses") == 1 + sum(1 + len(issue["comments"]) for issue in forge["issues"]):
        sys.exit("gh: OSPREY (HTTP 403)")
    if path == "/issues":
        assert set(body) == {"title", "body", "labels", "assignees"} and set(body["labels"]) <= set(forge["labels"])
        issue = {**body, "number": 40 + len(forge["issues"]), "state": "open", "state_reason": None, "closed_by": None,
                 "user": BOT, "created_at": now(), "closed_at": None, "comments": []}
        issue["labels"] = [{"name": name} for name in body["labels"]]
        forge["issues"].append(issue)
        return issue
    number = int(re.fullmatch(r"/issues/([0-9]+)/comments", path)[1])
    issue = next(issue for issue in forge["issues"] if issue["number"] == number)
    issue["comments"].append({"id": 1000 + forge["clock"], "user": BOT, "created_at": now(), "body": body["body"]})
    return issue["comments"][-1]


def objects(kind, sha):
    """The commit of the branch, the folders of the file it holds, one in the other, and that file."""
    made = forge["committed"]
    *folders, name = made["path"].split("/")
    names = [f"{index}".rjust(40, "0") for index in range(len(folders) + 1)]
    if kind == "commits" and sha == COMMIT:
        return {"sha": sha, "message": made["message"], "parents": made["parents"], "tree": {"sha": names[0]}}
    if kind == "blobs" and sha == BLOB:
        return {"sha": sha, "encoding": "base64", "content": made["contents"]}
    assert kind == "trees", (kind, sha)
    at, size = names.index(sha), len(base64.b64decode(made["contents"]))
    entry = (
        {"path": folders[at], "type": "tree", "sha": names[at + 1]}
        if at < len(folders)
        else {"path": name, "type": "blob", "mode": "100644", "sha": BLOB, "size": size}
    )
    return {"sha": sha, "truncated": False, "tree": [entry]}


def read(path, query):
    if found := re.fullmatch(r"/git/matching-refs/heads/(.+)", path):
        held = [(name, sha) for name, sha in forge["branches"].items() if name.startswith(found[1])]
        return [{"ref": f"refs/heads/{name}", "object": {"sha": sha}} for name, sha in held]
    if found := re.fullmatch(r"/git/(commits|trees|blobs)/([0-9a-f]{40})", path):
        return objects(*found.groups())
    if path == "":
        return {"owner": {"id": 9, "login": "cdeust"}}
    if path == "/issues":
        labelled = [issue for issue in forge["issues"] if {"name": "incident"} in issue["labels"]]
        state = re.search(r"state=(open|closed)&", query)[1]
        return page([issue for issue in labelled if issue["state"] == state], query)
    if path == "/releases/latest":
        if forge["live"] == "no answer":
            sys.exit("gh: OSPREY (HTTP 502)")
        return {"tag_name": forge["live"]} if forge["live"] else missing()
    if path == "/labels/incident":
        return {"name": "incident"} if "incident" in forge["labels"] else missing()
    if found := re.fullmatch(r"/issues/([0-9]+)(/comments)?", path):
        issue = next((issue for issue in forge["issues"] if issue["number"] == int(found[1])), None) or missing()
        return page(issue["comments"], query) if found[2] else issue
    if path == "/actions/runs/900/attempts/1/jobs":
        return {"jobs": page(forge["trial"], query)}
    if re.fullmatch(r"/actions/(?:runs|jobs)/[0-9]+", path):
        forge["looked"].append(path)
        (HERE / "forge.json").write_text(json.dumps(forge))
        if path == "/actions/runs/500":
            sys.exit("gh: OSPREY (HTTP 500)")
        if path == "/actions/runs/888":
            time.sleep(600)
    if re.fullmatch(r"/actions/(?:runs|jobs)/[0-9]{19,}", path):
        sys.exit("gh: OSPREY (HTTP 422)")
    if found := re.fullmatch(r"/actions/runs/([0-9]+)", path):
        return {"id": int(found[1])} if int(found[1]) in forge["runs"] else missing()
    if found := re.fullmatch(r"/actions/jobs/([0-9]+)", path):
        return {"id": int(found[1]), "run_id": forge["jobs"][found[1]]} if found[1] in forge["jobs"] else missing()
    raise AssertionError(path)


if forge["down"]:
    sys.exit(f"gh: OSPREY (HTTP {forge['down']})")
path, _, query = route.removeprefix(REPOSITORY).partition("?")
lost = forge.pop("lost") if body is not None and forge.get("lost", {}).get("path") == path else None
if lost is None or lost["done"]:
    answer = read(path, query) if body is None else write(path)
(HERE / "forge.json").write_text(json.dumps(forge))
if lost is not None:
    sys.exit("gh: OSPREY (HTTP 502)")
print(json.dumps(answer))
