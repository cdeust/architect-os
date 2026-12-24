#!/usr/bin/env python3
"""Write what a Claude review reads of a pull request, as data, without checking anything of it out.

Runs from the checkout of the default branch's commit, in the job `input` of claude-review.yml and of
claude-security-review.yml, before any model, with the job's read token and no other secret. The reviewer has no
shell and works in the default branch's checkout: the pull request reaches it only through the files this script
writes under `review-input/` (docs/design/journal/201.md).

  pr.diff      the diff of the pull request as GitHub presents it (CLAUDE.md, Conventions), whole
  files.txt    the paths it changes, one per line
  parts/       the diff of each part and the paths of its files, when there is more than one (ci_review_parts.py)
  head/        with HEAD_FILES=1: the pull request's version of each file it adds or changes
  REVIEW.md    with REVIEW_POLICY=1: the review policy, as the checkout this script runs from holds it

A pull request of any size is given whole, in parts, and one session answers for each part
(docs/design/journal/429.md). GitHub presents no diff over 300 files or 20,000 lines, and gives the content of one
file for each request of the thousand a job may make in an hour. So git reads both (ci_review_git.py): the two commits
GitHub compares for this pull request, its head and the merge base with the base GitHub recorded, are fetched into a
bare repository outside the checkout. No attribute of the pull request is read, so no `.gitattributes` hides a file from
the diff, and a file that git takes for binary is shown, or said not to be (ci_review_shown.py).

The diff is held against the list of the files GitHub gives for the pull request. A file that only one of the two
has is a cut, and so is a file that nobody reads: what the job is told of it is the decision `given` of the program
rattle/pull_review, in `complete` and `cut`, in fixed words and numbers: no path, no byte a pull request chose. The job that publishes renders `block` for a cut, whatever the reviewers answered
(.github/claude-review/publish.py), so an author obtains no approval of what was not read. That list stops at 3,000
files: past them it is held to be in the diff, which has no such end.

Every review reads the whole pull request: nothing here depends on an earlier review, and no diff "since the
previous review" is written. The action runs in agent mode, where the reviewer is given no comment of the pull
request, so a later review cannot know the Blockers of an earlier one; a diff narrowed to the last push would let a
commit beside a Blocker be approved (docs/design/journal/201.md, § 4).

A file of the head is never written under its own name. Claude Code loads some files by their name (CLAUDE.md, a
.claude directory, .mcp.json), wherever in its working directory they sit; a list of the names to refuse would be
open. So the names are made here, `head/0001`, `head/0002`, …, and `head/index.json` says which path each holds:
no name a pull request chooses reaches the disk. A binary is given as its bytes, and "binary" is no exemption, since
one byte of a file its author writes makes it so. A file the pull request removes has no version at the head, and a
submodule is a commit of another repository, which the diff names: the index says so of both.

The review policy is the one file here that is not of the pull request, and the one the reviewer follows. The action
restores CLAUDE.md and the .claude directory from the base of a pull request, not REVIEW.md
(src/github/operations/restore-config.ts at the pinned commit): a reviewer that read REVIEW.md in a tree of the head
would be held to the bar its author wrote. So the policy is copied from the working directory of this step, which is
the checkout of the default branch's commit of the run, the commit this script, the managed settings and CLAUDE.md
come from; it is never read from the pull request, which chooses its head and its base branch. A policy that is
absent, a link, not a regular file or not UTF-8 fails this step: no review runs without its bar, and the copy of the
head is never a fallback. The pull request's own REVIEW.md, when it changes one, is a file of head/ like any other
(docs/design/journal/210.md).

The head is the commit GitHub gave in the event (HEAD_SHA), and a verdict on it is one of its merge into the default
branch. Both are read before the diff, with the commit of the base that the diff starts from, and again after it: a
pull request whose head moved, or that was sent to another branch, fails this step. A new head has its own run.

A pull request that carries a terminal control character (ESC, or a C1 control such as CSI U+009B) in its diff, in
a file name or in a text file of its head is refused, by name and closed: nothing of it is given, `refused=true`
tells the job to run no model, and the cut says `the pull request carries terminal control bytes; strip them; no
review was made`, which the publisher renders as `block`: a diff that holds them is something a reader of a terminal
must not receive silently (docs/design/journal/232.md). A file that git takes for binary and that holds one is not
shown: that is a cut, unless it is an image or a font.

A failure of `gh` or of `git` exits non-zero with one named line, `CI_REVIEW_GH_FAILED` or `CI_REVIEW_GIT_FAILED`,
its exit code and no byte of its output: no traceback. Only the standard library.

Sources: https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request
https://docs.github.com/en/rest/pulls/pulls#list-pull-requests-files
https://docs.github.com/en/rest/commits/commits#compare-two-commits
https://docs.github.com/en/repositories/creating-and-managing-repositories/repository-limits#diff-limits
"""

from __future__ import annotations

import importlib.util
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
from collections.abc import Callable
from pathlib import Path
from typing import NamedTuple

# Python runs this file with -I, which keeps its directory off the import path: the files beside it are loaded by their
# path, the first here and the others by it.
_spec = importlib.util.spec_from_file_location("ci_review_shown", Path(__file__).with_name("ci_review_shown.py"))
assert _spec is not None and _spec.loader is not None
shown_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(shown_module)
parts_module = shown_module.loaded("ci_review_parts", Path(__file__).with_name("ci_review_parts.py"))
runs_module = shown_module.loaded("ci_review_runs", Path(__file__).with_name("ci_review_runs.py"))
decisions, git_module = shown_module.decisions, shown_module.git_module
controls, text_of = shown_module.controls, git_module.text_of
Failed, Change, Git = git_module.Failed, git_module.Change, git_module.Git

Gh = Callable[[list[str]], str]

SHA = re.compile(r"[0-9a-f]{40}")
# source: GitHub REST per_page maximum.
PER_PAGE = 100
# source: "Responses include a maximum of 3000 files", read 9 December 2026
# (https://docs.github.com/en/rest/pulls/pulls#list-pull-requests-files): a list that long may not be the whole one.
MAX_LISTED_FILES = 3000
POLICY = "REVIEW.md"
REMOVED = "removed by the pull request: no version at the head"
SUBMODULE = "a submodule: a commit of another repository, named in the diff"
STATUS = {"A": "added", "D": "removed", "M": "modified", "R": "renamed", "T": "changed"}
# The cut said for a pull request that carries terminal control bytes, in the publisher's alphabet; and the one line
# the reviewer is given in place of its diff.
ESCAPES = "the pull request carries terminal control bytes; strip them; no review was made"
REFUSED_DIFF = b"# REFUSED: the pull request carries terminal control bytes; nothing of it is given.\n"
# What the writer says of a pull request that is not, or no longer, the one it was asked for.
NOT_THE_SAME = {
    "moved": "the head of the pull request is not, or no longer, the commit this review was asked for",
    "elsewhere": "the pull request does not go, or no longer goes, to the default branch",
}
# source: operational bound on one `gh api` call, far above its usual second. A fetch has the limit of its job.
GH_TIMEOUT_SECONDS = 120


class Refused(Exception):
    """The pull request carries terminal control bytes: nothing of it is given."""


class Written(NamedTuple):
    """What was written of a pull request: its parts, how many of its files only the diff or the list of GitHub has,
    how many nobody reads, and whether it was refused."""

    parts: int
    differing: int = 0
    unread: int = 0
    refused: bool = False

    def given(self) -> str:
        """`whole`, `cut` or `refused`: the decision of rattle/pull_review."""
        facts = {"lists_agree": self.differing == 0, "some_unread": self.unread > 0, "has_controls": self.refused}
        return decisions.decide("pull_review", "given", **facts)

    def cut(self) -> str:
        """What was cut, in the publisher's alphabet; empty when nothing was."""
        if self.refused:
            return ESCAPES
        cuts = [
            (self.differing, "the diff and the list of github differ in {}"),
            (self.unread, "{} of no known type not displayed"),
        ]
        return "; ".join(said.format(f"{count} file{'s' if count > 1 else ''}") for count, said in cuts if count)


def binary(data: bytes) -> bool:
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        return True
    return False


def gh_api(args: list[str]) -> str:
    try:
        done = subprocess.run(["gh", "api", *args], capture_output=True, timeout=GH_TIMEOUT_SECONDS)
    except (OSError, subprocess.TimeoutExpired):
        raise Failed("gh", -1) from None
    if done.returncode != 0:
        raise Failed("gh", done.returncode)
    # A byte that is no text hides no other: a commit that holds one has not its form, a path is none of the diff.
    return done.stdout.decode("utf-8", "replace")


def base_of(gh: Gh, repo: str, pr: int, head: str) -> str:
    """The commit GitHub compares this pull request with, while it brings `head` into the default branch (`still` of
    rattle/review_request)."""
    said = gh([f"repos/{repo}/pulls/{pr}", "--jq", ".head.sha, .base.ref, .base.sha"])
    now, branch, base = [*said.split("\n"), "", "", ""][:3]
    if not SHA.fullmatch(now) or not SHA.fullmatch(base):
        raise SystemExit("the pull request does not have the documented shape")
    facts = {"of_this_head": now == head, "to_default": branch == runs_module.MAIN}
    answer = decisions.decide("review_request", "still", **facts)
    if answer != "same":
        raise SystemExit(NOT_THE_SAME[answer])
    return base


def merge_base(gh: Gh, repo: str, base: str, head: str) -> str:
    """Where the head left its base, as GitHub finds it: the diff of a pull request starts there."""
    found = gh([f"repos/{repo}/compare/{base}...{head}?per_page=1", "--jq", ".merge_base_commit.sha"]).strip()
    if not SHA.fullmatch(found):
        raise SystemExit("the comparison of the pull request does not have the documented shape")
    return found


def listed_files(gh: Gh, repo: str, pr: int) -> list[dict]:
    text = gh(
        [
            f"repos/{repo}/pulls/{pr}/files?per_page={PER_PAGE}",
            "--paginate",
            "--jq",
            ".[] | {filename, previous_filename}",
        ]
    )
    try:
        files = runs_module.rows(text)
    except ValueError:
        files = [{}]
    if any(not isinstance(file.get("filename"), str) for file in files):
        raise SystemExit("the files of the pull request do not have the documented shape")
    return files


def differing(listed: list[dict], changes: list[Change]) -> int:
    """How many paths only one of the two has: the list of GitHub, or the diff."""
    said = {name for file in listed for name in (file["filename"], file.get("previous_filename")) if name}
    held = {name for change in changes for name in (change.path, change.was)}
    return len(said - held if len(listed) >= MAX_LISTED_FILES else said ^ held)


def write_head(git: Git, changes: list[Change], out: Path) -> None:
    """The head version of each file the pull request leaves in the tree, under a name made here; the index."""
    out.mkdir()
    index = []
    kept = [change for change in changes if change.status != "D" and change.mode != git_module.SUBMODULE_MODE]
    contents = git.blobs([change.blob for change in kept])
    names = {change: f"{number:04d}" for number, change in enumerate(kept, start=1)}
    for change in changes:
        entry = {"path": change.path, "status": STATUS[change.status]}
        if change not in names:
            index.append({**entry, "file": None, "why": REMOVED if change.status == "D" else SUBMODULE})
            continue
        content = contents[change.blob]
        if not binary(content) and controls(content.decode("utf-8")):
            raise Refused()
        (out / names[change]).write_bytes(content)
        index.append({**entry, "file": f"review-input/head/{names[change]}", "why": None})
    (out / "index.json").write_text(json.dumps(index, indent=1) + "\n", encoding="utf-8")


def write_policy(checkout: Path, out: Path) -> None:
    """Copies the review policy of the checkout this step runs in, the default branch's; fails without a whole one."""
    refused = SystemExit(f"{POLICY} of the default branch is not a regular UTF-8 file")
    try:
        # O_NOFOLLOW: a link at this name is refused, not followed out of the checkout.
        descriptor = os.open(checkout / POLICY, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError:
        raise refused from None
    # Asked of the open descriptor, before any read: a directory, a pipe or a device is no policy.
    if not stat.S_ISREG(os.fstat(descriptor).st_mode):
        os.close(descriptor)
        raise refused
    with os.fdopen(descriptor, "rb") as policy:
        content = policy.read()
    if binary(content):
        raise refused
    (out / POLICY).write_bytes(content)


def shown(path: str) -> str:
    """A path on one line; one that could be read as two lines, or as none, is given as JSON writes it."""
    return path if path.isprintable() else json.dumps(path)


def write_diff(changes: list[Change], sections: list[bytes], out: Path) -> int:
    """The whole diff and the list of its files, then those of each part; how many parts there are."""
    names = [shown(change.path) for change in changes]
    (out / "files.txt").write_text("".join(name + "\n" for name in names), encoding="utf-8")
    files = [(change.path, parts_module.readable(section)) for change, section in zip(changes, sections)]
    diff = b"".join(section for _, section in files)
    (out / "pr.diff").write_bytes(parts_module.told(diff) + diff)
    return parts_module.write(files, names, out)


def refuse(out: Path) -> Written:
    """Nothing of the pull request stays in the input: the fixed line, no file of the head; the cut that says why."""
    for name in ("head", "parts"):
        for file in (out / name).glob("*"):
            file.unlink()
        if (out / name).is_dir():
            (out / name).rmdir()
    (out / "pr.diff").write_bytes(REFUSED_DIFF)
    (out / "files.txt").write_text("", encoding="utf-8")
    print(f"::error title=Claude review input::CI_REVIEW_DIFF_HAS_TERMINAL_ESCAPES: {ESCAPES}")
    return Written(0, refused=True)


def write_pull(gh: Gh, git: Git, env, tip: str, out: Path) -> Written:
    """Writes the pull request, in parts, its base being at `tip`; `Refused` when it carries a terminal control."""
    repo, head, pr = env["GH_REPO"], env["HEAD_SHA"], int(env["PR"])
    listed = listed_files(gh, repo, pr)
    base = merge_base(gh, repo, tip, head)
    git.fetch(env["GITHUB_SERVER_URL"], repo, env["GH_TOKEN"], [base, head])
    changes, sections, unread = shown_module.compared(git, base, head)
    # The names that the pull request leaves, as they are: the diff shows a control byte of a name as an escape of
    # printable characters. One that it takes away is on one line of the list, as JSON writes it.
    names = [change.path for change in changes if change.status != "D"]
    if any(controls(text) for text in [*names, *map(text_of, sections)]):
        raise Refused()
    parts = write_diff(changes, sections, out)
    if env.get("HEAD_FILES") == "1":
        write_head(git, changes, out / "head")
    return Written(parts, differing(listed, changes), unread)


def write_input(gh: Gh, env, out: Path) -> Written:
    """Writes the input; says how many parts it has and what was cut of the pull request."""
    repo = env["GH_REPO"]
    head = env["HEAD_SHA"]
    if not env["PR"].isdigit() or not SHA.fullmatch(head):
        raise SystemExit("PR is not a number or HEAD_SHA is not a commit")
    out.mkdir()
    # Before anything of the pull request is asked for: the policy depends on nothing a pull request writes.
    if env.get("REVIEW_POLICY") == "1":
        write_policy(Path.cwd(), out)
    tip = base_of(gh, repo, int(env["PR"]), head)
    with tempfile.TemporaryDirectory() as scratch:
        try:
            written = write_pull(gh, Git(Path(scratch)), env, tip, out)
        except Refused:
            return refuse(out)
    base_of(gh, repo, int(env["PR"]), head)
    return written


def main() -> int:
    """Writes the input, then says to the job whether it is the whole pull request; a cut is no failure of this step."""
    output = os.environ.get("GITHUB_OUTPUT")
    if not output:
        raise SystemExit("GITHUB_OUTPUT is not set: the job could not be told whether the input is complete")
    try:
        written = write_input(gh_api, os.environ, Path("review-input"))
    except Failed as failed:
        name = f"CI_REVIEW_{failed.program.upper()}_FAILED"
        print(f"::error title=Claude review input::{name}: {failed.program} exited {failed.code}")
        return 1
    given, cut = written.given(), written.cut()
    # `refused`: nothing of the pull request was given, so the job runs no model on this input and its run is no
    # review the budget counts (journal §232).
    told = {
        "complete": json.dumps(given == "whole"),
        "cut": cut,
        "refused": json.dumps(given == "refused"),
        "parts": json.dumps(list(range(1, written.parts + 1))),
    }
    with open(output, "a", encoding="utf-8") as handle:
        handle.writelines(f"{key}={value}\n" for key, value in told.items())
    if cut:
        note = f"review input incomplete: {cut}"
        print(f"::notice title=Claude review input::{note}")
        summary = os.environ.get("GITHUB_STEP_SUMMARY")
        if summary:
            with open(summary, "a", encoding="utf-8") as handle:
                handle.write(note + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
