#!/usr/bin/env python3
"""Run again, a bounded number of times, a Claude review that failed on a rate limit.

Runs from the trusted default-branch checkout of claude-review-retry.yml, on a
schedule. Before it, a review that failed on the rate limit of the subscription
was never run again: claude-review.yml runs on pull-request events only, and the
resolver of pipeline-after-merge.yml is woken by a successful review alone. From
28 to 29 November 2026, 22 of 42 review runs failed so, and each PR waited for a
person or a new push.

For each open, non-draft pull request of this repository (not Dependabot's,
which the review does not run for), it reads the newest claude-review.yml run of
the head. When that run failed and the step "Classify review failure" of its
job "Claude review" wrote the category RATE_LIMIT, it asks GitHub to run the
failed jobs again (the budget job keeps its outputs, so no round is counted),
and writes the wait on the head as a commit status, visible on the PR. The
bound is GitHub's own count, `run_attempt`, which no PR can write: a run is
started again until its attempt MAX_ATTEMPTS, then the status says the attempts
are spent and a person decides. A new push starts a new run with its own count.
A review that succeeds after a wait sets the status to success; its completion
wakes the resolver as any review does.

Any API or protocol error exits non-zero: no silent retry, no loop.

Sources: https://docs.github.com/en/rest/actions/workflow-runs#re-run-failed-jobs-from-a-workflow-run
https://docs.github.com/en/rest/checks/runs#list-check-run-annotations
https://docs.github.com/en/rest/commits/statuses#create-a-commit-status
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from collections.abc import Callable
from typing import Any

Record = dict[str, Any]
Gh = Callable[[list[str]], str]

# source: the step of claude-review.yml that writes the category of a failure;
# the scenario pins these names against the committed workflow.
REVIEW_JOB = "Claude review"
FAILURE_TITLE = "Claude review failure"
RATE_LIMIT = "RATE_LIMIT"
# The status this script writes on the head: the wait, named, on the PR.
CONTEXT = "Claude review wait"
# source: operational bound. The first attempt and three more, one per pass of
# the schedule (every two hours): a wait of six hours at most, past the
# five-hour window of a subscription's usage limit (inferred from the failures
# of 29 November 2026, which ended within a day), then a person decides.
MAX_ATTEMPTS = 4
SHA = re.compile(r"[0-9a-f]{40}")
# source: GitHub REST per_page maximum.
PER_PAGE = 100
# source: operational bound on one `gh api` call, far above its usual second.
GH_TIMEOUT_SECONDS = 60


class RetryError(ValueError):
    """The API answer does not have the documented shape."""


def gh_api(args: list[str]) -> str:
    done = subprocess.run(
        ["gh", "api", *args],
        capture_output=True,
        text=True,
        check=True,
        timeout=GH_TIMEOUT_SECONDS,
    )
    return done.stdout


def _rows(text: str) -> list[Record]:
    rows = [json.loads(line) for line in text.splitlines() if line.strip()]
    if any(not isinstance(row, dict) for row in rows):
        raise RetryError("protocol")
    return rows


def open_pulls(gh: Gh, repo: str) -> list[Record]:
    jq = (
        ".[] | {number, draft, head: .head.sha, repo: .head.repo.full_name, "
        "author: .user.login}"
    )
    text = gh(
        [f"repos/{repo}/pulls?state=open&per_page={PER_PAGE}", "--paginate", "--jq", jq]
    )
    return [
        pull
        for pull in _rows(text)
        if pull.get("repo") == repo
        and pull.get("draft") is False
        and pull.get("author") != "dependabot[bot]"
    ]


def newest_review(gh: Gh, repo: str, head: str) -> Record | None:
    jq = (
        ".workflow_runs[] | {id, status, conclusion, run_attempt, head_sha, "
        "repo: .head_repository.full_name}"
    )
    text = gh(
        [
            f"repos/{repo}/actions/workflows/claude-review.yml/runs"
            f"?event=pull_request&head_sha={head}&per_page={PER_PAGE}",
            "--paginate",
            "--jq",
            jq,
        ]
    )
    # A run of a fork on the same commit is not this pull request's review: kept, it could hide the failed run.
    runs = [
        run
        for run in _rows(text)
        if run.get("head_sha") == head and run.get("repo") == repo
    ]
    for run in runs:
        if type(run.get("id")) is not int or type(run.get("run_attempt")) is not int:
            raise RetryError("protocol")
    return max(runs, key=lambda run: run["id"]) if runs else None


def rate_limited(gh: Gh, repo: str, run: Record) -> bool:
    """True when the failed job of the review wrote the category RATE_LIMIT."""
    jq = f'.jobs[] | select(.name == "{REVIEW_JOB}") | {{id, conclusion}}'
    jobs = _rows(gh([f"repos/{repo}/actions/runs/{run['id']}/jobs", "--jq", jq]))
    failed = [job for job in jobs if job.get("conclusion") == "failure"]
    for job in failed:
        if type(job.get("id")) is not int:
            raise RetryError("protocol")
        jq = ".[] | {title, message}"
        notes = _rows(gh([f"repos/{repo}/check-runs/{job['id']}/annotations", "--jq", jq]))
        if any(
            note.get("title") == FAILURE_TITLE and note.get("message") == RATE_LIMIT
            for note in notes
        ):
            return True
    return False


def current_wait(gh: Gh, repo: str, head: str) -> tuple[str, str] | None:
    """The latest status this script wrote on the head, as (state, description)."""
    jq = f'.statuses[] | select(.context == "{CONTEXT}") | {{state, description}}'
    rows = _rows(gh([f"repos/{repo}/commits/{head}/status", "--jq", jq]))
    return (rows[0].get("state"), rows[0].get("description")) if rows else None


def set_wait(gh: Gh, repo: str, head: str, state: str, description: str) -> None:
    gh(
        [
            f"repos/{repo}/statuses/{head}",
            "--method",
            "POST",
            "-f",
            f"state={state}",
            "-f",
            f"context={CONTEXT}",
            "-f",
            f"description={description}",
        ]
    )


def decide(run: Record | None, limited: bool, wait: tuple[str, str] | None) -> Record:
    """What to do for one head: rerun or not, and the status to write, if any."""
    if run is None or run.get("status") != "completed":
        return {"rerun": False, "status": None}
    if run.get("conclusion") == "success":
        # A review that ran after a wait clears the wait; otherwise nothing to say.
        if wait is not None and wait[0] in ("pending", "failure"):
            return {"rerun": False, "status": ("success", "the review ran")}
        return {"rerun": False, "status": None}
    if run.get("conclusion") != "failure" or not limited:
        return {"rerun": False, "status": None}
    attempt = run["run_attempt"]
    if attempt < MAX_ATTEMPTS:
        return {
            "rerun": True,
            "status": (
                "pending",
                f"rate limit: run again, attempt {attempt + 1} of {MAX_ATTEMPTS}",
            ),
        }
    return {
        "rerun": False,
        "status": (
            "failure",
            f"rate limit: {MAX_ATTEMPTS} attempts spent; push again or rerun",
        ),
    }


def sweep(gh: Gh, repo: str) -> list[str]:
    done = []
    for pull in open_pulls(gh, repo):
        head = pull.get("head")
        if not isinstance(head, str) or not SHA.fullmatch(head):
            raise RetryError("protocol")
        run = newest_review(gh, repo, head)
        failed = run is not None and run.get("conclusion") == "failure"
        limited = failed and rate_limited(gh, repo, run)
        wait = current_wait(gh, repo, head) if run is not None else None
        action = decide(run, limited, wait)
        if action["rerun"]:
            gh([f"repos/{repo}/actions/runs/{run['id']}/rerun-failed-jobs", "--method", "POST"])
            done.append(f"#{pull['number']}: run {run['id']} again")
        if action["status"] is not None and action["status"] != wait:
            set_wait(gh, repo, head, *action["status"])
            done.append(f"#{pull['number']}: {action['status'][1]}")
    return done


def main() -> int:
    for line in sweep(gh_api, os.environ["GH_REPO"]):
        print(line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
