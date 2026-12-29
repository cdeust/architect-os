#!/usr/bin/env python3
"""Start again the jobs of an ended run that GitHub gave no machine.

GitHub looks for a machine, finds none, cancels the job and says so in an
annotation. Such a job ran on no machine and has no step, so a job that failed
on its own cannot pass for one. It is started again with the jobs that depend on
it. The end of that attempt starts this program again: there is no count here,
the job is asked for until it has a machine or GitHub refuses. GitHub takes 50
of these requests for a run, and none after 30 days: this program then fails.

One job is started alone, so a test that failed beside it stays as it is. GitHub
takes one request for a run that ended, so several are started with every failed
job of the run, a failed test among them.

An attempt that somebody already followed by another is left alone. So is a run
whose pull request has another head now: both are in one concurrency group, and
the old run would cancel the new one.

Sources: https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run-attempt
https://docs.github.com/en/rest/actions/workflow-runs#re-run-a-job-from-a-workflow-run
https://docs.github.com/en/rest/actions/workflow-runs#re-run-failed-jobs-from-a-workflow-run
https://docs.github.com/en/actions/reference/limits
https://docs.github.com/en/rest/checks/runs#list-check-run-annotations
"""

from __future__ import annotations

import json
import os
import subprocess
from collections.abc import Callable
from typing import Any

Gh = Callable[[list[str]], str]
# source: the annotation of job 162191646971 of cdeust/architect-os, 29 December 2026.
NO_MACHINE = "The job was not acquired by Runner of type hosted"


def gh_api(args: list[str]) -> str:
    # A byte that is no text, in the name of a job for example, must not hide what the others say.
    return subprocess.run(
        ["gh", "api", *args], stdout=subprocess.PIPE, encoding="utf-8", errors="replace", check=True
    ).stdout


def pages(gh: Gh, path: str) -> list[Any]:
    """Every page of a list. 30 is the page GitHub serves by default: `gh` asks for 100 otherwise, which GitHub answers
    with HTTP 502 for a run of some hundred jobs."""
    return json.loads(gh(["--paginate", "--slurp", f"{path}?per_page=30"]))


def had_no_machine(gh: Gh, repo: str, job: dict[str, Any]) -> bool:
    if job["conclusion"] != "cancelled" or job["runner_name"] or job["steps"]:
        return False
    notes = [note for page in pages(gh, f"repos/{repo}/check-runs/{job['id']}/annotations") for note in page]
    return any(note["message"].startswith(NO_MACHINE) for note in notes)


def retry(gh: Gh, repo: str, run: str, attempt: str) -> str:
    path = f"repos/{repo}/actions/runs/{run}"
    jobs = [job for page in pages(gh, f"{path}/attempts/{attempt}/jobs") for job in page["jobs"]]
    lost = [job for job in jobs if had_no_machine(gh, repo, job)]
    if not lost:
        return "every job had a machine"
    # Read last, just before the request: the event that started this program was written when the run ended.
    now = json.loads(gh([path]))
    if str(now["run_attempt"]) != attempt:
        return "a newer attempt has started"
    if now["event"] == "pull_request" and now["head_sha"] not in [pr["head"]["sha"] for pr in now["pull_requests"]]:
        return "no open pull request has this commit as its head"
    alone = f"repos/{repo}/actions/jobs/{lost[0]['id']}/rerun"
    gh([alone if len(lost) == 1 else f"{path}/rerun-failed-jobs", "--method", "POST"])
    return "started again: " + ", ".join(job["name"] for job in lost)


if __name__ == "__main__":
    print(retry(gh_api, os.environ["GH_REPO"], os.environ["RUN_ID"], os.environ["RUN_ATTEMPT"]))
