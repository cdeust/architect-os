#!/usr/bin/env python3
"""Write what a Claude review reads of a pull request, as data, without checking anything of it out.

Runs from the checkout of the default branch's commit, in the model job of claude-review.yml and of
claude-security-review.yml, before the model, with the job's read token and no other secret. The reviewer has no
shell and works in the default branch's checkout: the pull request reaches it only through the files this script
writes under `review-input/` (docs/design/journal/198.md).

  pr.diff      the diff of the pull request as GitHub presents it (CLAUDE.md, Conventions), bounded
  files.txt    the paths it changes, one per line
  since.diff   with REVIEWED_SHA: the change from the commit the previous review read to this head, bounded
  head/        with HEAD_FILES=1: the pull request's version of each file it adds or changes

A file of the head is never written under its own name. Claude Code loads some files by their name (CLAUDE.md, a
.claude directory, .mcp.json), wherever in its working directory they sit; a list of the names to refuse would be
open. So the names are made here, `head/0001`, `head/0002`, …, and `head/index.json` says which path each holds:
no name a pull request chooses reaches the disk.

The head is the commit GitHub gave in the event (HEAD_SHA). It is read again after the diff is written: a pull
request whose head moved meanwhile fails this step, and its new head has its own run.

Any API error exits non-zero. Only the standard library.

Sources: https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request
https://docs.github.com/en/rest/pulls/pulls#list-pull-requests-files
https://docs.github.com/en/rest/repos/contents#get-repository-content
https://docs.github.com/en/rest/commits/commits#compare-two-commits
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path
from urllib.parse import quote

Gh = Callable[[list[str]], bytes]

SHA = re.compile(r"[0-9a-f]{40}")
# source: operational bound, 1 MiB, far above a reviewable pull request of this repository.
MAX_DIFF_BYTES = 1024 * 1024
# source: operational bounds. A pull request of this repository changes tens of files; one source file is far
# below 512 KiB, and the whole of the head files stays below what a review can read.
MAX_HEAD_FILES = 200
MAX_HEAD_FILE_BYTES = 512 * 1024
MAX_HEAD_BYTES = 8 * 1024 * 1024
# source: GitHub REST per_page maximum.
PER_PAGE = 100
# source: operational bound on one `gh api` call, far above its usual second.
GH_TIMEOUT_SECONDS = 120
DIFF = "Accept: application/vnd.github.diff"
RAW = "Accept: application/vnd.github.raw"


def gh_api(args: list[str]) -> bytes:
    done = subprocess.run(["gh", "api", *args], capture_output=True, check=True, timeout=GH_TIMEOUT_SECONDS)
    return done.stdout


def bounded(diff: bytes, limit: int = MAX_DIFF_BYTES) -> tuple[bytes, bool]:
    """The diff, or its first bytes behind a line that says what was cut."""
    if len(diff) <= limit:
        return diff, False
    line = (
        f"# TRUNCATED: this diff has {len(diff)} bytes; only its first {limit} follow. "
        "The files after the cut are not reviewed.\n"
    )
    return line.encode() + diff[:limit], True


def head_of(gh: Gh, repo: str, pr: int) -> str:
    return gh([f"repos/{repo}/pulls/{pr}", "--jq", ".head.sha"]).decode().strip()


def changed_files(gh: Gh, repo: str, pr: int) -> list[dict]:
    text = gh(
        [f"repos/{repo}/pulls/{pr}/files?per_page={PER_PAGE}", "--paginate", "--jq", ".[] | {filename, status}"]
    ).decode()
    files = [json.loads(line) for line in text.splitlines() if line.strip()]
    if any(not isinstance(file, dict) or not isinstance(file.get("filename"), str) for file in files):
        raise SystemExit("the files of the pull request do not have the documented shape")
    return files


def write_head(gh: Gh, repo: str, head: str, files: list[dict], out: Path) -> list[dict]:
    """The head version of each file the pull request leaves in the tree, under a name made here; the index."""
    out.mkdir()
    index = []
    total = 0
    kept = [file for file in files if file.get("status") != "removed"]
    for number, file in enumerate(kept, start=1):
        entry = {"path": file["filename"], "status": file.get("status")}
        if number > MAX_HEAD_FILES:
            index.append({**entry, "file": None, "why": "more files than the review reads"})
            continue
        try:
            content = gh(["-H", RAW, f"repos/{repo}/contents/{quote(file['filename'])}?ref={head}"])
        except subprocess.CalledProcessError:
            # A submodule, a file above the size the API serves, a path GitHub refuses: said, not guessed.
            index.append({**entry, "file": None, "why": "GitHub did not give its content"})
            continue
        if len(content) > MAX_HEAD_FILE_BYTES or total + len(content) > MAX_HEAD_BYTES:
            index.append({**entry, "file": None, "why": "larger than the review reads"})
            continue
        name = f"{number:04d}"
        (out / name).write_bytes(content)
        total += len(content)
        index.append({**entry, "file": f"review-input/head/{name}", "why": None})
    (out / "index.json").write_text(json.dumps(index, indent=1) + "\n", encoding="utf-8")
    return index


def write_input(gh: Gh, env, out: Path) -> list[str]:
    repo = env["GH_REPO"]
    head = env["HEAD_SHA"]
    if not env["PR"].isdigit() or not SHA.fullmatch(head):
        raise SystemExit("PR is not a number or HEAD_SHA is not a commit")
    pr = int(env["PR"])
    notes = []
    out.mkdir()
    if head_of(gh, repo, pr) != head:
        raise SystemExit("the head of the pull request is no longer the commit this review was asked for")
    files = changed_files(gh, repo, pr)
    (out / "files.txt").write_text("".join(file["filename"] + "\n" for file in files), encoding="utf-8")
    diff, cut = bounded(gh(["-H", DIFF, f"repos/{repo}/pulls/{pr}"]))
    (out / "pr.diff").write_bytes(diff)
    if cut:
        notes.append(f"The diff review-input/pr.diff was cut: the review reads its first {MAX_DIFF_BYTES} bytes.")
    reviewed = env.get("REVIEWED_SHA", "")
    if SHA.fullmatch(reviewed):
        since, cut = bounded(gh(["-H", DIFF, f"repos/{repo}/compare/{reviewed}...{head}"]))
        (out / "since.diff").write_bytes(since)
        if cut:
            notes.append(
                f"The diff review-input/since.diff was cut: the review reads its first {MAX_DIFF_BYTES} bytes."
            )
    if env.get("HEAD_FILES") == "1":
        index = write_head(gh, repo, head, files, out / "head")
        missing = sum(1 for entry in index if entry["file"] is None)
        if missing:
            notes.append(f"{missing} files of the head are not given to the review (review-input/head/index.json).")
    if head_of(gh, repo, pr) != head:
        raise SystemExit("the head of the pull request moved while its diff was written")
    return notes


def main() -> int:
    notes = write_input(gh_api, os.environ, Path("review-input"))
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    for note in notes:
        print(f"::notice title=Claude review input::{note}")
        if summary:
            with open(summary, "a", encoding="utf-8") as handle:
                handle.write(note + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
