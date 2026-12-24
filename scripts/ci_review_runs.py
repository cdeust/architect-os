#!/usr/bin/env python3
"""What a run of a Claude review is, and which pull request it reviewed: the one reader.

The reviews run on `workflow_run`, from the files of the default branch (docs/design/journal/201.md). Such a run
carries the default branch and its commit as `head_branch` and `head_sha`, whatever pull request it reviews, so
nothing GitHub files it under names the pull request. What binds it is its title: the workflow file of the default
branch writes it (`run-name`) from the head branch and the head commit of the request that started it, two values
GitHub gives in the event. A run counts as a review only when GitHub says four things of it that no pull request
writes: the path of its workflow file, the event `workflow_run`, the branch `main`, and that title.

The budget (ci_review_budget.py) and the retry (ci_run_awaited.py) import this file by its path; the resolver of
pipeline-after-merge.yml, a program in TypeScript (tools/workflow-programs), is held equal to it by a scenario
(features/descriptive/review-from-main.feature).

Sources: https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run
https://docs.github.com/en/rest/actions/artifacts#list-artifacts-for-a-repository
https://docs.github.com/en/rest/actions/workflow-runs#get-a-workflow-run
https://docs.github.com/en/rest/pulls/pulls#list-pull-requests
"""

from __future__ import annotations

import importlib.util
import json
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import quote

# Python runs the readers of this file with -I, which leaves no directory where `import` looks: what tells a refusal of
# GitHub from a silence is loaded by its path, with the reader of the proved decisions.
_spec = importlib.util.spec_from_file_location(
    "silence", Path(__file__).resolve().parents[1] / ".github" / "claude" / "silence.py"
)
assert _spec is not None and _spec.loader is not None
silence = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(silence)
decisions = silence.decisions

Record = dict[str, Any]
Gh = Callable[[list[str]], str]

# The default branch, whose files a `workflow_run` run takes and to which a reviewed pull request goes.
MAIN = "main"
EVENT = "workflow_run"
# What each review writes, by the name of its workflow file: the first words of its title, the job and the step
# that run the model, and what one model call is spent on (`once`). The scenario pins each against the workflow.
# `once` of claude-review.yml, `head`: one review of each head commit, so the head the resolver merges is always one
# that was reviewed, whatever the number of pushes before it. The owner's decision that lifts the cap of three reviews
# per pull request of ADR-1119: docs/design/journal/232.md.
# `once` of claude-security-review.yml, `pull`: one review per pull request, as the upstream action does; advisory,
# it gives no verdict, so no head waits for it.
REVIEWS: dict[str, Record] = {
    "claude-review.yml": {
        "title": "PR Review",
        "job": "Claude review",
        "step": "PR Review",
        "once": "head",
    },
    "claude-security-review.yml": {
        "title": "Claude security review",
        "job": "Claude security review",
        "step": "Security review",
        "once": "pull",
    },
}
# Who the repository trusts to start a model call by opening a pull request: the relation GitHub computes between the
# author and the repository (`author_association` of the pull request), which no text of the pull request writes.
# Anyone who can read a public repository can open a pull request from one of its branches; only these three are
# granted by the owner. Every other value (CONTRIBUTOR, FIRST_TIME_CONTRIBUTOR, FIRST_TIMER, MANNEQUIN, NONE, or a
# value GitHub adds later) starts no review: a maintainer opens the pull request from his own branch instead.
# source: https://docs.github.com/en/graphql/reference/enums#commentauthorassociation
# source: https://docs.github.com/en/rest/pulls/pulls#list-pull-requests
TRUSTED = frozenset({"OWNER", "MEMBER", "COLLABORATOR"})
# The delivery App of this repository, to whose pull requests GitHub gives the association NONE. Its key sits in the
# environment `delivery`, which jobs of the default branch alone enter: the App opens a pull request into main for the
# owner's dispatch (pull-request-delivery.yml) or for a hosted Build (build-delivery.yml). Three values GitHub gives of
# the author, so that neither an account nor another App under this name is taken for it (docs/design/journal/404.md).
# source: https://api.github.com/users/aos-livraison-cdeust%5Bbot%5D
DELIVERY_APP = {"login": "aos-livraison-cdeust[bot]", "id": 366754102, "type": "Bot"}
# The job of claude-review.yml that publishes, and the step of it that GitHub marks in success for each verdict.
VERDICT_JOB = "Claude review verdict"
VERDICT_STEPS = {"Verdict approve": "approve", "Verdict block": "block"}
SHA = re.compile(r"[0-9a-f]{40}")
# A branch name holds no space and no control character of ASCII, and any other one of Unicode it can hold
# (git check-ref-format), so the two values of a title are read back without doubt.
BOUND = re.compile(r"(?P<branch>[^\x00-\x20\x7f]+) (?P<head>[0-9a-f]{40})")
# source: GitHub REST per_page maximum.
PER_PAGE = 100
# source: operational bound on one `gh api` call, far above its usual second.
GH_TIMEOUT_SECONDS = 60


class RunsError(ValueError):
    """An answer of GitHub does not have the documented shape."""


def gh_api(args: list[str]) -> str:
    """The answer of GitHub. A byte of it that is no text hides no other (docs/design/journal/445.md)."""
    said = silence.answer_of(["gh", "api", *args], timeout=GH_TIMEOUT_SECONDS)
    return str(said, "utf-8", "replace")


def rows(text: str) -> list[Record]:
    # A title can hold U+2028 or U+0085. jq writes them as they are, and splitlines() would end a line there.
    found = [json.loads(line) for line in text.split("\n") if line.strip()]
    if any(not isinstance(row, dict) for row in found):
        raise RunsError("protocol")
    return found


def bound_to(file: str, title: Any) -> tuple[str, str] | None:
    """The head branch and the head commit a title of this review names, or None for any other title."""
    prefix = REVIEWS[file]["title"] + " "
    if not isinstance(title, str) or not title.startswith(prefix):
        return None
    match = BOUND.fullmatch(title[len(prefix) :])
    return (match["branch"], match["head"]) if match else None


def same_call(file: str, run: Record, branch: str, head: str) -> bool:
    """True when a run of this review spent the call that a request for this head of this branch would spend."""
    return bool(run["head"] == head if REVIEWS[file]["once"] == "head" else run["branch"] == branch)


def filed(file: str, of: str | int) -> str:
    """The name of the artifact a review leaves of what it was spent on: a head commit, or a pull request."""
    return f"{file.removesuffix('.yml')}-of-{of}"


def review_runs(gh: Gh, repo: str, file: str, of: str | int) -> list[Record]:
    """The runs of this review that the default branch's file spent on this head, or on this pull request.

    GitHub gives the runs of a workflow all together, those of every pull request, and the artifacts by their name:
    one answer, whatever the number of reviews of the repository (docs/design/journal/435.md). Any run can leave an
    artifact of that name. So the name says where to look, and what GitHub says of the run decides.
    """
    where = f"repos/{repo}/actions/artifacts?name={filed(file, of)}&per_page={PER_PAGE}"
    ids = {row.get("run") for row in rows(gh([where, "--paginate", "--jq", ".artifacts[] | {run: .workflow_run.id}"]))}
    if any(type(run_id) is not int for run_id in ids):
        raise RunsError("protocol")
    fields = "{id, status, conclusion, run_attempt, created_at, event, path, head_branch, display_title, "
    fields += "head_repository: .head_repository.full_name}"
    found = []
    for run_id in sorted(ids):
        for run in rows(gh([f"repos/{repo}/actions/runs/{run_id}", "--jq", fields])):
            if run.get("event") != EVENT or run.get("head_branch") != MAIN:
                continue
            if run.get("path") != f".github/workflows/{file}":
                continue
            bound = bound_to(file, run.get("display_title"))
            if bound is None:
                continue
            if run.get("id") != run_id or type(run.get("run_attempt")) is not int:
                raise RunsError("protocol")
            found.append({**run, "branch": bound[0], "head": bound[1]})
    return found


def trusted(pull: Record) -> bool:
    """True for an author the repository trusts: an association it granted, or its delivery App."""
    author = {"login": pull.get("author"), "id": pull.get("author_id"), "type": pull.get("author_type")}
    return pull.get("association") in TRUSTED or author == DELIVERY_APP


def open_pulls(owner: str, branch: str) -> str:
    """Where GitHub gives the pull requests that are open from this branch of this owner: one at most into each branch.
    Of a commit it gives those of every branch that has it, and who may write here can make another."""
    return f"pulls?state=open&head={owner}:{quote(branch, safe='')}&per_page={PER_PAGE}"


def pull_of(gh: Gh, repo: str, branch: str, head: str) -> Record | None:
    """The pull request that is open from this branch of this repository into the default one, on this commit, or None.

    The trust rule of the reviews, in one place: a head in this repository, never a fork; an author the repository
    trusts (`trusted`, as GitHub computes it); no draft; not Dependabot's. GitHub takes one open pull request from a
    branch into another, so the branch says which one is meant when several have this commit.
    """
    if not isinstance(head, str) or not SHA.fullmatch(head) or not branch:
        raise RunsError("protocol")
    jq = (
        ".[] | {number, state, draft, created_at, head: .head.sha, branch: .head.ref, "
        "repo: .head.repo.full_name, base: .base.ref, base_repo: .base.repo.full_name, "
        "author: .user.login, author_id: .user.id, author_type: .user.type, association: .author_association}"
    )
    text = gh([f"repos/{repo}/{open_pulls(repo.partition('/')[0], branch)}", "--paginate", "--jq", jq])
    pulls = [
        pull
        for pull in rows(text)
        if pull.get("state") == "open"
        and pull.get("branch") == branch
        and pull.get("head") == head
        and pull.get("repo") == repo
        and pull.get("base") == MAIN
        and pull.get("base_repo") == repo
        and trusted(pull)
    ]
    if len(pulls) != 1:
        return None
    pull = pulls[0]
    if pull.get("draft") is not False or pull.get("author") == "dependabot[bot]":
        return None
    if type(pull.get("number")) is not int or not isinstance(pull.get("created_at"), str):
        raise RunsError("protocol")
    return pull


def of_job(file: str) -> str:
    """The condition, for jq, on a job that runs the model of this review: one for each part of the pull request, whose
    name says which part of how many ("Claude review (2 of 5)"); the job of a run before journal §429 says none."""
    job = REVIEWS[file]["job"]
    return f'.name == "{job}" or (.name | startswith("{job} ("))'


def ran_the_model(gh: Gh, repo: str, file: str, run: Record) -> bool:
    """True when this review ran its model step in success for each part of the pull request.

    `filter=all` gives the jobs of every attempt: a model call paid in a first attempt is paid, whatever a later
    attempt of the same run did. A model step that failed (a rate limit, an error of the action) paid for no review,
    and a part without its review leaves the pull request without one: the decision `counted` of rattle/pull_review.
    source: https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run
    """
    # One job per line, whatever the number of pages.
    ran = f'any(.steps[]?; .name == "{REVIEWS[file]["step"]}" and .conclusion == "success")'
    jq = f".jobs[] | select({of_job(file)}) | {{name, ran: {ran}}}"
    text = gh([f"repos/{repo}/actions/runs/{run['id']}/jobs?filter=all&per_page={PER_PAGE}", "--paginate", "--jq", jq])
    jobs = rows(text)
    if any(not isinstance(job.get("name"), str) or type(job.get("ran")) is not bool for job in jobs):
        raise RunsError("protocol")
    parts, ran_for = {job["name"] for job in jobs}, {job["name"] for job in jobs if job["ran"]}
    facts = {"has_parts": bool(parts), "some_never_ran": parts != ran_for}
    return bool(decisions.decide("pull_review", "counted", **facts) == "made")
