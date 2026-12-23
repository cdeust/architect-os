"""What rattle/prove.sh proves, the name of its record, and the run that proved it before (docs/design/journal/430.md).

  record.py export <judged> <folder>   writes there what is proved of the repository <judged>, the pins of its toolchain
                                       included, and prints the name of the record; refuses what it does not know, a
                                       claim that lets a program do more than print, and a weakened set that changes
                                       more than sources
  record.py ask <name>                 prints `done <run>` when that run of main proved these very files, else `needed`

Two commits are read. The one that is judged brings the programs. The one that judges brings this script and the four
other files of JUDGE: in the gate it is the commit of main that the gate runs from, so what decides that a proof may be
left out is never brought by the change under judgement.

The name is a digest of what git says of the files of both: the mode, the path and the digest of the bytes. What is proved
is written from those same bytes, so no attribute, filter or file beside the commit comes between the name and the proof.

Any run can leave an artifact of any name: a record only says which run to look at. GitHub says where that run comes from,
whether its job proved, and the tree of its commit, whose files are named here as these are.

What each of these decides is in rattle/tables/proof_record.tsv, which a proved program printed. Only the standard library,
and always `python3 -I`: without it Python imports a file of the working directory first.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import runpy
import subprocess
import sys
from collections.abc import Iterable, Iterator
from pathlib import Path
from typing import Any, NamedTuple

FOLDER = Path(__file__).resolve().parent
ROOT = FOLDER.parent
READER = ".github/claude/decisions.py"
JUDGE = (READER, *(f"rattle/{name}" for name in ("pins.json", "prove.sh", "record.py", "tables/proof_record.tsv")))
decide = runpy.run_path(str(ROOT / READER))["decide"]

# A program is a crate with src/main.rt, and what the programs share a crate with src/lib.rt.
CRATE = r"rattle/(?P<crate>[a-z][a-z0-9_]*)"
SOURCE = re.compile(rf"{CRATE}/(?:src/.+\.rt|(?:specs|proofs)/.+\.antt)")
BUILD = re.compile(rf"{CRATE}/BUILD\.bazel")
TABLE = re.compile(r"rattle/tables/[a-z][a-z0-9_]*\.tsv")
WEAKENED = re.compile(r"rattle/weakened/[a-z][a-z0-9-]*\.patch")
# What the toolchain reads of the folder: each pin gives the SHA-256 of the two files.
MODULES = ("MODULE.bazel", "MODULE.bazel.lock")
# prove.sh gives Bazel by its digest, and no other wrapper is run.
HELD = (*(path for path in JUDGE if path != READER), *(f"rattle/{name}" for name in (*MODULES, ".bazelversion")))

# The build file of a crate is one of these two texts: another could leave out its proof, or allow it an axiom
# (`proved` and `axioms` of rattle_binary, bazel/rules.bzl of Rattle).
LIBRARY = """\
load("@rattle//bazel:rules.bzl", "rattle_library")

rattle_library(
    name = "{crate}",
    visibility = ["//visibility:public"],
    deps = ["@rattle//library/std"],
)
"""
BINARY = """\
load("@rattle//bazel:rules.bzl", "rattle_binary")

rattle_binary(
    name = "{crate}",
    deps = [
{shared}        "@rattle//library/std",
    ],
)
"""

# What a program may do is in its claim, and its build fails unless `main` has that very claim: it writes its table on the
# standard output, and makes no other call to the system. A pin gives the SHA-256 of the two texts that say so, that of
# the claim with `<program>` for the name of the program, which no source can hold. The proofs of a program begin with these lines, so the claim is checked.
CLAIM = "rattle/{crate}/proofs/Guarantee.antt"
PRINTING = "rattle/decision_table/specs/Lib.antt"
PROOFS = "rattle/{crate}/proofs/Lib.antt"
CLAIMED = """\
from RattleGenerated.Prelude use ThisTarget
mod proofs ⦃this_target : ThisTarget⦄ where

mod Guarantee
"""

# The runs of main: a push, or the merge chain (pipeline-after-merge.yml), of the one entry of the gate on that branch.
EVENTS = ("push", "workflow_dispatch")
WORKFLOW = ".github/workflows/gate-push.yml"
# `<job of the entry> / <job of gate-run.yml> / <job of gate-proof.yml>`, and its step that runs after a proof alone.
JOB = "gate / gate-linux-proof / proof"
STEP = "Keep the record of what main proved"


class Entry(NamedTuple):
    """A path of a commit, as git lists it."""

    path: str
    mode: str
    blob: str


def is_judging(path: str) -> bool:
    return path in JUDGE


def is_judged(path: str) -> bool:
    return path.startswith("rattle/")


def git(root: Path, *arguments: str) -> bytes:
    return subprocess.run(["git", "-C", str(root), *arguments], stdout=subprocess.PIPE, check=True).stdout


def committed(root: Path, *paths: str) -> list[Entry]:
    """What HEAD has of these paths. Each line is `<mode> <type> <digest>`, a tab and the path."""
    if changed := git(root, "status", "--porcelain", "--untracked-files=all", "--", *paths).decode():
        sys.exit(f"rattle: the proof is that of a commit, and these are not in it:\n{changed}")
    rows = git(root, "ls-tree", "-r", "-z", "--full-tree", "HEAD", "--", *paths).decode().split("\0")
    listed = (row.partition("\t") for row in rows if row)
    return [Entry(path, *said.split(" ")[::2]) for said, _, path in listed]


def name_of(judging: Iterable[Entry], judged: Iterable[Entry]) -> str:
    text = "".join(
        f"{side} {mode} {blob} {path}\0"
        for side, entries in (("judging", judging), ("judged", judged))
        for path, mode, blob in sorted(entries)
    )
    return f"rattle-proof-{hashlib.sha256(text.encode()).hexdigest()}"


class Judged:
    """The folder rattle/ of the commit that is judged."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.entries = committed(root, "rattle")
        self.blobs = {it.path: it.blob for it in self.entries}
        for path, mode, _ in self.entries:
            facts = {
                "has_a_place": path in HELD or any(kind.fullmatch(path) for kind in (SOURCE, BUILD, TABLE, WEAKENED)),
                "is_file": mode == "100644",
                "is_program": mode == "100755",
            }
            if decide("proof_record", "entry", **facts) != "counted":
                sys.exit(f"rattle: {path}, of the mode {mode}, is not a file that the proof knows")

    def read(self, path: str) -> bytes:
        return git(self.root, "cat-file", "blob", self.blobs[path])

    def text(self, path: str) -> str:
        """The text of a file, empty when the commit has none."""
        return self.read(path).decode() if path in self.blobs else ""

    def crates(self) -> tuple[list[str], list[str]]:
        """The names of the programs, and of what they share."""
        found = (kind.fullmatch(path) for path in self.blobs for kind in (SOURCE, BUILD))
        names = sorted({match["crate"] for match in found if match})
        shared = [crate for crate in names if f"rattle/{crate}/src/lib.rt" in self.blobs]
        return [crate for crate in names if crate not in shared], shared

    def check_builds(self) -> None:
        programs, shared = self.crates()
        listed = "".join(f'        "//{crate}",\n' for crate in shared)
        for form, crates in ((BINARY, programs), (LIBRARY, shared)):
            for crate in crates:
                text, path = form.format(crate=crate, shared=listed), f"rattle/{crate}/BUILD.bazel"
                if self.text(path) != text:
                    sys.exit(f"rattle: {path} must be, and be no more than:\n{text}")

    def check_claims(self, claim: dict[str, str]) -> None:
        said = {PRINTING: (self.text(PRINTING), claim["printing"])}
        for crate in self.crates()[0]:
            path = CLAIM.format(crate=crate)
            said[path] = (self.text(path).replace(f" Rattle.{crate}.", " Rattle.<program>."), claim["program"])
            if not self.text(PROOFS.format(crate=crate)).startswith(CLAIMED):
                sys.exit(f"rattle: {PROOFS.format(crate=crate)} must begin with:\n{CLAIMED}")
        for path, (text, expected) in said.items():
            if hashlib.sha256(text.encode()).hexdigest() != expected:
                sys.exit(f"rattle: {path} is not the claim of the toolchain: a program prints its table, and no more")

    def check_weakened(self, folder: Path) -> None:
        """Whether each weakened set, in the folder that was written, changes sources of the commit and nothing else."""
        for path in filter(WEAKENED.fullmatch, self.blobs):
            said = git(folder / "rattle", "apply", "--numstat", "-z", str(folder / path)).decode().split("\0")
            changed = [f"rattle/{row.rpartition(chr(9))[2]}" for row in said if row]
            made = git(folder / "rattle", "apply", "--summary", str(folder / path)).decode()
            if made or not all(it in self.blobs and SOURCE.fullmatch(it) for it in changed):
                sys.exit(f"rattle: {path} changes more than sources: {' '.join(changed)}\n{made}")

    def toolchain(self) -> dict[str, Any]:
        """The first pin of the judged commit, which must be one of those that the judging commit has."""
        pin = json.loads(self.read("rattle/pins.json"))[0]
        if pin not in json.loads((FOLDER / "pins.json").read_text(encoding="utf-8")):
            sys.exit("rattle: the first toolchain of rattle/pins.json is not one that main has: add it there first")
        for name in MODULES:
            if hashlib.sha256(self.read(f"rattle/{name}")).hexdigest() != pin["modules"][name]:
                sys.exit(f"rattle: rattle/{name} is not that of the toolchain")
        return pin


def export(root: Path, folder: Path) -> str:
    judged = Judged(root)
    judged.check_builds()
    pin = judged.toolchain()
    judged.check_claims(pin["claim"])
    for path in judged.blobs:
        file = folder / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(judged.read(path))
    judged.check_weakened(folder.resolve())
    (folder / "pins.json").write_text(json.dumps(pin), encoding="utf-8")
    return name_of(committed(ROOT, *JUDGE), judged.entries)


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

    def name_at(self, commit: str) -> str | None:
        """The name of the record at a commit of main, which judges itself; none without the whole of its tree."""
        tree = self.get(f"git/trees/{commit}?recursive=1")
        if tree["truncated"]:
            return None
        entries = [Entry(it["path"], it["mode"], it["sha"]) for it in tree["tree"] if it["type"] != "tree"]
        return name_of(
            [it for it in entries if is_judging(it.path)],
            [it for it in entries if is_judged(it.path)],
        )

    def is_kept(self, name: str, origin: dict[str, Any]) -> bool:
        """Whether the run that left a record under that name proved these files. What costs a request is a function."""
        run = origin["id"]
        said: dict[str, Any] = {}

        def of_run(field: str) -> Any:
            said.update(said or self.get(f"actions/runs/{run}"))
            return said[field]

        def proved() -> bool:
            return any(
                job["name"] == JOB
                and job["conclusion"] == "success"
                and any(step["name"] == STEP and step["conclusion"] == "success" for step in job["steps"])
                for job in self.pages(f"runs/{run}/jobs?filter=all", "jobs")
            )

        answer = decide(
            "proof_record",
            "receipt",
            same_repository=origin["head_repository_id"] == origin["repository_id"],
            same_branch=origin["head_branch"] == "main",
            known_event=lambda: of_run("event") in EVENTS,
            known_workflow=lambda: of_run("path") == WORKFLOW,
            proved=proved,
            same_files=lambda: self.name_at(origin["head_sha"]) == name,
        )
        return answer == "kept"


def ask(name: str, repository: str) -> str:
    actions = Actions(repository)
    kept = None
    try:
        origins = {
            it["workflow_run"]["id"]: it["workflow_run"] for it in actions.pages(f"artifacts?name={name}", "artifacts")
        }
        kept = next((run for run, origin in origins.items() if actions.is_kept(name, origin)), None)
    except subprocess.CalledProcessError:
        print("rattle: GitHub does not say whether main has proved these files", file=sys.stderr)
    said = decide("proof_record", "proof", kept=kept is not None)
    # prove.sh leaves out the proof only for a run that it can name.
    return f"{said} {kept}" if said == "done" else said


if __name__ == "__main__":
    match sys.argv[1:]:
        case ["export", root, folder]:
            print(export(Path(root).resolve(), Path(folder)))
        case ["ask", name]:
            print(ask(name, os.environ["GITHUB_REPOSITORY"]))
        case _:
            sys.exit(__doc__)
