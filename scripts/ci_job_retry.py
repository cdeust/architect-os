#!/usr/bin/env python3
"""Run again the jobs that stopped for want of the model, of time, or of a machine.

Runs from the checkout of the default branch's commit, in job-retry.yml. A session ends without an
answer when the account has reached its limit or the API is overloaded: nothing is wrong with the work, and nothing else
starts it again. From 28 to 29 November 2026, 22 of 42 review runs failed so, and each pull request waited for a person.

Every job that runs a session says why it failed, in one fixed word, as an annotation (.github/claude/failure.py; a
hosted Spec, Plan or Build writes the same one). This program reads the failed runs of the default branch, and asks
GitHub to run again the jobs whose word is one of UNREACHED, with those that depend on them. A job that failed for
another reason is never started again: a failure of the code stays one. The jobs that succeeded keep their outputs, so
a review reads the head it admitted, and a stage goes on from the session it kept (scripts/stage-resume.mjs).

When: a run is started again once it has waited as long as it already lasts, from its creation to its last end. The wait
doubles, so a limit of any length is met without a number for it: a five-hour window and a weekly one alike. A stage
that stopped because its machine was taken back waits for nothing: it goes on at the next sweep. This program sets no
end to it: GitHub does, after 30 days (REOPENED) or 50 attempts (RERUNS), then a person decides. A review for a head
that is no longer the one of an open pull request is left alone.

A job can also end without having started: GitHub looks for a machine for a quarter of an hour or more, finds none, and
cancels the job. From 21 to 23 December 2026 nine runs of the gate on main were red for that alone, and each waited for
a person. Such a job is one no machine ran, which GitHub says in an annotation (NO_MACHINE); no other job can say it,
since it ran on one. It is started again at once, with the jobs that depend on it and no other: it waited already, and
a place in the queue costs nothing. Beside a job that failed on its machine, those without one start one at a time, the
end of each attempt waking this program for the next: GitHub's other request starts every failed job. This holds for the runs of the default branch and for those of a pull request that
is open on that head, a fork's too: nothing of its author decides here.

Who starts this program: the completion of the run it may start again, and a schedule for the waits that end while
nothing runs. The schedule alone is not enough: asked for every two hours, GitHub gave 51 sweeps from 2 to 23 December
2026, 7.7 hours apart in the median and 26 at most. The completion of a run started again here wakes the workflows that
listen to it, as any other does (measured on 23 December 2026: attempt 2 of the run 51251761392, started with the token
of a job, ended at 07:24:46 and woke the merge chain at 07:24:48).

What it reads stays small whatever the history: a run is looked at when it failed, and when its wait ends, each once,
between the last sweep that succeeded and this one.

The wait of a review is written on its head as a commit status, visible on the pull request; a review that succeeds in a
later attempt clears it, and its completion wakes the resolver as any review does.

Sources: https://docs.github.com/en/rest/actions/workflow-runs#re-run-failed-jobs-from-a-workflow-run
https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-repository
https://docs.github.com/en/rest/checks/runs#list-check-run-annotations
https://docs.github.com/en/rest/commits/statuses#create-a-commit-status
https://docs.github.com/en/rest/actions/workflow-runs#re-run-a-job-from-a-workflow-run
"""

from __future__ import annotations

import importlib.util
import os
import subprocess
import sys
from collections.abc import Callable, Iterator
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, NamedTuple

# Python runs this file with -I, which keeps its directory off the import path: the one reader of the review runs
# is loaded by its path, beside this file.
_spec = importlib.util.spec_from_file_location("ci_review_runs", Path(__file__).with_name("ci_review_runs.py"))
assert _spec is not None and _spec.loader is not None
runs_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(runs_module)

Record = dict[str, Any]
Gh = Callable[[list[str]], str]
gh_api = runs_module.gh_api

SELF = "job-retry.yml"
REVIEW = ".github/workflows/claude-review.yml"
FAILURE_TITLE = "Claude session failure"
# The words that say the model did not answer: a limit of the account (429), an overload or an error of the API (5xx),
# and the one of a hosted stage, whose session holds either (scripts/hosted-spec.mjs). Every other one needs a person:
# the credential, the account, the request.
UNREACHED = frozenset({"RATE_LIMIT", "PROVIDER", "UNREACHED"})
# The word of a hosted stage longer than the six hours GitHub gives a job.
TIME_SPENT = "TIME_SPENT"
# How the annotation of a job that GitHub gave no machine begins, read on the run 51252698831 of 23 December 2026.
NO_MACHINE = "The job was not acquired by Runner"
# Which runs a sweep reads: those of the default branch, and those of the pull requests.
MAIN_RUNS = {"branch": runs_module.MAIN}
PULL_RUNS = {"event": "pull_request"}
# How a job ends that is not to be done again.
# source: https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run, `conclusion`
PASSED = ("success", "neutral", "skipped")
NO_MORE = "GitHub runs it again no more, a person starts a new run"
# The status this script writes on the head of a review: the wait, named, on the pull request.
CONTEXT = "Claude review wait"
# "You can re-run a workflow run [...] up to 30 days after its initial run."
# source: https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs
REOPENED = timedelta(days=30)
# "A workflow run can be re-run a maximum of 50 times. This limit includes both full re-runs and re-runs of a subset of
# jobs." source: the same page.
RERUNS = 50
# "This endpoint will return up to 1,000 results for each search": a longer period is read in halves.
# source: https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-repository
SEARCH = 1000
# source: GitHub REST per_page maximum.
PER_PAGE = 100


class Asked(NamedTuple):
    """The runs one search asks for: of what, how they ended, and of which workflow when it is one."""

    of: dict[str, str]
    conclusion: str
    file: str | None = None


def rows(text: str) -> list[Record]:
    return runs_module.rows(text)


def moment(text: Any) -> datetime:
    if not isinstance(text, str):
        raise runs_module.RunsError("protocol")
    return datetime.fromisoformat(text)


def written(time: datetime) -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ")


def ended_runs(gh: Gh, repo: str, asked: Asked, since: datetime, until: datetime) -> list[Record]:
    """Every run asked for that was created in the period."""
    period = f"{written(since)}..{written(until)}"
    where = f"repos/{repo}/actions" + (f"/workflows/{asked.file}" if asked.file else "")
    query = "&".join(f"{name}={value}" for name, value in asked.of.items())
    query += f"&status={asked.conclusion}&created={period}"
    count = int(gh([f"{where}/runs?{query}&per_page=1", "--jq", ".total_count"]))
    if count > SEARCH and until - since > timedelta(seconds=1):
        middle = since + (until - since) // 2
        # The two halves share a second, so a run may be read twice: it is kept once.
        halves = [(since, middle), (middle, until)]
        found = [run for half in halves for run in ended_runs(gh, repo, asked, *half)]
        return list({run["id"]: run for run in found}.values())
    fields = "id, path, event, head_branch, conclusion, run_attempt, created_at, updated_at, display_title"
    fields += ", head_sha, head_repository: .head_repository.full_name"
    text = gh([f"{where}/runs?{query}&per_page={PER_PAGE}", "--paginate", "--jq", f".workflow_runs[] | {{{fields}}}"])
    found = rows(text)
    if any(type(run.get("id")) is not int or type(run.get("run_attempt")) is not int for run in found):
        raise runs_module.RunsError("protocol")
    # The branch asked for is a name: a pull request from the `main` of a fork has it too, and runs the files of its
    # author. Its repository tells it apart. The others are read again: a filter the API dropped would let a run in.
    if asked.of is MAIN_RUNS:
        kept = {"head_repository": repo, "head_branch": runs_module.MAIN}
    else:
        kept = dict(PULL_RUNS)
    kept["conclusion"] = asked.conclusion
    return [run for run in found if kept.items() <= run.items()]


def last_sweep(gh: Gh, repo: str) -> datetime | None:
    query = f"branch={runs_module.MAIN}&status=success&per_page=1"
    found = rows(gh([f"repos/{repo}/actions/workflows/{SELF}/runs?{query}", "--jq", ".workflow_runs[] | {created_at}"]))
    return moment(found[0].get("created_at")) if found else None


class Stopped(NamedTuple):
    """What is wrong with the last attempt of a run."""

    # The jobs GitHub found no machine for, the one that has waited longest first.
    queued: list[Record]
    # By the word it left, the jobs whose session gave no answer.
    words: dict[str, list[Record]]
    # How many jobs did not pass, those above and any other.
    bad: int


def jobs_of(gh: Gh, repo: str, run: Record, attempts: str) -> list[Record]:
    """The jobs of the run: of its last attempt ("latest"), or of every one ("all")."""
    jq = ".jobs[] | {id, name, conclusion, runner_id, completed_at, steps: (.steps | length)}"
    where = f"repos/{repo}/actions/runs/{run['id']}/jobs?filter={attempts}&per_page={PER_PAGE}"
    found = rows(gh([where, "--paginate", "--jq", jq]))
    if any(type(job.get("id")) is not int for job in found):
        raise runs_module.RunsError("protocol")
    return found


def notes_of(gh: Gh, repo: str, job: Record) -> list[Record]:
    return rows(gh([f"repos/{repo}/check-runs/{job['id']}/annotations", "--jq", ".[] | {title, message}"]))


def notes_by_job(gh: Gh, repo: str, run: Record, bad: list[Record]) -> list[tuple[Record, list[Record]]]:
    """Each job with what was written on it.

    An attempt lists the jobs it did not run too, each a copy with another id, the times of the original and none of its
    annotations (run 51194495549, attempts 1 and 2, read on 23 December 2026). The original has them.
    """
    found = [(job, notes_of(gh, repo, job)) for job in bad]
    if run["run_attempt"] == 1 or all(notes for _, notes in found):
        return found
    every = jobs_of(gh, repo, run, "all")
    same = ("name", "completed_at", "conclusion")
    for job, notes in found:
        if not notes:
            originals = [one for one in every if one["id"] != job["id"] and all(one[key] == job[key] for key in same)]
            notes += [note for one in originals for note in notes_of(gh, repo, one)]
    return found


def stopped(gh: Gh, repo: str, run: Record) -> Stopped:
    """Why the jobs that did not pass in the last attempt did not."""
    bad = [job for job in jobs_of(gh, repo, run, "latest") if job.get("conclusion") not in PASSED]
    queued: list[Record] = []
    words: dict[str, list[Record]] = {}
    for job, notes in notes_by_job(gh, repo, run, bad):
        # A job a person or a newer commit cancelled in the queue ran on no machine either: the annotation tells them.
        if {"conclusion": "cancelled", "runner_id": 0, "steps": 0}.items() <= job.items():
            if any(str(note.get("message")).startswith(NO_MACHINE) for note in notes):
                queued.append(job)
        elif job.get("conclusion") == "failure":
            for word in {str(note.get("message")) for note in notes if note.get("title") == FAILURE_TITLE}:
                words.setdefault(word, []).append(job)
    return Stopped(sorted(queued, key=lambda job: moment(job["completed_at"])), words, len(bad))


def closed(run: Record, again: datetime) -> bool:
    """True when GitHub will not run this run again at that time."""
    return again >= moment(run.get("created_at")) + REOPENED or run["run_attempt"] > RERUNS


def start(gh: Gh, repo: str, run: Record, jobs: list[Record], bad: int) -> str:
    """Start these jobs again, with those that depend on them and no other that failed.

    GitHub takes one request for a run that has ended: for one job, or for every one that failed. So they start together
    when nothing else is wrong with the run, and one at a time otherwise: the end of each attempt wakes this program.
    """
    together = 1 < len(jobs) == bad
    again = f"runs/{run['id']}/rerun-failed-jobs" if together else f"jobs/{jobs[0]['id']}/rerun"
    gh([f"repos/{repo}/actions/{again}", "--method", "POST"])
    left = 0 if together else len(jobs) - 1
    return f"attempt {run['run_attempt'] + 1} started" + (f", {left} more after it" if left else "")


def queue_again(gh: Gh, repo: str, run: Record, found: Stopped, now: datetime) -> str:
    """Ask for a machine again."""
    if closed(run, now):
        return f"run {run['id']}: no machine, {NO_MORE}"
    return f"run {run['id']}: GitHub gave a job no machine: {start(gh, repo, run, found.queued, found.bad)}"


def on_open_pull(gh: Gh, repo: str, run: Record) -> bool:
    """True when a pull request is open on the head of this run: no one waits for another one."""
    head = run.get("head_sha")
    if not isinstance(head, str) or not runs_module.SHA.fullmatch(head):
        raise runs_module.RunsError("protocol")
    jq = ".[] | {state, head: .head.sha}"
    pulls = rows(gh([f"repos/{repo}/commits/{head}/pulls?per_page={PER_PAGE}", "--paginate", "--jq", jq]))
    return any({"state": "open", "head": head}.items() <= pull.items() for pull in pulls)


def requeued(gh: Gh, repo: str, run: Record, last: datetime, now: datetime) -> str | None:
    """Start the job of a pull request that GitHub gave no machine again."""
    if moment(run.get("updated_at")) < last:
        return None
    found = stopped(gh, repo, run)
    return queue_again(gh, repo, run, found, now) if found.queued and on_open_pull(gh, repo, run) else None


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
    # GitHub gives its times to the second: a run that ended in the second the last sweep began may have been too late for
    # it. One it started again is no failure now, so nothing is started twice. The end of a wait is computed, and that
    # sweep saw the one of its own second.
    if not (last <= ended or last < again <= now):
        return None
    found = stopped(gh, repo, run)
    if found.queued:
        return queue_again(gh, repo, run, found, now) if last <= ended else None
    jobs = found.words.get(TIME_SPENT, [])
    if jobs:
        again = ended
    else:
        jobs = [job for word in sorted(UNREACHED) for job in found.words.get(word, [])]
    if not jobs:
        return None
    head = reviewed_head(run)
    if head is not None and runs_module.pull_of(gh, repo, head) is None:
        return None
    state, next_step = "pending", f"runs again after {written(again)}"
    if closed(run, again):
        state, next_step = "failure", NO_MORE
    elif again <= now:
        next_step = start(gh, repo, run, jobs, found.bad)
    if head is not None and run.get("path") == REVIEW:
        set_wait(gh, repo, head, state, f"the model did not answer: {next_step}")
    return f"run {run['id']}: {next_step}"


def cleared(gh: Gh, repo: str, run: Record, last: datetime) -> str | None:
    """Clear the wait of a review that succeeded in a later attempt."""
    if run["run_attempt"] == 1 or moment(run.get("updated_at")) < last:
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
    review = REVIEW.rpartition("/")[2]
    # Each kind of run, and what is done for one of them.
    kinds: list[tuple[Asked, Callable[[Record], str | None]]] = [
        (Asked(MAIN_RUNS, "failure"), lambda run: retry(gh, repo, run, last, now)),
        (Asked(PULL_RUNS, "failure"), lambda run: requeued(gh, repo, run, last, now)),
        (Asked(MAIN_RUNS, "success", review), lambda run: cleared(gh, repo, run, last)),
    ]
    for asked, act in kinds:
        for run in ended_runs(gh, repo, asked, since, now):
            try:
                done = act(run)
            except (runs_module.RunsError, subprocess.SubprocessError) as error:
                yield False, f"::error title=Job retry::run {run['id']}: {type(error).__name__}"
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
