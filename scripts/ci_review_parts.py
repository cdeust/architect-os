#!/usr/bin/env python3
"""Divide the diff of a pull request into parts, one for each session that reviews it (docs/design/journal/429.md).

`ci_review_input.py` writes the input of a review once, for the whole pull request. A session of Claude reads about a
million tokens, and a pull request has no size: so the diff is divided, and nothing of it is left out. A part holds
whole files, side by side in the order of the diff, so that those of one directory stay together. A file whose diff is
larger than a part goes on in the next ones, cut between two lines, each piece with the head of the file and the
numbers of its own lines, as a hunk of git has them. A line that no session can be shown at once is written as several.

  ci_review_parts.py take <part>   gives a session its part, in the `review-input/` of the working directory: pr.diff
                                   and files.txt become those of the part, and the whole ones go under whole/. An
                                   input of one part is left as it is.

Only the standard library.
"""

from __future__ import annotations

import re
import shutil
import sys
from pathlib import Path

# How much of the diff one session answers for: it divides the work, and refuses nothing.
# source: the part of the recurring scan, which one session reads whole (tools/watch/scans.json, `sessionBytes`).
PART_BYTES = 512 * 1024
# "A matrix will generate a maximum of 256 jobs per workflow run." Past them, a part holds more.
# source: https://docs.github.com/en/actions/reference/limits
MATRIX = 256
# The longest line of a diff, in bytes. The Read tool of Claude Code gives 25,000 tokens at most, and nothing of a line
# that has more, whatever part of the file it is asked for: such a line was in the diff, and nobody could read it. A
# token has one byte at least; what is left of the 25,000 is for the number of the line and the words below.
# source: measured on 24 December 2026 with Claude Code 2.1.357. Read of one line of 194,702 bytes, by its number:
# "File content (89780 tokens) exceeds maximum allowed tokens (25000)".
LINE_BYTES = 24 * 1024
# How the rest of a longer one starts. Git begins a line of a hunk with a blank, "+", "-" or, for its one remark, "\ No
# newline at end of file", so no line of a file can pass for it.
GOES_ON = b"\\ the line before goes on: "
# What a session is told of them, before a diff that has one.
LONG = (
    b"# A line here is too long to be read at once. It is written as several: each one after the first starts with "
    b'"' + GOES_ON + b'", which is no byte of the file and no line of its own.\n'
)
HUNK = re.compile(rb"@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*\n)")
LINE = re.compile(rb"[^\n]*\n|[^\n]+$")

# A file of the diff, or a piece of one: its path, and its text.
Piece = tuple[str, bytes]


def said(part: int, count: int) -> bytes:
    """The first line of the diff of a part: what a session holds, and where the rest is."""
    return (
        f"# PART {part} OF {count}: this is the diff of the files of review-input/files.txt, and your answer is for "
        "them; the first or the last one may go on in the part beside. Other sessions answer for the other parts. "
        "review-input/whole/pr.diff holds the whole diff, to follow what a change here does elsewhere.\n"
    ).encode()


def readable(text: bytes) -> bytes:
    """The text, with each line of more than LINE_BYTES written as several, cut between two characters."""

    def cut(line: re.Match[bytes]) -> bytes:
        rest, pieces = line[0], []
        while len(rest) > LINE_BYTES:
            at = LINE_BYTES
            # A byte 10xxxxxx goes on with a character of UTF-8, which has four at most.
            # source: https://www.rfc-editor.org/rfc/rfc3629#section-3
            while rest[at] & 0xC0 == 0x80 and at > LINE_BYTES - 3:
                at -= 1
            pieces.append(rest[:at])
            rest = rest[at:]
        return (b"\n" + GOES_ON).join([*pieces, rest])

    return re.sub(rb"[^\n]{%d,}" % (LINE_BYTES + 1), cut, text)


def told(diff: bytes) -> bytes:
    """What a readable diff opens with, when a line of it is written as several."""
    return LONG if b"\n" + GOES_ON in diff else b""


def _numbers(start: int, count: int) -> bytes:
    """One side of the head of a hunk. A side without a line is numbered by the line before it, as git does."""
    return b"%d,%d" % (start if count else start - 1, count)


def pieces(section: bytes, room: int) -> list[bytes]:
    """The diff of one file, in pieces of `room` bytes of lines at most, or of one line."""
    if len(section) <= room:
        return [section]
    opening, found = b"", []
    lines: list[bytes] = []
    size = old = new = 0
    rest = b"\n"

    def close() -> None:
        nonlocal old, new, size, lines
        if not lines:
            return
        before = sum(line[:1] in b" -" for line in lines)
        after = sum(line[:1] in b" +" for line in lines)
        head = b"@@ -%s +%s @@%s" % (_numbers(old, before), _numbers(new, after), rest)
        found.append(opening + head + b"".join(lines))
        old, new, size, lines = old + before, new + after, 0, []

    for line in LINE.findall(section):
        hunk = HUNK.match(line)
        if hunk:
            close()
            old, new, rest = int(hunk[1]) or 1, int(hunk[2]) or 1, hunk[3]
        elif old == 0:
            opening += line
        else:
            # "\ No newline at end of file" says something of the line above it, and stays with it.
            if size + len(line) > room and (line.startswith(GOES_ON) or not line.startswith(b"\\")):
                close()
            lines.append(line)
            size += len(line)
    close()
    return found or [section]


def parts_of(files: list[Piece]) -> list[list[Piece]]:
    """What each session answers for: every line of the diff, once.

    A part holds PART_BYTES at most, or one piece. When that makes more parts than a matrix has jobs, a part holds
    twice as much, and again: a part that may hold everything is one part, so this ends.
    """
    room = PART_BYTES
    while True:
        parts: list[list[Piece]] = [[]]
        held = 0
        for path, section in files:
            for piece in pieces(section, room):
                if held and held + len(piece) > room:
                    parts.append([])
                    held = 0
                parts[-1].append((path, piece))
                held += len(piece)
        if len(parts) <= MATRIX:
            return parts
        room *= 2


def write(files: list[Piece], names: list[str], out: Path) -> int:
    """Writes the diff of each part and the names of its files, when there is more than one; how many there are."""
    parts = parts_of(files)
    if len(parts) > 1:
        shown = dict(zip((path for path, _ in files), names))
        (out / "parts").mkdir()
        for number, held in enumerate(parts, start=1):
            diff = b"".join(piece for _, piece in held)
            (out / "parts" / f"{number}.diff").write_bytes(said(number, len(parts)) + told(diff) + diff)
            listed = "".join(shown[path] + "\n" for path in dict.fromkeys(path for path, _ in held))
            (out / "parts" / f"{number}.txt").write_text(listed, encoding="utf-8")
    return len(parts)


def take(out: Path, part: str) -> None:
    """Gives the session its part: the names the prompt of a review reads are those of the part."""
    parts = out / "parts"
    if not parts.is_dir():
        if part != "1":
            raise SystemExit("the input of the review has one part")
        return
    given = [(parts / f"{part}.diff", "pr.diff"), (parts / f"{part}.txt", "files.txt")]
    if not part.isdigit() or not all(file.is_file() for file, _ in given):
        raise SystemExit("the input of the review has no such part")
    (out / "whole").mkdir()
    for file, name in given:
        (out / name).rename(out / "whole" / name)
        file.rename(out / name)
    shutil.rmtree(parts)


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] != "take":
        raise SystemExit("usage: ci_review_parts.py take <part>")
    take(Path("review-input"), sys.argv[2])
