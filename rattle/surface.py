"""What decides at a commit, and what would decide after a merge (docs/design/journal/430.md).

  surface.py merged <head> <run>   merges the commit <head> into main as it is now, in a repository of its own, and gives
                                   the step the commit of main, its surface, that of the merge, empty when the two
                                   conflict and that of no commit when its own list is not sound, and that of the commit
                                   of main that the run of this step takes its files from

rattle/surface.json lists the files and the folders that turn a fact into a decision: the programs, their tables, what
reads them, what asks them, and the workflows that call the proof and that merge. The surface of a commit is what git says
of the paths of its own list: the mode and the object of each. Two commits of the same surface take the same decisions.

The merge is made by git, and not read from GitHub: the test merge that GitHub keeps of a pull request can be that of an
older main. Only the standard library, and always `python3 -I`: without it Python imports a file of the working directory
first.
"""

from __future__ import annotations

import base64
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import overload

LIST = "rattle/surface.json"
# The surface of a merge whose own list is not sound. No commit has it: a surface has the folder of the programs.
UNSOUND = {LIST: "not the paths of this merge"}


@overload
def git(*arguments: str) -> str: ...
@overload
def git(*arguments: str, conflict: bool) -> str | None: ...
def git(*arguments: str, conflict: bool = False) -> str | None:
    """What git prints. With `conflict`, None when it ends in 1: the two sides of a merge conflict."""
    ended = subprocess.run(["git", *arguments], stdout=subprocess.PIPE, check=False)
    if conflict and ended.returncode == 1:
        return None
    ended.check_returncode()
    # The name of a file can be bytes that are no text: they stand for themselves, and no list in ASCII has them.
    return ended.stdout.decode(errors="surrogateescape")


def surface_of(repository: str, tree: str) -> dict[str, str]:
    """The surface of a commit or a tree; ValueError when its list is not one of paths that are there, in order.

    git is given none of these paths: what it refuses is then never what a list says, and ends in another error.
    """
    rows = git("-C", repository, "ls-tree", "-r", "-t", "-z", "--full-tree", tree).split("\0")
    entries = {path: entry.split(" ") for entry, _, path in (row.partition("\t") for row in rows if row)}
    listed = entries.get(LIST)
    if listed is None or listed[1] != "blob":
        raise ValueError(f"the commit has no file {LIST}")
    said = json.loads(git("-C", repository, "cat-file", "blob", listed[2]))
    if not isinstance(said, list) or not all(isinstance(path, str) and path.isascii() for path in said):
        raise ValueError(f"{LIST} is not a list of paths in ASCII")
    surface = {path: f"{mode} {held}" for path, (mode, _, held) in entries.items() if path in said}
    if "rattle" not in said or list(surface) != said:
        raise ValueError(f"{LIST} must have the folder rattle, and be paths of the commit in the order of git: {said}")
    return surface


def canonical(value: object) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


def after_merge(repository: str, tree: str) -> dict[str, str]:
    """The surface of a merge that git made. The branch can take a file away that main has listed since: the list of the
    merge is then not sound, and what no run proved together waits for the next gate run of the branch, as any other."""
    try:
        return surface_of(repository, tree)
    except ValueError as error:
        print(f"the merge: {error}", file=sys.stderr)
        return UNSOUND


def merged(head: str, run: str) -> dict[str, str]:
    """The commit of main as it is now, its surface, that of the merge of `head` into it, and that of `run`, one of main."""
    remote = f"{os.environ['GITHUB_SERVER_URL']}/{os.environ['GITHUB_REPOSITORY']}"
    # The token is in the environment of git alone: no argument and no file has it.
    basic = base64.b64encode(f"x-access-token:{os.environ['GH_TOKEN']}".encode()).decode()
    os.environ |= {
        "GIT_CONFIG_COUNT": "1",
        "GIT_CONFIG_KEY_0": f"http.{os.environ['GITHUB_SERVER_URL']}/.extraheader",
        "GIT_CONFIG_VALUE_0": f"AUTHORIZATION: basic {basic}",
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_TERMINAL_PROMPT": "0",
    }
    with tempfile.TemporaryDirectory() as folder:
        # The commits and the trees: git fetches the bytes of a file when both sides changed it.
        one_branch = ("--bare", "--quiet", "--no-tags", "--single-branch", "--branch", "main", "--filter=blob:none")
        git("clone", *one_branch, remote, folder)
        git("-C", folder, "fetch", "--quiet", "--no-tags", "origin", head)
        tree = git("-C", folder, "merge-tree", "--write-tree", "--no-messages", "main", head, conflict=True)
        return {
            "main_sha": git("-C", folder, "rev-parse", "main").strip(),
            "main_surface": canonical(surface_of(folder, "main")),
            "merged_surface": "" if tree is None else canonical(after_merge(folder, tree.strip())),
            "run_surface": canonical(surface_of(folder, run)),
        }


if __name__ == "__main__":
    match sys.argv[1:]:
        case ["merged", head, run]:
            given = merged(head, run)
            with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as output:
                output.writelines(f"{name}={value}\n" for name, value in given.items())
        case _:
            sys.exit(__doc__)
