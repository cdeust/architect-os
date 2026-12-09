#!/usr/bin/env python3
"""Find the pull request a review was asked for, count the reviews it already received, and apply the cap.

Runs from the checkout of the default branch's commit, in the first job of claude-review.yml and of
claude-security-review.yml, before the model. Those workflows run on `workflow_run`, from the files of the default
branch (docs/design/journal/201.md): the request that started them is a file of the pull request, so nothing of it
is believed but the head commit GitHub gives in the event. From that commit this script reads, by the API, the one
open pull request of this repository whose head it is (ci_review_runs.py, `pull_of`: no fork, no draft, not
Dependabot's). Without one, no review runs.

It then reads workflow-run metadata only: no content of the pull request, no comment. A review counts when its run
is a success of the default branch's file, bound by its title to the head branch of this pull request, created
since the pull request was, and its model step itself succeeded, so a run that skipped the model because the cap
was reached does not count (ADR-1119).

Writes `pr`, `round`, `cap` and `skip` to $GITHUB_OUTPUT, and nothing else of an earlier review: every review reads
the whole pull request, so no job is told which commit the previous one read (docs/design/journal/201.md, § 4).
`skip` is `false` only for a pull request found and under its cap. At the cap no further review runs: the accepted part merges, the rest leaves the pull
request for a refinement pull request with a new budget. For claude-review.yml the label `claude-rereview` raises
the cap by one (a fourth review, never a fifth), however long the label stays attached (ADR-1119). Any API or
protocol error exits non-zero: no silent fallback to "review".

Sources: https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow
https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run
"""

from __future__ import annotations

import importlib.util
import os
import sys
from pathlib import Path
from typing import Any

# Python runs this file with -I, which keeps its directory off the import path: the one reader of the review runs
# is loaded by its path, beside this file.
_spec = importlib.util.spec_from_file_location("ci_review_runs", Path(__file__).with_name("ci_review_runs.py"))
assert _spec is not None and _spec.loader is not None
runs_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(runs_module)

Record = dict[str, Any]
REVIEWS = runs_module.REVIEWS


def exhausted(file: str) -> str:
    names = REVIEWS[file]
    cap = names["cap"]
    more = f" The label {names['label']} allows one more review (ADR-1119)." if names["label"] else ""
    return (
        f"{cap} of {cap} reviews used. A further review is not run: merge the accepted "
        f"part, remove the rest from this PR and send it to a new refinement PR (new budget).{more}"
    )


def decide(reviews: list[Record], labels: list[str], file: str) -> Record:
    names = REVIEWS[file]
    count = len(reviews)
    # The label grants exactly one more review, however long it stays attached.
    allowed = names["cap"] + (1 if names["label"] is not None and names["label"] in labels else 0)
    return {
        "round": count + 1,
        "cap": names["cap"],
        "skip": "true" if count >= allowed else "false",
    }


def budget(gh, repo: str, file: str, head: str, run_id: int) -> Record:
    pull = runs_module.pull_of(gh, repo, head)
    if pull is None:
        return {"pr": "", "round": 0, "cap": REVIEWS[file]["cap"], "skip": "true"}
    earlier = [
        run
        for run in runs_module.review_runs(gh, repo, file, pull["created_at"])
        if run["id"] != run_id and run["branch"] == pull["branch"] and run.get("conclusion") == "success"
    ]
    reviews = [run for run in earlier if runs_module.ran_the_model(gh, repo, file, run)]
    return {"pr": pull["number"], **decide(reviews, pull["labels"], file)}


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
    file = env["REVIEW_FILE"]
    if file not in REVIEWS:
        raise SystemExit("REVIEW_FILE names no review")
    result = budget(runs_module.gh_api, env["GH_REPO"], file, env["HEAD_SHA"], int(env["RUN_ID"]))
    with open(output_file(env), "a", encoding="utf-8") as out:
        for key, value in result.items():
            out.write(f"{key}={value}\n")
    if result["pr"] == "":
        print("::notice title=Claude review not run::no open pull request of this repository has this head")
    elif result["skip"] == "true":
        print(f"::notice title=Claude review budget used::{exhausted(file)}")
    else:
        print(f"Claude review {result['round']} of {result['cap']}: go")
    return 0


if __name__ == "__main__":
    sys.exit(main())
