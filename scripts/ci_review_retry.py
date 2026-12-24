#!/usr/bin/env python3
"""Run again, a bounded number of times, a Claude review that failed on a rate limit.

Runs from the checkout of the default branch's commit, in claude-review-retry.yml,
on a schedule. Before it, a review that failed on the rate limit of its credential
was never run again: claude-review.yml runs when a review is requested only, and the
resolver of pipeline-after-merge.yml finds no verdict in a review that failed. From
28 to 29 November 2026, 22 of 42 review runs failed so, and each PR waited for a
person or a new push.

For each open, non-draft pull request of this repository (not Dependabot's,
which the review does not run for), it reads the newest claude-review.yml run of
the head: a run of the default branch's file, bound to the head by its title
(ci_review_runs.py, the one reader of those runs; docs/design/journal/201.md). A
run holds one session for each part of the pull request, and a session that the
limit stopped has the category RATE_LIMIT, which its step "Classify review
failure" wrote. What each session came to, and what follows from all of them, are
the decisions `session` and `retry` of rattle/pull_review, proved for any number
of parts (docs/design/journal/429.md):

- The limit stopped every session that gave no answer: GitHub is asked to run
  the failed jobs again. The jobs before them keep their outputs: the head
  admitted, and the parts of its input.
- The limit stopped one and another failed for another reason: nothing is
  started. "Re-run failed jobs" of GitHub starts them all, and the second would
  fail again; without its answer there is no verdict, whatever the first one
  says. A person looks at it, and starts both at once.

The wait is a commit status on the head, visible on the pull request. It names
the parts that a person has to look at, and it follows the run: a wait whose run
ended otherwise says so. The bound is GitHub's own count, `run_attempt`, which
no PR can write: a run is started again until its attempt MAX_ATTEMPTS, then the
status says the attempts are spent and a person decides. A new push starts a new
run with its own count. A review that succeeds after a wait sets the status to
success; its completion wakes the resolver as any review does.

Any API or protocol error exits non-zero: no silent retry, no loop.

Sources: https://docs.github.com/en/rest/actions/workflow-runs#re-run-failed-jobs-from-a-workflow-run
https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run
https://docs.github.com/en/rest/checks/runs#list-check-run-annotations
https://docs.github.com/en/rest/commits/statuses#create-a-commit-status
"""

from __future__ import annotations

import importlib.util
import os
import re
import sys
from collections.abc import Callable
from functools import cache, partial
from pathlib import Path
from typing import Any

# Python runs this file with -I, which keeps its directory off the import path: the one reader of the review runs
# is loaded by its path, beside this file.
_spec = importlib.util.spec_from_file_location("ci_review_runs", Path(__file__).with_name("ci_review_runs.py"))
assert _spec is not None and _spec.loader is not None
runs_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(runs_module)

Record = dict[str, Any]
Gh = Callable[[list[str]], str]
REVIEW_FILE = "claude-review.yml"

# source: the step of claude-review.yml that writes the category of a failure;
# the scenario pins these names against the committed workflow.
FAILURE_TITLE = "Claude review failure"
RATE_LIMIT = "RATE_LIMIT"
# The status this script writes on the head: the wait, named, on the PR.
CONTEXT = "Claude review wait"
# source: operational bound. The first attempt and three more, one per pass of
# the schedule (every two hours): a wait of six hours at most, past the
# five-hour window of a subscription's usage limit (inferred from the failures
# of 29 November 2026, which ended within a day), then a person decides.
MAX_ATTEMPTS = 4
# source: what the REST API of GitHub answers to a longer one: "description is too long (maximum is 140 characters)".
DESCRIPTION_MAX = 140
# How a person starts the review again: a new commit, or "Re-run failed jobs" of the run.
BY_HAND = "; push again or rerun"
SHA = re.compile(r"[0-9a-f]{40}")
# source: GitHub REST per_page maximum.
PER_PAGE = 100


class RetryError(ValueError):
    """The API answer does not have the documented shape."""


gh_api = runs_module.gh_api


def _rows(text: str) -> list[Record]:
    try:
        return runs_module.rows(text)
    except runs_module.RunsError as error:
        raise RetryError(str(error)) from None


def open_pulls(gh: Gh, repo: str) -> list[Record]:
    jq = (
        ".[] | {number, draft, created_at, head: .head.sha, repo: .head.repo.full_name, "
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


def newest_review(gh: Gh, repo: str, head: str, since: str) -> Record | None:
    """The newest run of the default branch's review file that reviewed this head, or None."""
    try:
        runs = [
            run
            for run in runs_module.review_runs(gh, repo, REVIEW_FILE, since)
            if run["head"] == head
        ]
    except runs_module.RunsError as error:
        raise RetryError(str(error)) from None
    return max(runs, key=lambda run: run["id"]) if runs else None


def sessions_of(gh: Gh, repo: str, run: Record) -> dict[str, str]:
    """What the session about each part of the pull request came to, the last time it was started, by the name of the
    part: the decision `session` of rattle/pull_review.

    GitHub copies the jobs that an attempt does not start again into that attempt, with another id, the start they had
    and none of their annotations (read on 24 December 2026). So the category of a failure is read where the job ran:
    in the first attempt that holds it with the same start. `filter=all` gives the jobs of every attempt.
    """
    jq = f".jobs[] | select({runs_module.of_job(REVIEW_FILE)}) | {{id, name, run_attempt, conclusion, started_at}}"
    text = gh([f"repos/{repo}/actions/runs/{run['id']}/jobs?filter=all&per_page={PER_PAGE}", "--paginate", "--jq", jq])
    jobs = _rows(text)
    shape = {"id": int, "name": str, "run_attempt": int, "started_at": str}
    if any(type(job.get(field)) is not kind for job in jobs for field, kind in shape.items()):
        raise RetryError("protocol")
    came_to: dict[str, str] = {}
    last = [job for job in jobs if job["run_attempt"] == run["run_attempt"]]
    for job in sorted(last, key=lambda job: (len(job["name"]), job["name"])):
        same = [one for one in jobs if (one["name"], one["started_at"]) == (job["name"], job["started_at"])]
        ran = min(same, key=lambda one: one["run_attempt"])
        came_to[part_of(job["name"])] = runs_module.decisions.decide(
            "pull_review",
            "session",
            succeeded=ran.get("conclusion") == "success",
            names_the_limit=partial(names_the_limit, gh, repo, ran["id"]),
        )
    return came_to


def names_the_limit(gh: Gh, repo: str, job: int) -> bool:
    """Whether an annotation of this job is the category RATE_LIMIT, written by the step that classifies a failure."""
    path = f"repos/{repo}/check-runs/{job}/annotations?per_page={PER_PAGE}"
    notes = _rows(gh([path, "--paginate", "--jq", ".[] | {title, message}"]))
    return any(note.get("title") == FAILURE_TITLE and note.get("message") == RATE_LIMIT for note in notes)


def part_of(job: str) -> str:
    """The part that a job names, "Claude review (2 of 5)"; the job of a run before journal 429 names none."""
    named = re.search(r"\((.+)\)$", job)
    return f"part {named[1]}" if named else "the review"


def current_wait(gh: Gh, repo: str, head: str) -> tuple[Any, Any, Any] | None:
    """The latest status this script wrote on the head, as (state, description, address)."""
    jq = f'.statuses[] | select(.context == "{CONTEXT}") | {{state, description, target_url}}'
    rows = _rows(gh([f"repos/{repo}/commits/{head}/status", "--jq", jq]))
    return (rows[0].get("state"), rows[0].get("description"), rows[0].get("target_url")) if rows else None


def set_wait(gh: Gh, repo: str, head: str, state: str, description: str, address: str) -> None:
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
            "-f",
            f"target_url={address}",
        ]
    )


def named(parts: list[str], shown: int) -> str:
    """The first `shown` parts, and how many more there are."""
    more = len(parts) - shown
    return ", ".join(parts[:shown]) + (f" and {more} more" if more > 0 else "")


def left(sessions: dict[str, str], end: str) -> str:
    """What a person has to look at: each part that the limit stopped and each that failed for another reason, or as
    many of them as a status holds. The run, whose address the status has, names them all."""
    limited, failed = ([part for part, came_to in sessions.items() if came_to == it] for it in ("limited", "failed"))

    def said(shown: int) -> str:
        parts = [f"rate limit on {named(limited, shown)}"] if limited else []
        parts += [f"{named(failed, shown)} failed for another reason"] if failed else []
        return "; ".join(parts or ["the review failed outside its sessions"])

    room = DESCRIPTION_MAX - len(end)
    return next((text for shown in range(len(sessions), 1, -1) if len(text := said(shown)) <= room), said(1)) + end


def decide(run: Record, sessions: Callable[[], dict[str, str]], wait: tuple[Any, Any, Any] | None) -> Record:
    """What to do for one head: rerun or not, and the status to write, if any: the decision of rattle/pull_review. The
    sessions are read only when the answer depends on them."""
    attempt = run["run_attempt"]
    answer = runs_module.decisions.decide(
        "pull_review",
        "retry",
        completed=run.get("status") == "completed",
        succeeded=run.get("conclusion") == "success",
        waited=wait is not None and wait[0] in ("pending", "failure"),
        some_limited=lambda: "limited" in sessions().values(),
        some_failed=lambda: "failed" in sessions().values(),
        attempts_left=attempt < MAX_ATTEMPTS,
    )
    status = {
        "again": lambda: ("pending", f"rate limit: run again, attempt {attempt + 1} of {MAX_ATTEMPTS}"),
        "spent": lambda: ("failure", left(sessions(), f": {MAX_ATTEMPTS} attempts spent{BY_HAND}")),
        "held": lambda: ("failure", left(sessions(), BY_HAND)),
        "clear": lambda: ("success", "the review ran"),
        "leave": lambda: None,
    }
    return {"rerun": answer == "again", "status": status[answer]()}


def sweep(gh: Gh, repo: str) -> list[str]:
    done = []
    for pull in open_pulls(gh, repo):
        head = pull.get("head")
        if not isinstance(head, str) or not SHA.fullmatch(head):
            raise RetryError("protocol")
        since = pull.get("created_at")
        if not isinstance(since, str):
            raise RetryError("protocol")
        run = newest_review(gh, repo, head, since)
        if run is None:
            continue
        wait = current_wait(gh, repo, head)
        action = decide(run, cache(partial(sessions_of, gh, repo, run)), wait)
        if action["rerun"]:
            gh([f"repos/{repo}/actions/runs/{run['id']}/rerun-failed-jobs", "--method", "POST"])
            done.append(f"#{pull['number']}: run {run['id']} again")
        if action["status"] is None:
            continue
        state, description = action["status"]
        address = f"https://github.com/{repo}/actions/runs/{run['id']}"
        if (state, description, address) != wait:
            set_wait(gh, repo, head, state, description, address)
            done.append(f"#{pull['number']}: {description}")
    return done


def main() -> int:
    for line in sweep(gh_api, os.environ["GH_REPO"]):
        print(line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
