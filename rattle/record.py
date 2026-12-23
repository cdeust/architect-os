"""What rattle/prove.sh proves, the name of its record, and whether a run has proved it (docs/design/journal/430.md).

  record.py export <folder>   refuses inputs that git holds as anything but files, or that differ from the commit; writes
                              the folder rattle/ of the commit there and prints the name of the record of the inputs
  record.py ask <name>        prints `done` when a run of main has proved these very files, else `needed`

The inputs are all that can change the answer of prove.sh: this folder, which has the script, what it fetches and the
tables, and the file that reads the tables. The name is a digest of what git says of each: its mode, its path, and the
digest of its bytes. What is proved is written from those same bytes, so no attribute, filter or file beside the commit
comes between the name and the proof.

Any run can leave an artifact of any name: a record only says which run to look at. GitHub says where that run comes from,
whether its proof succeeded, and the tree of its commit, whose inputs are named here as those of this one are.

What each of these decides is in rattle/tables/proof_record.tsv, which a proved program printed. Only the standard library,
and always `python3 -I`: without it Python imports a file of the working directory first.
"""

from __future__ import annotations

import hashlib
import json
import os
import runpy
import subprocess
import sys
from collections.abc import Iterable, Iterator
from pathlib import Path
from typing import Any, NamedTuple

FOLDER = Path(__file__).resolve().parent
ROOT = FOLDER.parent
READER = ".github/claude/decisions.py"
INPUTS = (FOLDER.name, READER)
decide = runpy.run_path(str(ROOT / READER))["decide"]
# The runs of main: a push, or the merge chain (pipeline-after-merge.yml), of the one entry of the gate on that branch.
EVENTS = ("push", "workflow_dispatch")
WORKFLOW = ".github/workflows/gate-push.yml"
# `<job of the entry> / <job of gate-run.yml> / <job of gate-proof.yml>`.
JOB = "gate / gate-linux-proof / proof"


class Entry(NamedTuple):
    """A path of a commit, as git lists it."""

    path: str
    mode: str
    blob: str


def git(*arguments: str, stdin: bytes = b"") -> bytes:
    command = ["git", "-C", str(ROOT), *arguments]
    return subprocess.run(command, input=stdin, stdout=subprocess.PIPE, check=True).stdout


def is_input(path: str) -> bool:
    return path in INPUTS or path.startswith(f"{FOLDER.name}/")


def committed() -> list[Entry]:
    """The inputs at HEAD. Each line is `<mode> <type> <digest>`, a tab and the path."""
    rows = git("ls-tree", "-r", "-z", "--full-tree", "HEAD", "--", *INPUTS).decode().split("\0")
    listed = (row.partition("\t") for row in rows if row)
    return [Entry(path, *said.split(" ")[::2]) for said, _, path in listed]


def name_of(entries: Iterable[Entry]) -> str:
    text = "".join(f"{mode} {blob} {path}\0" for path, mode, blob in sorted(entries))
    return f"rattle-proof-{hashlib.sha256(text.encode()).hexdigest()}"


def refuse(entries: list[Entry]) -> None:
    for path, mode, _ in entries:
        if decide("proof_record", "entry", is_file=mode == "100644", is_program=mode == "100755") != "counted":
            sys.exit(f"rattle: {path} has the mode {mode}: an input of the proof is a file")
    if changed := git("status", "--porcelain", "--untracked-files=all", "--", *INPUTS).decode():
        sys.exit(f"rattle: the proof is that of a commit, and these are not in it:\n{changed}")


def export(folder: Path) -> str:
    entries = committed()
    refuse(entries)
    for path, _, blob in entries:
        if path != READER:
            file = folder / path
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(git("cat-file", "blob", blob))
    return name_of(entries)


class Actions:
    """The runs of the repository, through `gh`."""

    def __init__(self, repository: str) -> None:
        self.repository = repository

    def get(self, path: str) -> Any:
        command = ["gh", "api", f"repos/{self.repository}/{path}"]
        return json.loads(subprocess.run(command, stdout=subprocess.PIPE, check=True).stdout)

    def pages(self, path: str, key: str) -> Iterator[dict[str, Any]]:
        page = 1
        while listed := self.get(f"actions/{path}&per_page=100&page={page}")[key]:
            yield from listed
            page += 1

    def tree(self, commit: str) -> list[Entry] | None:
        """The inputs at a commit, none when GitHub does not give the whole of its tree."""
        tree = self.get(f"git/trees/{commit}?recursive=1")
        if tree["truncated"]:
            return None
        return [
            Entry(it["path"], it["mode"], it["sha"])
            for it in tree["tree"]
            if it["type"] != "tree" and is_input(it["path"])
        ]

    def is_kept(self, name: str, origin: dict[str, Any]) -> bool:
        """Whether the run that left a record under that name proved these files. What costs a request is a function."""
        run = origin["id"]
        said: dict[str, Any] = {}

        def of_run(field: str) -> Any:
            said.update(said or self.get(f"actions/runs/{run}"))
            return said[field]

        def proved() -> bool:
            jobs = self.pages(f"runs/{run}/jobs?filter=all", "jobs")
            return any(job["name"] == JOB and job["conclusion"] == "success" for job in jobs)

        def same_files() -> bool:
            entries = self.tree(origin["head_sha"])
            return entries is not None and name_of(entries) == name

        answer = decide(
            "proof_record",
            "receipt",
            same_repository=origin["head_repository_id"] == origin["repository_id"],
            same_branch=origin["head_branch"] == "main",
            known_event=lambda: of_run("event") in EVENTS,
            known_workflow=lambda: of_run("path") == WORKFLOW,
            proved=proved,
            same_files=same_files,
        )
        return answer == "kept"


def ask(name: str, repository: str) -> str:
    actions = Actions(repository)
    try:
        origins = {
            it["workflow_run"]["id"]: it["workflow_run"] for it in actions.pages(f"artifacts?name={name}", "artifacts")
        }
        kept = any(actions.is_kept(name, origin) for origin in origins.values())
    except subprocess.CalledProcessError:
        print("rattle: GitHub does not say whether main has proved these files", file=sys.stderr)
        kept = False
    return decide("proof_record", "proof", kept=kept)


if __name__ == "__main__":
    match sys.argv[1:]:
        case ["export", folder]:
            print(export(Path(folder)))
        case ["ask", name]:
            print(ask(name, os.environ["GITHUB_REPOSITORY"]))
        case _:
            sys.exit(__doc__)
