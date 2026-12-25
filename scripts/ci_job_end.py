"""What one job of a run came to, for ci_job_retry.py, which loads this file by its path (docs/design/journal/426.md).

The facts are read here: the end that GitHub gives of the job, its steps, its machine, the jobs beside it, those of its
name in the attempts before, and what is written on each. What they come to is proved (rattle/job_retry): `echo` says
what a job that repeats others is red for, `fault` whether its failure is that of GitHub, `job` the kind of its end.

Sources: https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run
https://docs.github.com/en/rest/checks/runs#list-check-run-annotations
"""

from __future__ import annotations

import importlib.util
import re
from collections.abc import Callable
from functools import cache, cached_property
from pathlib import Path
from typing import Any, NamedTuple

# Python runs the reader of this file with -I, which leaves no directory where `import` looks: the file that says of whom
# a run is, is loaded by its path, with the one reader of the review runs.
_spec = importlib.util.spec_from_file_location("ci_run_awaited", Path(__file__).with_name("ci_run_awaited.py"))
assert _spec is not None and _spec.loader is not None
awaited_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(awaited_module)
runs_module = awaited_module.runs_module
WORKFLOWS = awaited_module.WORKFLOWS

Record = dict[str, Any]
Gh = Callable[[list[str]], str]
rows, no_service = runs_module.rows, runs_module.silence.no_service
decisions = runs_module.decisions

FAILURE_TITLE = "Claude session failure"
# The title and the word of a program that GitHub left without an answer (SILENCE of .github/claude/silence.py).
NO_ANSWER = ("No answer", "GITHUB")
# The titles and the words that say that a job got no answer: of the model, a limit of the account (429), an overload or
# an error of the API (5xx), and the word of a hosted stage, whose session holds either (scripts/hosted-spec.mjs); of
# GitHub. Every other one needs a person: the credential, the account, the request.
UNREACHED = ((FAILURE_TITLE, "RATE_LIMIT"), (FAILURE_TITLE, "PROVIDER"), (FAILURE_TITLE, "UNREACHED"), NO_ANSWER)
# The word of a hosted stage longer than the six hours GitHub gives a job.
TIME_SPENT = ((FAILURE_TITLE, "TIME_SPENT"),)
# How the annotation of a job that GitHub gave no machine begins, read on the run 51252698831 of 23 December 2026.
NO_MACHINE = "The job was not acquired by Runner"
# And of a job whose machine it lost, read on the run 51539066578 of 24 December 2026: "The hosted runner lost
# communication with the server."; what the runner says when its machine is shut down (https://github.com/actions/runner,
# src/Runner.Worker/JobRunner.cs); and what GitHub says of a job that it cancels itself, read on five jobs of the runs
# 30151389714 and 30157313780 of ai-architect-mcp-codebase, 25 July 2026.
LOST = (
    "The hosted runner ",
    "The runner has received a shutdown signal",
    "GitHub Actions has encountered an internal error when running your job",
)
# The line of a workflow that makes a step ask a service: an action of GitHub, which asks again by itself before it fails,
# or a script of the gate that reads what other jobs left. The runner writes the error of the first; the second writes
# NO_ANSWER.
ASKING = re.compile(r"^uses: actions/|^run: sh tools/runtime/gate-job\.sh -- sh tools/test-gate/fetch-[a-z-]+\.sh ")
# The step GitHub adds to a job before the others: it takes the actions from their repositories.
SET_UP = "Set up job"
# And the one it adds for an action that runs in a container, read on the run 45462430211 of ai-architect-mcp-codebase:
# "Pull ghcr.io/ossf/scorecard-action:v2.6.0".
PULL = re.compile(r"Pull \S+")


class Repeats(NamedTuple):
    """What a job repeats of others."""

    # The step with which it is red for them: failed there and nowhere else, it failed for none of its own.
    step: str
    # The names of these jobs, in a run.
    jobs: re.Pattern[str]
    # Whether the step asks GitHub what they came to. The run itself tells the others.
    asks: bool


# The jobs that repeat what others came to. job-retry.feature holds this table to the workflows.
AGGREGATES = {
    "gate-linux": Repeats("Repeat the Linux verdict of the called gate", re.compile("gate / gate-linux"), True),
    "gate-macos": Repeats("Repeat the macOS verdict of the called gate", re.compile("gate / gate-macos"), True),
    # The record of a proof is for the runs after this one: no job of this one waits for it.
    "gate / gate-linux": Repeats("Require all producers", re.compile("gate / gate-linux-(?!record$).+"), False),
    "Add the replays to the branch": Repeats(
        "Require that the branch owes nothing", re.compile("Read what the branch owes|Replay .+"), False
    ),
}
# The files whose runs start themselves again, with the job that does it.
RESTARTERS = {".github/workflows/pipeline-after-merge.yml": "decide-again"}
# The jobs that GitHub runs for the owner alone, by the file of their run and by their names in it. `github.triggering_actor`
# is "the username of the user that initiated the workflow run", of the last attempt: started again from here, such a job
# would be skipped, and its run would succeed with nothing done. job-retry.feature holds this table to the workflows.
# source: https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#github-context
OWNED = {
    ".github/workflows/intent-delivery.yml": re.compile("deliver-intent / .+"),
    ".github/workflows/pull-request-delivery.yml": re.compile("publish"),
    ".github/workflows/specimens.yml": re.compile("Read what the branch owes"),
}
# How a job ends that is not to be done again.
# source: https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run, `conclusion`
PASSED = ("success", "neutral", "skipped")
PER_PAGE = runs_module.PER_PAGE


@cache
def asking_steps() -> frozenset[str]:
    """The names of the steps that ask a service for something and say it when none answers (ASKING), in the workflows of
    this checkout. None of them reads what the commit does."""
    names = set()
    for path in WORKFLOWS.glob("*.yml"):
        for step in re.finditer(r"^( +)- (.*\n(?:\1  .*\n|\n)*)", path.read_text(encoding="utf-8"), re.MULTILINE):
            lines = step[2].replace(f"\n{step[1]}  ", "\n").splitlines()
            asked = next((line for line in lines if ASKING.search(line)), None)
            if asked is not None:
                named = next((line for line in lines if line.startswith("name: ")), None)
                # GitHub calls a step without a name by its action.
                names.add(named.removeprefix("name: ") if named else f"Run {asked.split()[1]}")
    return frozenset(names)


def asks(step: str) -> bool:
    """True for a step that only asks, for the end of one, and for what GitHub adds before the steps of a job."""
    return step == SET_UP or PULL.fullmatch(step) is not None or step.removeprefix("Post ") in asking_steps()


def jobs_of(gh: Gh, repo: str, run: Record, attempts: str) -> list[Record]:
    """The jobs of the run: of its last attempt ("latest"), or of every one ("all"), each with the number of its own."""
    # `steps` is optional in the answer of GitHub: a job without them has none that failed.
    # source: https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run, response schema
    fields = "id, name, run_attempt, conclusion, runner_id, completed_at, steps: (.steps | length)"
    jq = f'.jobs[] | {{{fields}, failed: [.steps[]? | select(.conclusion == "failure") | .name]}}'
    where = f"repos/{repo}/actions/runs/{run['id']}/jobs?filter={attempts}&per_page={PER_PAGE}"
    found = rows(gh([where, "--paginate", "--jq", jq]))
    if any(type(job.get(number)) is not int for job in found for number in ("id", "run_attempt")):
        raise runs_module.RunsError("protocol")
    return found


def notes_of(gh: Gh, repo: str, job: int) -> list[Record]:
    return rows(gh([f"repos/{repo}/check-runs/{job}/annotations", "--jq", ".[] | {title, message}"]))


class Attempts:
    """The jobs of a run: those of its last attempt, those of the ones before it, and what is written on each, read once
    and only when it is asked for.

    An attempt lists the jobs it did not run too, each a copy with another id, the times, the machine and the steps of
    the original and none of its annotations (run 51194495549, attempts 1 and 2, read on 23 December 2026). The original
    has them, and is no other job.
    """

    SAME = ("name", "completed_at", "conclusion", "runner_id", "steps")

    def __init__(self, gh: Gh, repo: str, run: Record) -> None:
        self.last = jobs_of(gh, repo, run, "latest")
        # The first attempt has none before it.
        self.every = cache(lambda: jobs_of(gh, repo, run, "all") if run["run_attempt"] > 1 else self.last)
        self.read = cache(lambda job: notes_of(gh, repo, job))

    def is_copy(self, one: Record, job: Record) -> bool:
        return all(one[key] == job[key] for key in self.SAME)

    def beside(self, job: Record) -> list[Record]:
        """The jobs of the attempt that lists this one."""
        if job in self.last:
            return self.last
        return [one for one in self.every() if one["run_attempt"] == job["run_attempt"]]

    def before(self, job: Record) -> list[Record]:
        """The jobs of its name that ran in the attempts before."""
        return [one for one in self.every() if one["name"] == job["name"] and not self.is_copy(one, job)]

    def notes(self, job: Record) -> list[Record]:
        return self.read(job["id"]) or [
            note
            for one in self.every()
            if one["id"] != job["id"] and self.is_copy(one, job)
            for note in self.read(one["id"])
        ]


class Job:
    """One job of a run, and what the table says it came to."""

    def __init__(self, attempts: Attempts, facts: Record, run: Record, ours: bool) -> None:
        self.attempts, self.facts, self.run, self.ours = attempts, facts, run, ours

    def begins(self, start: str | tuple[str, ...]) -> bool:
        """True when GitHub wrote on the job a line that begins so."""
        return any(str(note.get("message")).startswith(start) for note in self.attempts.notes(self.facts))

    def says(self, words: tuple[tuple[str, str], ...]) -> bool:
        """True when the job wrote one of these words, under its title."""
        return any((note.get("title"), note.get("message")) in words for note in self.attempts.notes(self.facts))

    def unserved(self) -> bool:
        """True when it is written on the job that a service did not answer one of its steps."""
        notes = self.attempts.notes(self.facts)
        return self.says((NO_ANSWER,)) or any(no_service(str(note.get("message"))) for note in notes)

    @cached_property
    def echo(self) -> str:
        """What the job is red for, as one that repeats what others came to."""
        repeats = AGGREGATES.get(self.facts["name"])
        others = [
            one["conclusion"]
            for one in self.attempts.beside(self.facts)
            if repeats is not None and repeats.jobs.fullmatch(one["name"])
        ]
        return str(
            decisions.decide(
                "job_retry",
                "echo",
                there_alone=repeats is not None and self.facts["failed"] == [repeats.step],
                one_failed=any(conclusion != "success" for conclusion in others),
                some_there=bool(others),
                asks_github=repeats is not None and repeats.asks,
            )
        )

    def lost(self) -> bool:
        """True when the failure of the job is that of its machine, or of a service that did not answer."""
        failed = self.facts["failed"]
        fault = decisions.decide(
            "job_retry",
            "fault",
            has_failed_step=bool(failed),
            of_this_repository=self.ours,
            unread=lambda: self.echo == "unread",
            first_asked=bool(failed) and asks(failed[0]),
            service_silent=self.unserved,
            machine_lost=lambda: self.begins(LOST),
        )
        return bool(fault == "theirs")

    def lost_before(self) -> bool:
        """True when a job of this name was lost in an attempt before this one."""
        earlier = [Job(self.attempts, one, self.run, self.ours) for one in self.attempts.before(self.facts)]
        return any(one.kind(lost_before=False) == "lost" for one in earlier)

    def kind(self, lost_before: bool | None = None) -> str:
        """What the table says the job came to. `lost_before` is read, unless it is given: whether the job was lost, and
        not whether it was lost again, asks nothing of the attempts before its own."""
        job, path = self.facts, self.run["path"]
        # A job that its own run starts again is none of this program's, nor one that the owner alone may start: nothing it
        # says is a cause here.
        owned = path in OWNED and OWNED[path].fullmatch(job["name"]) is not None
        mine = RESTARTERS.get(path) in (None, job["name"]) and not owned
        return str(
            decisions.decide(
                "job_retry",
                "job",
                passed=job["conclusion"] in PASSED,
                failed=job["conclusion"] == "failure",
                only_waited=lambda: self.echo == "others",
                cancelled=job["conclusion"] == "cancelled",
                has_no_runner=job["runner_id"] == 0,
                has_no_step=job["steps"] == 0,
                # A job a person or a newer commit cancelled in the queue ran on no machine either: the annotation tells.
                no_machine=lambda: mine and self.begins(NO_MACHINE),
                was_lost=lambda: mine and self.lost(),
                lost_before=self.lost_before if lost_before is None else lost_before,
                says_time=lambda: mine and self.says(TIME_SPENT),
                says_unreached=lambda: mine and self.says(UNREACHED),
            )
        )
