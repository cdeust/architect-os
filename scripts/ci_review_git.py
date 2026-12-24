#!/usr/bin/env python3
"""Read the commits of a pull request with git, without checking anything of them out (docs/design/journal/429.md).

GitHub presents no diff over 300 files or 20,000 lines, and gives the content of one file for each request of the
thousand a job may make in an hour. So git reads the change: the commits compared are fetched without their history
into a bare repository outside the checkout. No attribute of the pull request is read, so no `.gitattributes` hides a
file from the diff. What git itself does not show, because it takes a file for binary, is ci_review_shown.py's.

A failure of git keeps the program, its exit code and whether a server answered it, and no byte of its output. Only the
standard library.

Sources: https://docs.github.com/en/repositories/creating-and-managing-repositories/repository-limits#diff-limits
https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
"""

from __future__ import annotations

import base64
import importlib.util
import os
import re
import subprocess
from pathlib import Path
from typing import NamedTuple

# Python runs the readers of this file with -I, which leaves no directory where `import` looks.
_spec = importlib.util.spec_from_file_location(
    "silence", Path(__file__).resolve().parents[1] / ".github" / "claude" / "silence.py"
)
assert _spec is not None and _spec.loader is not None
silence = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(silence)

# source: git's object model: the mode of a file that no one may run, of a submodule, of the side of a diff without the
# file, and the tree that holds nothing.
FILE_MODE = "100644"
SUBMODULE_MODE = "160000"
ABSENT_MODE = "000000"
EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"
# A server that sends less than a byte a second for as long as one call of `gh` may take has gone silent, and git ends
# there. No time is set for an answer that comes, however long it is.
# source: https://git-scm.com/docs/git-config, `http.lowSpeedLimit` (bytes a second) and `http.lowSpeedTime`
LOW_SPEED = {"http.lowSpeedLimit": "1", "http.lowSpeedTime": "120"}


class Failed(Exception):
    """gh or git failed; only the program, its exit code and whether it is for want of an answer are kept."""

    def __init__(self, program: str, code: int, silent: bool = False) -> None:
        super().__init__(program, code)
        self.program = program
        self.code = code
        self.silent = silent


class Change(NamedTuple):
    """One file the pull request changes: its path, the one it had, its status, and its two versions, at the head and
    where the diff starts."""

    path: str
    was: str
    status: str
    mode: str
    blob: str
    old_mode: str
    old_blob: str


def text_of(data: bytes) -> str:
    """Bytes as text. A byte that is not UTF-8 is no character, so it is never taken for a control."""
    return data.decode("utf-8", errors="surrogateescape")


class Git:
    """A bare repository that holds the two commits compared, and reads no configuration of the machine."""

    def __init__(self, directory: Path) -> None:
        self.directory = directory
        self.env = {
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            "HOME": str(directory),
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_TERMINAL_PROMPT": "0",
        }
        self.run("init", "--quiet", "--bare", str(directory))

    def run(self, *args: str, given: bytes = b"", **more: str) -> bytes:
        # The attributes of the empty tree, none: those of the pull request would choose what the diff shows.
        command = ["git", f"--git-dir={self.directory}", f"--attr-source={EMPTY_TREE}", *args]
        try:
            done = subprocess.run(command, input=given, capture_output=True, env={**self.env, **more})
        except OSError:
            raise Failed("git", -1) from None
        if done.returncode != 0:
            raise Failed("git", done.returncode, silence.no_service(done.stderr.decode("utf-8", "replace")))
        return done.stdout

    def fetch(self, server: str, repo: str, token: str, commits: list[str]) -> None:
        """The commits with their files and without their history. The token goes by the environment, as a header."""
        basic = base64.b64encode(f"x-access-token:{token}".encode()).decode()
        settings = {f"http.{server}/.extraheader": f"AUTHORIZATION: basic {basic}", **LOW_SPEED}
        given = {"GIT_CONFIG_COUNT": str(len(settings))}
        for place, (key, value) in enumerate(settings.items()):
            given |= {f"GIT_CONFIG_KEY_{place}": key, f"GIT_CONFIG_VALUE_{place}": value}
        self.run("fetch", "--quiet", "--no-tags", "--depth=1", f"{server}/{repo}", *commits, **given)

    def changes(self, base: str, head: str) -> list[Change]:
        """The files that differ, in the order of the diff."""
        fields = self.run("diff", "--raw", "--no-abbrev", "-z", "-M", base, head).split(b"\0")[:-1]
        found = []
        while fields:
            old_mode, mode, old_blob, blob, status = fields.pop(0).decode().lstrip(":").split(" ")
            was = text_of(fields.pop(0))
            path = text_of(fields.pop(0)) if status[0] == "R" else was
            found.append(Change(path, was, status[0], mode, blob, old_mode, old_blob))
        return found

    def binaries(self, base: str, head: str) -> list[bool]:
        """Whether git takes each file that differs for binary, in the order of the diff, and so shows no line of it."""
        fields = self.run("diff", "--numstat", "-z", "-M", base, head).split(b"\0")[:-1]
        found = []
        while fields:
            added, _, path = fields.pop(0).split(b"\t", 2)
            if not path:  # a file that was renamed: its two names follow
                del fields[:2]
            found.append(added == b"-")
        return found

    def diff(self, base: str, head: str, *more: str) -> bytes:
        shown = ["-M", "--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/"]
        return self.run("-c", "core.quotePath=false", "diff", *shown, *more, base, head)

    def blobs(self, names: list[str]) -> dict[str, bytes]:
        """The content of each blob."""
        answer = self.run("cat-file", "--batch", given="".join(name + "\n" for name in names).encode())
        found, at = {}, 0
        for name in names:
            end = answer.index(b"\n", at)
            size = int(answer[at:end].split(b" ")[2])
            found[name] = answer[end + 1 : end + 1 + size]
            at = end + 1 + size + 1
        return found


def sections(diff: bytes, changes: list[Change]) -> list[bytes]:
    """The diff of each file. A line of a file never begins as the line that opens one: it has its mark before it."""
    found = [section for section in re.split(rb"^(?=diff --git )", diff, flags=re.MULTILINE) if section]
    # A file that changes of type, into a link for instance, is shown as removed, then as added.
    counts = [2 if change.status == "T" else 1 for change in changes]
    if len(found) != sum(counts):
        raise SystemExit("the diff does not have one section for each file it changes")
    return [b"".join(found.pop(0) for _ in range(count)) for count in counts]
