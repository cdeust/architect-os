#!/usr/bin/env python3
"""What a run of a Claude review is, and which pull request it reviewed: the one reader.

The reviews run on `workflow_run`, from the files of the default branch (docs/design/journal/201.md). Such a run
carries the default branch and its commit as `head_branch` and `head_sha`, whatever pull request it reviews, so
nothing GitHub files it under names the pull request. What binds it is its title: the workflow file of the default
branch writes it (`run-name`) from the head branch and the head commit of the request that started it, two values
GitHub gives in the event. A run counts as a review only when GitHub says four things of it that no pull request
writes: the path of its workflow file, the event `workflow_run`, the branch `main`, and that title.

The budget (ci_review_budget.py) and the retry (ci_review_retry.py) import this file by its path; the resolver of
pipeline-after-merge.yml, a program in TypeScript (tools/workflow-programs), is held equal to it by a scenario
(features/descriptive/review-from-main.feature).

Sources: https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run
https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow
https://docs.github.com/en/rest/pulls/pulls#list-pull-requests
"""

from __future__ import annotations

import importlib.util
import json
import re
import subprocess
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import quote

# Python runs the readers of this file with -I, which leaves no directory where `import` looks: the reader of the proved
# decisions is loaded by its path.
_spec = importlib.util.spec_from_file_location(
    "decisions", Path(__file__).resolve().parents[1] / ".github" / "claude" / "decisions.py"
)
assert _spec is not None and _spec.loader is not None
decisions = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(decisions)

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
DEPENDABOT = "dependabot[bot]"
# The job of claude-review.yml that publishes, and the step of it that GitHub marks in success for each verdict.
VERDICT_JOB = "Claude review verdict"
VERDICT_STEPS = {"Verdict approve": "approve", "Verdict block": "block"}
SHA = re.compile(r"[0-9a-f]{40}")
# A branch name holds no space, U+0020, so the two values of a title are read back without doubt. It may hold what Unicode
# calls a space (U+0085, U+00A0, U+FEFF), of which `\S` of Python and `\S` of the resolver, in TypeScript, make two lists.
# source: git-scm.com/docs/git-check-ref-format, rule 4.
BOUND = re.compile(r"(?P<branch>[^ ]+) (?P<head>[0-9a-f]{40})")
# source: GitHub REST per_page maximum.
PER_PAGE = 100
# source: operational bound on one `gh api` call, far above its usual second.
GH_TIMEOUT_SECONDS = 60


class RunsError(ValueError):
    """An answer of GitHub does not have the documented shape."""


def gh_api(args: list[str]) -> str:
    done = subprocess.run(
        ["gh", "api", *args],
        capture_output=True,
        # A byte that is no text must not hide what the others say, nor how gh ended.
        encoding="utf-8",
        errors="replace",
        check=True,
        timeout=GH_TIMEOUT_SECONDS,
    )
    return done.stdout


def rows(text: str) -> list[Record]:
    """What `gh --jq` writes: one JSON on each line. A title or a path may hold U+0085, U+2028 or U+2029, which JSON does
    not escape and where `splitlines` cuts: only the line feed ends a line here."""
    found = [json.loads(line) for line in text.split("\n") if line]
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


def review_runs(gh: Gh, repo: str, file: str, since: str) -> list[Record]:
    """The runs of this review that the default branch's file ran, created since `since`, each with what it reviewed.

    `since` is the creation of the pull request asked about: no review of it is older, and the list stays short.
    """
    jq = (
        ".workflow_runs[] | {id, status, conclusion, run_attempt, created_at, "
        "event, path, head_branch, display_title}"
    )
    text = gh(
        [
            f"repos/{repo}/actions/workflows/{file}/runs",
            "--method",
            "GET",
            "--paginate",
            "--jq",
            jq,
            "-f",
            f"event={EVENT}",
            "-f",
            f"branch={MAIN}",
            "-f",
            f"created=>={since}",
            "-f",
            f"per_page={PER_PAGE}",
        ]
    )
    found = []
    for run in rows(text):
        # Asked of GitHub above, and read again here: a filter the API dropped would let a pull request's run in.
        if run.get("event") != EVENT or run.get("head_branch") != MAIN:
            continue
        if run.get("path") != f".github/workflows/{file}":
            continue
        bound = bound_to(file, run.get("display_title"))
        if bound is None:
            continue
        if type(run.get("id")) is not int or type(run.get("run_attempt")) is not int:
            raise RunsError("protocol")
        found.append({**run, "branch": bound[0], "head": bound[1]})
    return found


def is_candidate(pull: Record, repo: str, head: str) -> bool:
    """Whether a review can be asked for this pull request (`candidate` of rattle/review_request), by what GitHub says of
    it and of its author. One that is no candidate is as if it were not there."""
    author = {"login": pull.get("author"), "id": pull.get("author_id"), "type": pull.get("author_type")}
    opener = decisions.decide(
        "review_request",
        "author",
        trusted=pull.get("association") in TRUSTED,
        its_app=author == DELIVERY_APP,
        dependabot=author["login"] == DEPENDABOT,
    )
    answer = decisions.decide(
        "review_request",
        "candidate",
        is_open=pull.get("state") == "open",
        this_head=pull.get("head") == head,
        from_here=pull.get("repo") == repo,
        into_default=pull.get("base") == MAIN,
        into_here=pull.get("base_repo") == repo,
        admitted=opener == "admitted",
    )
    return bool(answer == "candidate")


def pull_of(gh: Gh, repo: str, branch: str, head: str) -> Record | None:
    """The pull request that a request for a review of this commit is of, or None (`found` of rattle/review_request).

    GitHub is asked for those of the branch that the event names: another branch can be put on the same commit, and its
    pull request is no second candidate. A branch has one open pull request into main at most. That of a stranger is
    none, so it can neither get a review nor take one from another pull request.
    """
    if not isinstance(head, str) or not SHA.fullmatch(head):
        raise RunsError("protocol")
    jq = (
        ".[] | {number, state, draft, created_at, head: .head.sha, branch: .head.ref, "
        "repo: .head.repo.full_name, base: .base.ref, base_repo: .base.repo.full_name, "
        "author: .user.login, author_id: .user.id, author_type: .user.type, association: .author_association}"
    )
    where = f"state=open&base={MAIN}&head={repo.split('/')[0]}:{quote(branch, safe='')}"
    text = gh([f"repos/{repo}/pulls?{where}&per_page={PER_PAGE}", "--paginate", "--jq", jq])
    pulls = [pull for pull in rows(text) if is_candidate(pull, repo, head)]
    ready = any(pull.get("draft") is False for pull in pulls)
    if decisions.decide("review_request", "found", some=bool(pulls), several=len(pulls) > 1, ready=ready) != "one":
        return None
    pull = pulls[0]
    if type(pull.get("number")) is not int or not isinstance(pull.get("created_at"), str):
        raise RunsError("protocol")
    if not isinstance(pull.get("branch"), str):
        raise RunsError("protocol")
    return pull


def of_job(file: str) -> str:
    """The condition, for jq, on a job that runs the model of this review: one for each part of the pull request, whose
    name says which part of how many ("Claude review (2 of 5)"); the job of a run before journal §429 says none.

    A run whose input could not be written starts no session: GitHub gives one job in their place, skipped, under the name
    of the matrix as the file writes it (read on 24 December 2026). It is about no part."""
    job = REVIEWS[file]["job"]
    return f'(.name == "{job}" or (.name | startswith("{job} ("))) and .conclusion != "skipped"'


def ran_the_model(gh: Gh, repo: str, file: str, run: Record) -> bool:
    """True when, for each part of the pull request, a session ran its model step in success and ended well.

    `filter=all` gives the jobs of every attempt: a model call paid in a first attempt is paid, whatever a later
    attempt of the same run did. A model step that failed (a rate limit, an error of the action) paid for no review.
    Nor did a session that failed after it: its answer may never have been handed over, and the last job gives no
    verdict for a session that failed. A part without its review leaves the pull request without one: the decision `counted` of rattle/pull_review.
    source: https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run
    """
    # One job per line, whatever the number of pages.
    done = f'any(.steps[]?; .name == "{REVIEWS[file]["step"]}" and .conclusion == "success")'
    ran = f'(.conclusion == "success" and {done})'
    jq = f".jobs[] | select({of_job(file)}) | {{name, ran: {ran}}}"
    text = gh([f"repos/{repo}/actions/runs/{run['id']}/jobs?filter=all&per_page={PER_PAGE}", "--paginate", "--jq", jq])
    jobs = rows(text)
    if any(not isinstance(job.get("name"), str) or type(job.get("ran")) is not bool for job in jobs):
        raise RunsError("protocol")
    parts, ran_for = {job["name"] for job in jobs}, {job["name"] for job in jobs if job["ran"]}
    facts = {"has_parts": bool(parts), "some_never_ran": parts != ran_for}
    return bool(decisions.decide("pull_review", "counted", **facts) == "made")
