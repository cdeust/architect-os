#!/usr/bin/env python3
"""Run again the jobs that stopped for want of an answer, of time, or of a machine, and not for what they judge.

Runs from the checkout of the default branch's commit, in job-retry.yml. A session ends without an
answer when the account has reached its limit or the API is overloaded: nothing is wrong with the work, and nothing else
starts it again. From 28 to 29 November 2026, 22 of 42 review runs failed so, and each pull request waited for a person.

Every job that runs a session says why it failed, in one fixed word, as an annotation (.github/claude/failure.py; a
hosted Spec, Plan or Build writes the same one). This program reads the failed runs, and asks GitHub to run again the
jobs of the default branch whose word is one of UNREACHED, with those that depend on them. A job that failed for what it
judged is never started again: a failure of the code stays one. The jobs that succeeded keep their outputs, so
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
a place in the queue costs nothing. GitHub takes one request for a run that has ended, for one job or for every failed
one: so the jobs that start again start together when each other one passed, or failed only for the jobs it waits for
(AGGREGATES), and one at a time beside a job that failed by itself, the end of each attempt waking this program for the
next.

A job can start and be lost: GitHub loses the machine in the middle of a step, and says it in an annotation (LOST); or
the first step that fails is one that only asks GitHub for something, a checkout, an artifact, a signature, the image of
an action (asks). Of the 478 runs of this repository that failed from 24 November to 24 December 2026, four were lost
so, and each waited for a person. Such a job starts again at once the first time. In a run that was started again
already it waits as the model does: a service that is down is not asked without an end, and a step of this kind that
fails for the commit after all costs a few attempts, each twice as far from the last.

Both hold for every run that somebody still waits for: of the default branch, of a pull request that is open on that
head, a fork's too, and of a push to a branch that is still there. What the jobs of another branch than the default one
write starts nothing. The name of a step is the word of its author too: it says that a job was lost only in a run of
this repository's own files, whose author may start the run again without this program. Who may not write here may not
("People with write permissions to a repository can re-run workflows in the repository", the page of REOPENED): in the
run of a fork a name would do it for them, so there only what GitHub itself says of the machine counts.

The merge chain starts a new run of itself when one of its jobs lost an answer of GitHub (pipeline-after-merge.yml,
docs/design/journal/445.md). So of a run of that file this program reads the job that does so and no other
(RESTARTERS): it asks GitHub and does nothing else, so what stopped it is an answer that did not come. It starts again
as a job that the model did not answer does.

What a job came to, why a run starts again, when, and what is asked for it are proved decisions (rattle/job_retry,
docs/design/journal/426.md): this program reads the facts, and the answers from the table it printed.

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
import re
import sys
from collections.abc import Callable, Iterator
from datetime import datetime, timedelta, timezone
from functools import cache
from pathlib import Path
from typing import Any, NamedTuple
from urllib.parse import quote

# Python runs this file with -I, which keeps its directory off the import path: the one reader of the review runs
# is loaded by its path, beside this file.
_spec = importlib.util.spec_from_file_location("ci_review_runs", Path(__file__).with_name("ci_review_runs.py"))
assert _spec is not None and _spec.loader is not None
runs_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(runs_module)
WORKFLOWS = Path(__file__).parents[1] / ".github/workflows"

Record = dict[str, Any]
Gh = Callable[[list[str]], str]
gh_api = runs_module.gh_api
decisions = runs_module.decisions

SELF = "job-retry.yml"
REVIEW = ".github/workflows/claude-review.yml"
FAILURE_TITLE = "Claude session failure"
# The words that say the model did not answer: a limit of the account (429), an overload or an error of the API (5xx),
# and the one of a hosted stage, whose session holds either (scripts/hosted-spec.mjs). Every other one needs a person:
# the credential, the account, the request.
UNREACHED = frozenset({"RATE_LIMIT", "PROVIDER", "UNREACHED"})
# The word of a hosted stage longer than the six hours GitHub gives a job.
TIME_SPENT = frozenset({"TIME_SPENT"})
# How the annotation of a job that GitHub gave no machine begins, read on the run 51252698831 of 23 December 2026.
NO_MACHINE = "The job was not acquired by Runner"
# And of a job whose machine it lost, read on the run 51539066578 of 24 December 2026: "The hosted runner lost
# communication with the server."
LOST = "The hosted runner "
# The step GitHub adds to a job before the others: it takes the actions from their repositories.
SET_UP = "Set up job"
# And the one it adds for an action that runs in a container, read on the run 45462430211 of ai-architect-mcp-codebase:
# "Pull ghcr.io/ossf/scorecard-action:v2.6.0".
PULL = re.compile(r"Pull \S+")
# The jobs that repeat what others came to, and the step with which each is red for them. Failed there and nowhere else,
# it failed for the others and not for the commit. job-retry.feature holds this table to the workflows.
AGGREGATES = {
    "gate-linux": "Repeat the Linux verdict of the called gate",
    "gate-macos": "Repeat the macOS verdict of the called gate",
    "gate / gate-linux": "Require all producers",
    "Add the replays to the branch": "Require that the branch owes nothing",
}
# The files whose runs start themselves again, with the job that does it.
RESTARTERS = {".github/workflows/pipeline-after-merge.yml": "decide-again"}
# What is said of a run, by the cause for which it starts again.
CAUSES = {
    "machine": "GitHub gave a job no machine",
    "loss": "GitHub lost a job",
    "outage": "GitHub lost a job again",
    "time": "a stage is longer than a job",
    "model": "the model did not answer",
}
UNANSWERED = "GitHub did not answer"
# The causes that may last: the run waits before it starts again.
WAITS = ("model", "outage")
# Which runs a sweep asks GitHub for: every one, or those of the default branch.
EVERY_RUN: dict[str, str] = {}
MAIN_RUNS = {"branch": runs_module.MAIN}
# The events whose run belongs to a pull request.
PULLS = ("pull_request", "pull_request_review")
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
    # Read again: a filter the API dropped would let a run in.
    return [run for run in found if run.get("conclusion") == asked.conclusion]


def of_this(repo: str, run: Record) -> bool:
    """True for a run of files that someone who may write in this repository wrote, and not of a fork's."""
    return run["head_repository"] == repo


def of_main(repo: str, run: Record) -> bool:
    """True for a run of the files of the default branch.

    The branch of a run is a name: a pull request from the `main` of a fork has it too, and runs the files of its
    author. So may one from the default branch itself, whose run is one of the pull request.
    """
    return of_this(repo, run) and run["head_branch"] == runs_module.MAIN and run["event"] not in PULLS


@cache
def asking_steps() -> frozenset[str]:
    """The names of the steps that only ask a service for something: those of the actions of GitHub, in the workflows of
    this checkout. None of them reads what the commit does, and each asks again by itself before it fails."""
    names = set()
    for path in WORKFLOWS.glob("*.yml"):
        for step in re.finditer(r"^( +)- (.*\n(?:\1  .*\n|\n)*)", path.read_text(encoding="utf-8"), re.MULTILINE):
            lines = step[2].replace(f"\n{step[1]}  ", "\n").splitlines()
            action = next((line for line in lines if line.startswith("uses: actions/")), None)
            if action is not None:
                named = next((line for line in lines if line.startswith("name: ")), None)
                # GitHub calls a step without a name by its action.
                names.add(named.removeprefix("name: ") if named else f"Run {action.split()[1]}")
    return frozenset(names)


def asks(step: str) -> bool:
    """True for a step that only asks, for the end of one, and for what GitHub adds before the steps of a job."""
    return step == SET_UP or PULL.fullmatch(step) is not None or step.removeprefix("Post ") in asking_steps()


def last_sweep(gh: Gh, repo: str) -> datetime | None:
    query = f"branch={runs_module.MAIN}&status=success&per_page=1"
    found = rows(gh([f"repos/{repo}/actions/workflows/{SELF}/runs?{query}", "--jq", ".workflow_runs[] | {created_at}"]))
    return moment(found[0].get("created_at")) if found else None


def jobs_of(gh: Gh, repo: str, run: Record, attempts: str) -> list[Record]:
    """The jobs of the run: of its last attempt ("latest"), or of every one ("all")."""
    # `steps` is optional in the answer of GitHub: a job without them has none that failed.
    # source: https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run, response schema
    fields = "id, name, conclusion, runner_id, completed_at, steps: (.steps | length)"
    jq = f'.jobs[] | {{{fields}, failed: [.steps[]? | select(.conclusion == "failure") | .name]}}'
    where = f"repos/{repo}/actions/runs/{run['id']}/jobs?filter={attempts}&per_page={PER_PAGE}"
    found = rows(gh([where, "--paginate", "--jq", jq]))
    if any(type(job.get("id")) is not int for job in found):
        raise runs_module.RunsError("protocol")
    return found


def notes_of(gh: Gh, repo: str, job: Record) -> list[Record]:
    return rows(gh([f"repos/{repo}/check-runs/{job['id']}/annotations", "--jq", ".[] | {title, message}"]))


def kinds_of(gh: Gh, repo: str, run: Record) -> list[tuple[str, Record]]:
    """What each job of the last attempt came to, by the table.

    An attempt lists the jobs it did not run too, each a copy with another id, the times of the original and none of its
    annotations (run 51194495549, attempts 1 and 2, read on 23 December 2026). The original has them.
    """
    every = cache(lambda: jobs_of(gh, repo, run, "all"))
    restarter = RESTARTERS.get(run["path"])
    same = ("name", "completed_at", "conclusion")

    def kind(job: Record) -> str:
        @cache
        def notes() -> list[Record]:
            found = notes_of(gh, repo, job)
            if found or run["run_attempt"] == 1:
                return found
            originals = [one for one in every() if one["id"] != job["id"] and all(one[key] == job[key] for key in same)]
            return [note for one in originals for note in notes_of(gh, repo, one)]

        # A job that its own run starts again is none of this program's: nothing it says is a cause here.
        mine = restarter is None or job["name"] == restarter

        def says(words: frozenset[str]) -> bool:
            return any(note.get("title") == FAILURE_TITLE and note.get("message") in words for note in notes())

        def wrote(start: str) -> bool:
            return any(str(note.get("message")).startswith(start) for note in notes())

        def was_lost() -> bool:
            failed = job["failed"]
            fault = decisions.decide(
                "job_retry",
                "fault",
                has_failed_step=bool(failed),
                of_this_repository=of_this(repo, run),
                first_asked=bool(failed) and asks(failed[0]),
                machine_lost=lambda: wrote(LOST),
            )
            return fault == "theirs"

        return decisions.decide(
            "job_retry",
            "job",
            passed=job["conclusion"] in PASSED,
            failed=job["conclusion"] == "failure",
            only_waited=job["failed"] == [AGGREGATES.get(job["name"])],
            cancelled=job["conclusion"] == "cancelled",
            has_no_runner=job["runner_id"] == 0,
            has_no_step=job["steps"] == 0,
            # A job a person or a newer commit cancelled in the queue ran on no machine either: the annotation tells them.
            no_machine=lambda: mine and wrote(NO_MACHINE),
            was_lost=lambda: mine and was_lost(),
            says_time=lambda: mine and says(TIME_SPENT),
            says_unreached=lambda: mine and (restarter is not None or says(UNREACHED)),
        )

    return [(kind(job), job) for job in jobs_of(gh, repo, run, "latest")]


class Again(NamedTuple):
    """Why a run starts again, and what is asked for it."""

    cause: str
    # The jobs that have this cause, the one that has waited longest first.
    jobs: list[Record]
    # Whether one request starts them all, and no other job.
    together: bool


def again_of(gh: Gh, repo: str, run: Record) -> Again:
    kinds = kinds_of(gh, repo, run)
    some = {kind for kind, _ in kinds}
    cause = decisions.decide(
        "job_retry",
        "cause",
        # What a job writes is the word of the author of its branch.
        of_main=of_main(repo, run),
        ran_again=run["run_attempt"] > 1,
        some_queued="queued" in some,
        some_lost="lost" in some,
        some_spent="spent" in some,
        some_unanswered="unanswered" in some,
    )
    wanted = {"machine": "queued", "loss": "lost", "outage": "lost", "time": "spent", "model": "unanswered"}.get(cause)
    jobs = sorted((job for kind, job in kinds if kind == wanted), key=lambda job: moment(job["completed_at"]))
    others = some - {"done", "waited", wanted}
    asked = decisions.decide("job_retry", "request", several=len(jobs) > 1, some_other=bool(others))
    return Again(cause, jobs, asked == "all_failed")


def start(gh: Gh, repo: str, run: Record, again: Again) -> str:
    """Start these jobs again, with those that depend on them."""
    jobs, together = again.jobs, again.together
    asked = f"runs/{run['id']}/rerun-failed-jobs" if together else f"jobs/{jobs[0]['id']}/rerun"
    gh([f"repos/{repo}/actions/{asked}", "--method", "POST"])
    left = 0 if together else len(jobs) - 1
    return f"attempt {run['run_attempt'] + 1} started" + (f", {left} more after it" if left else "")


def on_open_pull(gh: Gh, repo: str, run: Record) -> bool:
    """True when a pull request is open on the head of this run."""
    head = run.get("head_sha")
    if not isinstance(head, str) or not runs_module.SHA.fullmatch(head):
        raise runs_module.RunsError("protocol")
    jq = ".[] | {state, head: .head.sha}"
    pulls = rows(gh([f"repos/{repo}/commits/{head}/pulls?per_page={PER_PAGE}", "--paginate", "--jq", jq]))
    return any({"state": "open", "head": head}.items() <= pull.items() for pull in pulls)


def on_its_branch(gh: Gh, repo: str, run: Record) -> bool:
    """True when the branch of this run is still at its commit."""
    ref = f"heads/{run['head_branch']}"
    # source: https://docs.github.com/en/rest/git/refs#list-matching-references: none is an empty list, not an error,
    # and a longer name that begins so is one too.
    refs = rows(gh([f"repos/{repo}/git/matching-refs/{quote(ref)}", "--jq", ".[] | {ref, sha: .object.sha}"]))
    return {"ref": f"refs/{ref}", "sha": run["head_sha"]} in refs


def reviewed_head(run: Record) -> str | None:
    """The head a review speaks of, by its title; None for a run that reviews none."""
    file = str(run.get("path")).removeprefix(".github/workflows/")
    if file not in runs_module.REVIEWS or run.get("event") != runs_module.EVENT:
        return None
    bound = runs_module.bound_to(file, run.get("display_title"))
    return bound[1] if bound else None


def awaited(gh: Gh, repo: str, run: Record) -> bool:
    """False for a run of a pull request, the review of one, or a run of a branch, that has another head now or none."""
    if run["event"] in PULLS:
        return on_open_pull(gh, repo, run)
    if not of_main(repo, run):
        return on_its_branch(gh, repo, run)
    head = reviewed_head(run)
    return head is None or runs_module.pull_of(gh, repo, head) is not None


def set_wait(gh: Gh, repo: str, head: str, state: str, description: str) -> None:
    fields = {"state": state, "context": CONTEXT, "description": description}
    endpoint = f"repos/{repo}/statuses/{head}"
    gh([endpoint, "--method", "POST", *(part for field in fields.items() for part in ("-f", "=".join(field)))])


def waiting(gh: Gh, repo: str, head: str) -> bool:
    """True when the latest status this script wrote on the head says that the review waits."""
    jq = f'.statuses[] | select(.context == "{CONTEXT}") | {{state}}'
    return [row.get("state") for row in rows(gh([f"repos/{repo}/commits/{head}/status", "--jq", jq]))] == ["pending"]


def retry(gh: Gh, repo: str, run: Record, last: datetime, now: datetime) -> str | None:
    """Start one failed run again, or say when it starts, or that a person has to. None when nothing is to do."""
    created, ended = moment(run.get("created_at")), moment(run.get("updated_at"))
    wait_end = ended + (ended - created)
    again = cache(lambda: again_of(gh, repo, run))

    def closed() -> bool:
        """True when GitHub will not run this run again at the moment it would start."""
        at = wait_end if again().cause in WAITS else now
        return at >= created + REOPENED or run["run_attempt"] > RERUNS

    turn = decisions.decide(
        "job_retry",
        "turn",
        # GitHub gives its times to the second: a run that ended in the second the last sweep began may have been too late
        # for it. One it started again is no failure now, so nothing is started twice. The end of a wait is computed, and
        # that sweep saw the one of its own second.
        ended_since=last <= ended,
        wait_ended_since=last < wait_end <= now,
        has_cause=lambda: again().cause != "none",
        waits=lambda: again().cause in WAITS,
        awaited=lambda: awaited(gh, repo, run),
        wait_over=wait_end <= now,
        closed=closed,
    )
    if turn == "leave":
        return None
    if turn == "start":
        step = start(gh, repo, run, again())
    else:
        step = NO_MORE if turn == "person" else f"runs again after {written(wait_end)}"
    cause = again().cause
    said = UNANSWERED if cause == "model" and run["path"] in RESTARTERS else CAUSES[cause]
    head = reviewed_head(run)
    if cause in WAITS and head is not None and run["path"] == REVIEW:
        set_wait(gh, repo, head, "failure" if turn == "person" else "pending", f"{said}: {step}")
    return f"run {run['id']}: {said}: {step}"


def cleared(gh: Gh, repo: str, run: Record, last: datetime) -> str | None:
    """Clear the wait of a review that succeeded in a later attempt."""
    head = reviewed_head(run)
    note = decisions.decide(
        "job_retry",
        "note",
        ran_again=run["run_attempt"] > 1,
        ended_since=last <= moment(run.get("updated_at")),
        said_to_wait=lambda: head is not None and waiting(gh, repo, head),
    )
    if head is None or note == "keep":
        return None
    set_wait(gh, repo, head, "success", "the review ran")
    return f"run {run['id']}: the review ran"


def sweep(gh: Gh, repo: str, now: datetime) -> Iterator[tuple[bool, str]]:
    """What was done for each run, and whether it could be: a run GitHub refuses to answer for, or answers in a form this
    program cannot read, stops no other one. It is named, and the sweep fails, so the next one reads it again."""
    since = now - REOPENED
    last = last_sweep(gh, repo) or since
    review = REVIEW.rpartition("/")[2]
    # Each kind of run, and what is done for one of them.
    kinds: list[tuple[Asked, Callable[[Record], str | None]]] = [
        (Asked(EVERY_RUN, "failure"), lambda run: retry(gh, repo, run, last, now)),
        (Asked(MAIN_RUNS, "success", review), lambda run: cleared(gh, repo, run, last)),
    ]
    for asked, act in kinds:
        for run in ended_runs(gh, repo, asked, since, now):
            try:
                done = act(run)
            except Exception as error:  # any: one kind left out would stop every later sweep at the same run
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
