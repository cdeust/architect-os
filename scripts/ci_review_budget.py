#!/usr/bin/env python3
"""Count the Claude reviews a pull request already received and apply the cap.

Runs from the trusted default-branch checkout of claude-review.yml, before the
review action. It reads workflow-run metadata and job logs only: no PR content,
no comment text. A review counts when its run is a success of the same PR, ran
under the review contract (it has the "Claude review budget" job) and the action
step ("PR Review") itself succeeded, so runs that skipped the action because the
cap was reached do not count as reviews, nor do reviews of the workflow that
preceded the contract (ADR-1129). One run more is not a review: the action skips
itself, its step still in success, when the run's workflow file differs from the
default branch's (a PR that changes claude-review.yml; the three runs of #164,
29 November 2026). Such a run is left out only when its job log holds the lines
the action writes when it skips (SELF_SKIP, SKIP_EXIT) and none of the lines it
writes once past the token exchange (RAN_MARKERS): a pull request can add lines
to the log (the action prints its body and comments in the prompt) but cannot
remove the action's own, so a forged line never leaves out a run that used the
model. A log that cannot be read (gone, too large, too slow) counts the run.
Every other run whose step succeeded counts (ADR-1119).

Writes `round`, `cap`, `skip` and `reviewed_sha` to $GITHUB_OUTPUT. At the cap
no fourth review runs: the accepted part merges, the rest leaves the PR for a
refinement PR with a new budget. The label `claude-rereview` raises the cap by one
(a fourth review, never a fifth), however long the label stays attached (ADR-1119).
Any API or protocol error exits non-zero: no silent fallback to "review".

Sources: https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow
https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run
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

# source: owner decision 2026-11-04 after Cortex PR 856: 20 automatic Claude
# reviews, 22 comments saying "nothing blocks merge", Codex converged in 3
# (ADR-1119).
CAP = 3
BYPASS_LABEL = "claude-rereview"
EXHAUSTED = (
    f"{CAP} of {CAP} reviews used. A fourth review is not run: merge the accepted "
    "part, remove the rest from this PR and send it to a new refinement PR "
    f"(new budget). The label {BYPASS_LABEL} allows one more review (ADR-1119)."
)
# The step of claude-review.yml that runs the action; the test pins this name.
ACTION_STEP = "PR Review"
# The pin the lines below were read at; features/descriptive/review-budget.feature
# requires it to equal the pin of the action in claude-review.yml, so a move of
# the pin turns the suite red until they are read again.
ACTION_PIN = "4411a9e9b0283becf4b924f7bce360fd7756c78c"
# What the pinned action writes when its token exchange refuses a workflow that
# is not the default branch's: src/github/token.ts:131 (core.warning), then
# src/entrypoints/run.ts:271, each after the runner's timestamp (observed in the
# job log of #164, run 46197432886). The job logs are read with actions: read,
# which the budget job already holds.
SELF_SKIP = re.compile(
    r"^\S+Z ##\[warning\]Skipping action due to workflow validation: ", re.M
)
SKIP_EXIT = re.compile(r"^\S+Z Exiting due to workflow validation skip$", re.M)
# What it writes only once past the exchange, which no skipped run reaches:
# the prompt banner, src/create-prompt/index.ts:1003, and the SDK's init message,
# base-action/src/run-claude-sdk.ts:142-151 (printed with JSON.stringify(..., 2)).
# Searched anywhere: a forged copy can only make a run count.
RAN_MARKERS = ("===== FINAL PROMPT =====", '"subtype": "init"')
# source: operational bound, far above the 2 MiB of the largest review log seen
# (#172); a larger log is not read and the run counts.
MAX_LOG_CHARS = 64 * 1024 * 1024
# The job of claude-review.yml that runs this script; the test pins this name.
# A run without it predates the review contract (the cap, then the verdict line
# the merge waits for) and does not count: a pull request reviewed only under
# the old workflow could otherwise never receive a verdict (ADR-1129).
BUDGET_JOB = "Claude review budget"
SHA = re.compile(r"[0-9a-f]{40}")
# source: GitHub REST per_page maximum.
PER_PAGE = 100
# source: operational bound on one `gh api` call, far above its usual second.
GH_TIMEOUT_SECONDS = 60


class BudgetError(ValueError):
    """The run metadata does not have the documented shape."""


def gh_api(args: list[str]) -> str:
    done = subprocess.run(
        ["gh", "api", *args],
        capture_output=True,
        text=True,
        check=True,
        timeout=GH_TIMEOUT_SECONDS,
    )
    return done.stdout


def _lines(text: str) -> list[Record]:
    rows = [json.loads(line) for line in text.splitlines() if line.strip()]
    if any(not isinstance(row, dict) for row in rows):
        raise BudgetError("protocol")
    return rows


def candidate_runs(gh: Gh, repo: str, pr: int, run_id: int, head_ref: str):
    jq = (
        ".workflow_runs[] | {id, conclusion, head_sha, created_at, "
        "prs: [.pull_requests[].number]}"
    )
    text = gh(
        [
            f"repos/{repo}/actions/workflows/claude-review.yml/runs",
            "--method",
            "GET",
            "--paginate",
            "--jq",
            jq,
            "-f",
            "event=pull_request",
            "-f",
            f"branch={head_ref}",
            "-f",
            f"per_page={PER_PAGE}",
        ]
    )
    return [
        row
        for row in _lines(text)
        if row.get("id") != run_id
        and row.get("conclusion") == "success"
        and pr in row.get("prs", [])
    ]


def ran_the_action(gh: Gh, repo: str, run: Record) -> bool:
    """True when a job of the run ran the action step in success and the action did not skip itself."""
    jq = (
        f'[select(any(.jobs[]; .name == "{BUDGET_JOB}")) | .jobs[] '
        f'| select(any(.steps[]?; .name == "{ACTION_STEP}" and .conclusion == "success")) | .id]'
    )
    text = gh([f"repos/{repo}/actions/runs/{run['id']}/jobs", "--jq", jq])
    jobs = json.loads(text)
    if not isinstance(jobs, list) or any(type(job) is not int for job in jobs):
        raise BudgetError("protocol")
    return any(not skipped_itself(gh, repo, job) for job in jobs)


def skipped_itself(gh: Gh, repo: str, job: int) -> bool:
    """True only when the job's log shows the self-skip and nothing of a run past it."""
    try:
        log = gh([f"repos/{repo}/actions/jobs/{job}/logs"])
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, UnicodeDecodeError):
        # Gone (past retention), refused, too slow, or not text (gh_api decodes its
        # output as UTF-8): in doubt, the run counts.
        return False
    if len(log) > MAX_LOG_CHARS:
        return False
    return (
        SELF_SKIP.search(log) is not None
        and SKIP_EXIT.search(log) is not None
        and not any(marker in log for marker in RAN_MARKERS)
    )


def decide(reviews: list[Record], labels: list[str], cap: int = CAP) -> Record:
    ordered = sorted(reviews, key=lambda run: run["created_at"])
    count = len(ordered)
    # The label grants exactly one more review, however long it stays attached.
    allowed = cap + (1 if BYPASS_LABEL in labels else 0)
    last = ordered[-1]["head_sha"] if ordered else ""
    if last and not SHA.fullmatch(last):
        raise BudgetError("protocol")
    return {
        "round": count + 1,
        "cap": cap,
        "skip": "true" if count >= allowed else "false",
        "reviewed_sha": last,
    }


def budget(gh: Gh, repo: str, pr: int, run_id: int, head_ref: str, labels):
    runs = candidate_runs(gh, repo, pr, run_id, head_ref)
    reviews = [run for run in runs if ran_the_action(gh, repo, run)]
    return decide(reviews, labels)


def output_file(env) -> str:
    """$GITHUB_OUTPUT, accepted only inside the runner's temporary directory.

    The runner creates the file under $RUNNER_TEMP/_runner_file_commands; a path
    anywhere else is not the runner's and is refused (CodeQL py/path-injection).
    source: https://docs.github.com/en/actions/reference/workflows-and-actions/variables
    """
    base = os.path.realpath(env["RUNNER_TEMP"])
    path = os.path.realpath(env["GITHUB_OUTPUT"])
    if not path.startswith(base + os.sep):
        raise SystemExit("GITHUB_OUTPUT is outside RUNNER_TEMP")
    return path


def main() -> int:
    env = os.environ
    result = budget(
        gh_api,
        env["GH_REPO"],
        int(env["PR"]),
        int(env["RUN_ID"]),
        env["HEAD_REF"],
        json.loads(env.get("LABELS", "[]")),
    )
    with open(output_file(env), "a", encoding="utf-8") as out:
        for key, value in result.items():
            out.write(f"{key}={value}\n")
    if result["skip"] == "true":
        print(f"::notice title=Claude review budget used::{EXHAUSTED}")
    else:
        print(f"Claude review {result['round']} of {result['cap']}: go")
    return 0


if __name__ == "__main__":
    sys.exit(main())
