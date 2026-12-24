"""Whether somebody waits for a run that failed, so that ci_job_retry.py starts it again (docs/design/journal/445.md).

What a run is for, its subject, is read in what GitHub says of the run:

- a run of a pull request, a fork's too, is waited for while that one is open on its commit;
- a review runs on main, and its title names the branch and the commit it reads: it is waited for while the pull request
  of that branch is open on that commit, under the rules by which it was admitted (ci_review_runs.py, `pull_of`);
- a stage of the loop, whose title names a branch and a commit too, and a run of any branch but main, are waited for
  while that branch is at that commit;
- a request to Claude names its issue, or its pull request, and is waited for while that one is open;
- any other run of main is waited for: it is for none of these.

A pull request is known by its branch: another branch can be put on the same commit. A branch can have a pull request
into each base, and one that was closed beside one that is open. So the gate writes the number of its own in its title,
and where a title has it, it tells them apart. That title is the word of the author of the branch, and what it changes
is whether the runs of that very branch start again; no merge reads it (rattle/gate_admission has the signed receipt).

Where a workflow lets a newer run cancel the older one, the older one is waited for no more: started again, it would
cancel the newer one, which stands for both. So is a review once a newer one was admitted for what it was to read.

Sources: https://docs.github.com/en/rest/pulls/pulls#list-pull-requests
https://docs.github.com/en/rest/issues/issues#get-an-issue
https://docs.github.com/en/rest/git/refs#list-matching-references
https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow
https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#concurrency
"""

from __future__ import annotations

import importlib.util
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import quote

# Python runs the readers of this file with -I, which leaves no directory where `import` looks.
_spec = importlib.util.spec_from_file_location("ci_review_runs", Path(__file__).with_name("ci_review_runs.py"))
assert _spec is not None and _spec.loader is not None
runs_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(runs_module)
WORKFLOWS = Path(__file__).resolve().parents[1] / ".github" / "workflows"

Record = dict[str, Any]
Gh = Callable[[list[str]], str]
rows = runs_module.rows

# The events whose run belongs to a pull request.
PULLS = ("pull_request", "pull_request_review")
# What the titles say that the workflows give to their runs (`run-name`). job-retry.feature holds each to its workflow.
GATE = "gate.yml"
GATED = re.compile(r"gate of #(\d+): .*", re.DOTALL)
REQUESTS = "claude.yml"
ASKED = re.compile(r"Claude Code for #(\d+)")
STAGES = "loop-stage.yml"
STAGED = "Loop stage "
# How a workflow says that a newer run cancels the older one of its group. job-retry.feature holds the workflows to it.
CANCELS = re.compile(r"^  cancel-in-progress: true$", re.MULTILINE)


def of_this(repo: str, run: Record) -> bool:
    """True for a run of files that someone who may write in this repository wrote, and not of a fork's."""
    return bool(run["head_repository"] == repo)


def of_main(repo: str, run: Record) -> bool:
    """True for a run of the files of the default branch.

    The branch of a run is a name: a pull request from the `main` of a fork has it too, and runs the files of its
    author. So may one from the default branch itself, whose run is one of the pull request.
    """
    return of_this(repo, run) and run["head_branch"] == runs_module.MAIN and run["event"] not in PULLS


def file_of(run: Record) -> str:
    return str(run["path"]).removeprefix(".github/workflows/")


def number_of(run: Record) -> int | None:
    """The number of the pull request of this run of the gate, by its title."""
    said = GATED.fullmatch(str(run["display_title"])) if file_of(run) == GATE else None
    return int(said[1]) if said else None


def review_of(run: Record) -> tuple[str, str] | None:
    """The branch and the head that a review reads, by its title; None for a run that reviews none."""
    if file_of(run) not in runs_module.REVIEWS or run["event"] != runs_module.EVENT:
        return None
    bound: tuple[str, str] | None = runs_module.bound_to(file_of(run), run["display_title"])
    return bound


def on_open_pull(gh: Gh, repo: str, run: Record) -> bool:
    """True when the pull request of this run is open on its commit."""
    # GitHub names no repository for a fork that is gone, and its pull request can change no more.
    if not isinstance(run["head_repository"], str):
        return False
    branch, number = run["head_branch"], number_of(run)
    asked = f"repos/{repo}/{runs_module.open_pulls(run['head_repository'].partition('/')[0], branch)}"
    pulls = rows(gh([asked, "--paginate", "--jq", ".[] | {number, state, branch: .head.ref, head: .head.sha}"]))
    this = {"state": "open", "branch": branch, "head": run["head_sha"]}
    return any(this.items() <= pull.items() and number in (None, pull["number"]) for pull in pulls)


def at_commit(gh: Gh, repo: str, branch: str, head: str) -> bool:
    """True when this branch is at this commit."""
    # None is an empty list, not an error, and a longer name that begins so is one too.
    refs = rows(gh([f"repos/{repo}/git/matching-refs/heads/{quote(branch)}", "--jq", ".[] | {ref, sha: .object.sha}"]))
    return {"ref": f"refs/heads/{branch}", "sha": head} in refs


def open_issue(gh: Gh, repo: str, number: str) -> bool:
    return rows(gh([f"repos/{repo}/issues/{number}", "--jq", "{state}"])) == [{"state": "open"}]


def subject_of(gh: Gh, repo: str, run: Record) -> Callable[[], bool] | None:
    """How to ask whether what the run is for is still there; None for a run that is for nothing that can go."""
    title = str(run["display_title"])
    if run["event"] in PULLS:
        return lambda: on_open_pull(gh, repo, run)
    if not of_main(repo, run):
        return lambda: at_commit(gh, repo, run["head_branch"], run["head_sha"])
    if file_of(run) == REQUESTS:
        asked = ASKED.fullmatch(title)
        return lambda: asked is not None and open_issue(gh, repo, asked[1])
    if file_of(run) == STAGES:
        staged = runs_module.BOUND.fullmatch(title.removeprefix(STAGED))
        return lambda: staged is not None and at_commit(gh, repo, staged["branch"], staged["head"])
    bound = review_of(run)
    return (lambda: runs_module.pull_of(gh, repo, *bound) is not None) if bound else None


def spent_like(gh: Gh, repo: str, run: Record) -> list[Record]:
    """The runs that this review's workflow spent on what this one is for: its head, or its pull request."""
    file, bound = file_of(run), review_of(run)
    if bound is None:
        return []
    of: str | int = bound[1]
    if runs_module.REVIEWS[file]["once"] != "head":
        pull = runs_module.pull_of(gh, repo, *bound)
        if pull is None:
            return []
        of = pull["number"]
    return [one for one in runs_module.review_runs(gh, repo, file, of) if runs_module.same_call(file, one, *bound)]


def cancelling(gh: Gh, repo: str, run: Record) -> list[Record]:
    """The runs of the same file and branch created since this one, where a newer one cancels the older."""
    path = WORKFLOWS / file_of(run)
    if not path.is_file() or CANCELS.search(path.read_text(encoding="utf-8")) is None:
        return []
    since = f"branch={quote(run['head_branch'], safe='')}&created=%3E%3D{run['created_at']}"
    query = f"repos/{repo}/actions/workflows/{path.name}/runs?{since}&per_page={runs_module.PER_PAGE}"
    fields = "id, event, path, display_title, head_repository: .head_repository.full_name"
    return rows(gh([query, "--paginate", "--jq", f".workflow_runs[] | {{{fields}}}"]))


def replaced(gh: Gh, repo: str, run: Record) -> bool:
    """True when a newer run stands for this one."""
    ours = number_of(run)

    def stands_in(other: Record) -> bool:
        place = runs_module.decisions.decide(
            "job_retry",
            "newer",
            began_later=other["id"] > run["id"],
            same_repository=other["head_repository"] == run["head_repository"],
            same_event=other["event"] == run["event"],
            of_another=None not in (ours, number_of(other)) and ours != number_of(other),
        )
        return bool(place == "stands_in")

    return any(map(stands_in, [*cancelling(gh, repo, run), *spent_like(gh, repo, run)]))


def awaited(gh: Gh, repo: str, run: Record) -> bool:
    """True when somebody waits for this run."""
    is_open = subject_of(gh, repo, run)
    interest = runs_module.decisions.decide(
        "job_retry",
        "run",
        has_subject=is_open is not None,
        of_this_repository=of_this(repo, run),
        replaced=lambda: replaced(gh, repo, run),
        subject_open=is_open or False,
    )
    return bool(interest == "awaited")
