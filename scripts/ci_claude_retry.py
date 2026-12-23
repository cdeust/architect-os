#!/usr/bin/env python3
"""Run again the jobs whose Claude session stopped for want of the model, or of time.

Runs from the checkout of the default branch's commit, in claude-retry.yml, on a schedule. A session ends without an
answer when the account has reached its limit or the API is overloaded: nothing is wrong with the work, and nothing else
starts it again. From 28 to 29 November 2026, 22 of 42 review runs failed so, and each pull request waited for a person.

Every job that runs a session says why it failed, in one fixed word, as an annotation (.github/claude/failure.py; a
hosted Spec, Plan or Build writes the same one). This program reads the failed runs of the default branch, and asks
GitHub to run again the failed jobs of those where the word is one of UNREACHED. The jobs that succeeded keep their outputs, so
a review reads the head it admitted, and a stage goes on from the session it kept (scripts/stage-resume.mjs).

When: a run is started again once it has waited as long as it already lasts, from its creation to its last end. The wait
doubles, so a limit of any length is met without a number for it: a five-hour window and a weekly one alike. A stage
that stopped because its machine was taken back waits for nothing: it goes on at the next sweep. No count ends it; GitHub runs a run again for 30 days (REOPENED), then a person decides. A review for a head that is no longer
the one of an open pull request is left alone.

What it reads stays small whatever the history: a run is looked at when it failed, and when its wait ends, each once,
between the last sweep that succeeded and this one.

The wait of a review is written on its head as a commit status, visible on the pull request; a review that succeeds in a
later attempt clears it, and its completion wakes the resolver as any review does.

Sources: https://docs.github.com/en/rest/actions/workflow-runs#re-run-failed-jobs-from-a-workflow-run
https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-repository
https://docs.github.com/en/rest/checks/runs#list-check-run-annotations
https://docs.github.com/en/rest/commits/statuses#create-a-commit-status
"""

from __future__ import annotations

import importlib.util
import os
import subprocess
import sys
from collections.abc import Callable, Iterator
from datetime import datetime, timedelta, timezone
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
gh_api = runs_module.gh_api

SELF = "claude-retry.yml"
REVIEW = ".github/workflows/claude-review.yml"
FAILURE_TITLE = "Claude session failure"
# The words that say the model did not answer: a limit of the account (429), an overload or an error of the API (5xx),
# and the one of a hosted stage, whose session holds either (scripts/hosted-spec.mjs). Every other one needs a person:
# the credential, the account, the request.
UNREACHED = frozenset({"RATE_LIMIT", "PROVIDER", "UNREACHED"})
# The word of a hosted stage longer than the six hours GitHub gives a job.
TIME_SPENT = "TIME_SPENT"
# The status this script writes on the head of a review: the wait, named, on the pull request.
CONTEXT = "Claude review wait"
# "You can re-run a workflow run [...] up to 30 days after its initial run."
# source: https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs
REOPENED = timedelta(days=30)
# "This endpoint will return up to 1,000 results for each search": a longer period is read in halves.
# source: https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-repository
SEARCH = 1000
# source: GitHub REST per_page maximum.
PER_PAGE = 100


def rows(text: str) -> list[Record]:
    return runs_module.rows(text)


def moment(text: Any) -> datetime:
    if not isinstance(text, str):
        raise runs_module.RunsError("protocol")
    return datetime.fromisoformat(text)


def written(time: datetime) -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ")


def ended_runs(gh: Gh, repo: str, where: str, conclusion: str, since: datetime, until: datetime) -> list[Record]:
    """Every run of the default branch of this repository created in the period that ended so."""
    period = f"{written(since)}..{written(until)}"
    query = f"branch={runs_module.MAIN}&status={conclusion}&created={period}"
    count = int(gh([f"{where}/runs?{query}&per_page=1", "--jq", ".total_count"]))
    if count > SEARCH and until - since > timedelta(seconds=1):
        middle = since + (until - since) // 2
        # The two halves share a second, so a run may be read twice: it is kept once.
        halves = [(since, middle), (middle, until)]
        found = [run for half in halves for run in ended_runs(gh, repo, where, conclusion, *half)]
        return list({run["id"]: run for run in found}.values())
    fields = "id, path, event, head_branch, conclusion, run_attempt, created_at, updated_at, display_title"
    fields += ", head_repository: .head_repository.full_name"
    text = gh([f"{where}/runs?{query}&per_page={PER_PAGE}", "--paginate", "--jq", f".workflow_runs[] | {{{fields}}}"])
    found = rows(text)
    if any(type(run.get("id")) is not int or type(run.get("run_attempt")) is not int for run in found):
        raise runs_module.RunsError("protocol")
    # The branch asked for is a name: a pull request from the `main` of a fork has it too, and runs the files of its
    # author. Its repository tells it apart. The two others are read again: a filter the API dropped would let a run in.
    kept = {"head_repository": repo, "head_branch": runs_module.MAIN, "conclusion": conclusion}
    return [run for run in found if kept.items() <= run.items()]


def last_sweep(gh: Gh, repo: str) -> datetime | None:
    query = f"branch={runs_module.MAIN}&status=success&per_page=1"
    found = rows(gh([f"repos/{repo}/actions/workflows/{SELF}/runs?{query}", "--jq", ".workflow_runs[] | {created_at}"]))
    return moment(found[0].get("created_at")) if found else None


def failure_words(gh: Gh, repo: str, run: Record) -> set[str]:
    """The words the failed jobs of the last attempt left."""
    words: set[str] = set()
    jobs = gh(
        [
            f"repos/{repo}/actions/runs/{run['id']}/jobs?per_page={PER_PAGE}",
            "--paginate",
            "--jq",
            '.jobs[] | select(.conclusion == "failure") | {id}',
        ]
    )
    for job in rows(jobs):
        if type(job.get("id")) is not int:
            raise runs_module.RunsError("protocol")
        notes = gh([f"repos/{repo}/check-runs/{job['id']}/annotations", "--jq", ".[] | {title, message}"])
        words |= {str(note.get("message")) for note in rows(notes) if note.get("title") == FAILURE_TITLE}
    return words


def reviewed_head(run: Record) -> str | None:
    """The head a review speaks of, by its title; None for a run that reviews none."""
    file = str(run.get("path")).removeprefix(".github/workflows/")
    if file not in runs_module.REVIEWS or run.get("event") != runs_module.EVENT:
        return None
    bound = runs_module.bound_to(file, run.get("display_title"))
    return bound[1] if bound else None


def set_wait(gh: Gh, repo: str, head: str, state: str, description: str) -> None:
    fields = {"state": state, "context": CONTEXT, "description": description}
    endpoint = f"repos/{repo}/statuses/{head}"
    gh([endpoint, "--method", "POST", *(part for field in fields.items() for part in ("-f", "=".join(field)))])


def waiting(gh: Gh, repo: str, head: str) -> bool:
    """True when the latest status this script wrote on the head says that the review waits."""
    jq = f'.statuses[] | select(.context == "{CONTEXT}") | {{state}}'
    return [row.get("state") for row in rows(gh([f"repos/{repo}/commits/{head}/status", "--jq", jq]))] == ["pending"]


def retry(gh: Gh, repo: str, run: Record, last: datetime, now: datetime) -> str | None:
    """Start one failed run again if its wait is over, or say on its pull request that it waits."""
    created, ended = moment(run.get("created_at")), moment(run.get("updated_at"))
    again = ended + (ended - created)
    if not (last < ended or last < again <= now):
        return None
    words = failure_words(gh, repo, run)
    if TIME_SPENT in words:
        again = ended
    elif not words & UNREACHED:
        return None
    head = reviewed_head(run)
    if head is not None and runs_module.pull_of(gh, repo, head) is None:
        return None
    state, next_step = "pending", f"runs again after {written(again)}"
    if again >= created + REOPENED:
        state, next_step = "failure", "GitHub runs it again no more, a person starts a new run"
    elif again <= now:
        gh([f"repos/{repo}/actions/runs/{run['id']}/rerun-failed-jobs", "--method", "POST"])
        next_step = f"attempt {run['run_attempt'] + 1} started"
    if head is not None and run.get("path") == REVIEW:
        set_wait(gh, repo, head, state, f"the model did not answer: {next_step}")
    return f"run {run['id']}: {next_step}"


def cleared(gh: Gh, repo: str, run: Record, last: datetime) -> str | None:
    """Clear the wait of a review that succeeded in a later attempt."""
    if run["run_attempt"] == 1 or moment(run.get("updated_at")) <= last:
        return None
    head = reviewed_head(run)
    if head is None or not waiting(gh, repo, head):
        return None
    set_wait(gh, repo, head, "success", "the review ran")
    return f"run {run['id']}: the review ran"


def sweep(gh: Gh, repo: str, now: datetime) -> Iterator[tuple[bool, str]]:
    """What was done for each run, and whether it could be: a run GitHub refuses to answer for stops no other one."""
    since = now - REOPENED
    last = last_sweep(gh, repo) or since
    actions = f"repos/{repo}/actions"
    failed = ended_runs(gh, repo, actions, "failure", since, now)
    reviews = ended_runs(gh, repo, f"{actions}/workflows/{REVIEW.rpartition('/')[2]}", "success", since, now)
    for run in failed + reviews:
        try:
            done = retry(gh, repo, run, last, now) if run["conclusion"] == "failure" else cleared(gh, repo, run, last)
        except (runs_module.RunsError, subprocess.SubprocessError) as error:
            yield False, f"::error title=Claude retry::run {run['id']}: {type(error).__name__}"
        else:
            if done:
                yield True, done


def main() -> int:
    """0 when every run was dealt with. After a 1, the next sweep looks again at everything since the last 0."""
    dealt = True
    for done, line in sweep(gh_api, os.environ["GH_REPO"], datetime.now(timezone.utc)):
        print(line, flush=True)
        dealt = dealt and done
    return 0 if dealt else 1


if __name__ == "__main__":
    sys.exit(main())
