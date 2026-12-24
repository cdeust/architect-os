#!/usr/bin/env python3
"""Show a reviewer every line a pull request changes, and say of each file whose lines are not shown that they are not
(docs/design/journal/429.md).

Git shows no line of a file it takes for binary, and one NUL byte among the first 8,000 makes it take a script for one:
an author would hide a change with one byte. What becomes of such a file is the decision `display` of the program
rattle/pull_review, read from the table it printed (.github/claude/decisions.py):

  shown   its lines are in the diff, whatever its bytes are, unless they hold a terminal control character;
  named   each of its versions is an image or a font, by its first bytes, by its name and as a file no one may run, or
          the pull request removes it;
  unread  nobody reads it: the input is not whole, and the publisher blocks.

The diff says it of each such file, under the line that opens it: no line of a file begins with `#` in a diff, so only
this script writes one. An archive or a program is no image: a session sees its bytes, or a person has to look at it. An
image is named and its content is not read, whatever it carries; the line that would use it is in the diff. A NUL byte
is written ␀ (U+2400), wherever it is: ripgrep, which the sessions search with, shows no line of a file that holds one.
A terminal control character that the pull request takes out is written by its number, <U+001B>: its author can do
nothing more about it, and one that it adds or keeps refuses the pull request (ci_review_input.py).

Only the standard library.

Sources: https://git-scm.com/docs/gitattributes#_marking_files_as_binary
https://github.com/git/git/blob/v2.43.0/xdiff-interface.c, buffer_is_binary: a NUL among the first 8,000 bytes
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path
from typing import Any, NamedTuple


def loaded(name: str, file: Path) -> Any:
    """A script by its path: Python runs these with -I, which leaves none of them where `import` looks. One that is
    loaded already is given again, so that all speak of the same exceptions."""
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, file)
        assert spec is not None and spec.loader is not None
        sys.modules[name] = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(sys.modules[name])
    return sys.modules[name]


HERE = Path(__file__).resolve().parent
decisions = loaded("decisions", HERE.parent / ".github" / "claude" / "decisions.py")
git_module = loaded("ci_review_git", HERE / "ci_review_git.py")

# The characters that start a terminal control: ESC, and the C1 controls U+0080 to U+009F, the one-character forms
# of ESC Fe (CSI U+009B, OSC U+009D, DCS U+0090, ...), which a terminal may act on too.
# source: ECMA-48 (5th edition, 1991), 5.3 "Control functions" and 8.3, the C1 set; Unicode, General Category Cc.
# They are looked for as characters of the text, never as bytes: the byte 0x9B occurs inside ordinary UTF-8
# characters (ě, ś, ⚛, much CJK), which are no control.
CONTROL = frozenset(["\x1b", *(chr(code) for code in range(0x80, 0xA0))])
# The first bytes of an image or of a font, by the ends of the names it has.
# source: https://mimesniff.spec.whatwg.org/#matching-an-image-type-pattern and #matching-a-font-type-pattern. BMP is
# left out: two letters of the alphabet are its whole mark.
KNOWN = {
    (".png",): (b"\x89PNG\r\n\x1a\n",),
    (".jpg", ".jpeg"): (b"\xff\xd8\xff",),
    (".gif",): (b"GIF87a", b"GIF89a"),
    (".ico",): (b"\x00\x00\x01\x00",),
    (".ttf",): (b"\x00\x01\x00\x00",),
    (".otf",): (b"OTTO",),
    (".woff",): (b"wOFF",),
    (".woff2",): (b"wOF2",),
}
NUL, SEEN_NUL = b"\0", "␀".encode()

IMAGE = "NOT SHOWN: an image or a font, by its first bytes and by its name; its content is not read"
REMOVED = "NOT SHOWN: the pull request removes this file, and the default branch has it"
UNREAD = "NOT READ: a file of no known type, with terminal control characters among its bytes; the review blocks for it"
WITH_NUL = "each NUL byte of this file is written ␀ here"
WITH_CONTROL = "each terminal control character taken out of this file is written by its number here, as <U+001B>"
AS_TEXT = "the bytes of this file are shown as text"
SAME_BYTES = (
    "NOT SHOWN: the pull request changes the name or the mode of this file, and not its bytes, "
    "which the default branch has"
)


class Compared(NamedTuple):
    """Two commits compared: the files that differ, the diff of each, and how many of them nobody reads."""

    changes: list[Any]
    sections: list[bytes]
    unread: int


def controls(text: str) -> bool:
    """True when a text holds a character that starts a terminal control."""
    return not CONTROL.isdisjoint(text)


def without_removed(section: bytes) -> bytes:
    """The diff of a file with each terminal control that the pull request takes out written by its number: of the lines
    it removes, of the old name, and of the line of the version before with which git ends the head of a hunk. A line
    that it adds or keeps is left as it is."""
    text = git_module.text_of(section)
    if not controls(text):
        return section
    lines = [
        line if line[:1] in ("+", " ") else "".join(f"<U+{ord(one):04X}>" if one in CONTROL else one for one in line)
        for line in text.split("\n")
    ]
    return "\n".join(lines).encode("utf-8", errors="surrogateescape")


def known(path: str, content: bytes) -> bool:
    """Whether this is an image or a font, by its first bytes and by its name."""
    name = path.lower()
    if name.endswith(".webp"):
        return content[:4] == b"RIFF" and content[8:12] == b"WEBP"
    return any(name.endswith(ends) and content.startswith(marks) for ends, marks in KNOWN.items())


def images(git: Any, changes: list[Any]) -> set[Any]:
    """Those of these files whose versions are all an image or a font, and none a link or a file to run."""
    sides = {
        change: [(change.was, change.old_mode, change.old_blob), (change.path, change.mode, change.blob)]
        for change in changes
    }
    held = {change: [side for side in both if side[1] != git_module.ABSENT_MODE] for change, both in sides.items()}
    plain = [change for change in changes if all(mode == git_module.FILE_MODE for _, mode, _ in held[change])]
    contents = git.blobs(list(dict.fromkeys(blob for change in plain for _, _, blob in held[change])))
    return {change for change in plain if all(known(path, contents[blob]) for path, _, blob in held[change])}


def noted(section: bytes, note: str) -> bytes:
    """The diff of a file, with what is said of it under the line that opens it."""
    opening, rest = section.split(b"\n", 1)
    return opening + f"\n# {note}\n".encode() + rest


def compared(git: Any, base: str, head: str) -> Compared:
    """The files that differ, and what the sessions are given of each."""
    changes = git.changes(base, head)
    found = git_module.sections(git.diff(base, head), changes)
    counted = git.binaries(base, head)
    if len(counted) != len(changes):
        raise SystemExit("git does not count the lines of each file that differs")
    binary = [rank for rank, is_binary in enumerate(counted) if is_binary]
    named = images(git, [changes[rank] for rank in binary])
    others = [rank for rank in binary if changes[rank] not in named]
    lines = git_module.sections(git.diff(base, head, "--text"), changes) if others else found
    unread = 0
    for rank in binary:
        change, image, text = changes[rank], changes[rank] in named, lines[rank]
        answer = decisions.decide(
            "pull_review",
            "display",
            known_type=image,
            # Of a file that is removed whole, the question is asked of every line it had: they are named, not shown.
            readable=not controls(git_module.text_of(text if change.status == "D" else without_removed(text))),
            removed=change.status == "D",
        )
        if answer == "shown":
            said = SAME_BYTES if change.old_blob == change.blob else AS_TEXT
            found[rank] = text if NUL in text else noted(text, said)
        else:
            found[rank] = noted(found[rank], UNREAD if answer == "unread" else IMAGE if image else REMOVED)
        unread += answer == "unread"
    return Compared(changes, [seen(section) for section in found], unread)


def seen(section: bytes) -> bytes:
    """The diff of a file without a NUL byte, whether git looked as far as that byte or not, and without a terminal
    control that the pull request takes out."""
    shown = without_removed(section)
    shown = noted(shown, WITH_CONTROL) if shown != section else shown
    return noted(shown, WITH_NUL).replace(NUL, SEEN_NUL) if NUL in shown else shown
