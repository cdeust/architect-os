#!/usr/bin/env python3
"""A `gh api` that keeps a forge in one file: the issues, their comments, the releases, the runs and the jobs.

It stands beside a file `forge.json` (features/steps/oncall.ts) and answers the routes oncall.py asks for, in the shape
of docs.github.com/en/rest. A route it does not know, a field GitHub does not take or a page nobody asked for by its
size stops the script: nothing is answered by chance."""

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
        assert value["branch"]["branchName"] in forge["branches"]
        return {"data": {"createCommitOnBranch": {"commit": {"oid": "c" * 40}}}}
    if path == "/git/refs":
        forge["branches"].append(body["ref"].removeprefix("refs/heads/"))
        return {"ref": body["ref"]}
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


def read(path, query):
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
    sys.exit("gh: OSPREY (HTTP 502)")
path, _, query = route.removeprefix(REPOSITORY).partition("?")
answer = read(path, query) if body is None else write(path)
(HERE / "forge.json").write_text(json.dumps(forge))
print(json.dumps(answer))
