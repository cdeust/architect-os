#!/usr/bin/env python3
"""Refuse, before it reaches GitHub, anything the @claude bot writes that a reader could take for the review's verdict.

A PreToolUse hook of the managed settings that claude.yml installs in /etc/claude-code (docs/design/journal/220.md;
features/descriptive/bot-guard.feature). Claude Code runs it before each call of a tool of the action's GitHub
servers (matcher `^mcp__github_.*$`), started with an empty environment (`/usr/bin/env -i`, exec form, no shell), so
it never sees the token of the job. It reads the call on stdin (code.claude.com/docs/en/hooks, "PreToolUse input":
`tool_name`, `tool_input`) and refuses it with `permissionDecision: "deny"` on stdout, exit 0 (the same page,
"PreToolUse decision control"); Claude receives the fixed reason and writes again.

The verdict of the Claude review is the step its run of main ended in, never a comment (journal §201, §219): the
merge resolver reads no comment. This guard is a net for a human reader: in the arguments of the tools of the
action's GitHub servers (the text the bot posts as a comment, a review, a title or a body, and its commit messages),
the bot never writes the word `verdict` followed by a colon. The content of a file it edits is not among them:
the commit tool takes paths, and a line of a file is not a comment of the bot. Each string is first read as GitHub
renders it, in a fixed order (`rendered`): HTML references unescaped until stable, each line ending of Markdown one
line feed and every other character that renders as nothing removed, compatibility forms folded, HTML comments and tags removed, Markdown links reduced to their text, backslashes
removed, the lookalikes of a colon and of the letters of `verdict` folded, lower case. A tool it does not know, an
input it cannot read or render within its bounds, any error: refused.

Only the standard library: it runs with nothing installed and no environment.
"""

from __future__ import annotations

import html
import json
import re
import sys
import unicodedata
from typing import Any

VERDICT = (
    "A verdict is said by the Claude review alone, never by the bot that writes the code. "
    "Write no word Verdict followed by a colon; say what you did in other words."
)
UNKNOWN = "The guard of the bot does not know this tool."
UNREADABLE = "The guard of the bot could not read this call."

# The tools the action gives the bot (src/modes/tag/index.ts and src/mcp/install-mcp-server.ts at 92108e37), and the
# inline comments of a pull request. The guard reads every string of their input; any other tool of the action's
# servers is refused.
KNOWN = frozenset(
    {
        "mcp__github_comment__update_claude_comment",
        "mcp__github_file_ops__commit_files",
        "mcp__github_file_ops__delete_files",
        "mcp__github_inline_comment__create_inline_comment",
        "mcp__github_ci__get_ci_status",
        "mcp__github_ci__get_workflow_run_details",
        "mcp__github_ci__download_job_log",
    }
)

# The word, then spaces or the marks of Markdown emphasis, code and quotation, then a colon: `Verdict: approve`,
# `**Verdict:** block`, `verdict : approve`, `> Verdict:`. Matched on the rendered text (`rendered`), in lower case.
VERDICT_WORD = re.compile(r"verdict[\s*_~`>|]*:")

# The bounds of the rendering: a string longer than GitHub keeps in a comment body (65,536) by a margin, and the
# rounds of unescaping (`&amp;#58;` is one round deeper than `&#58;`). Past either, the call is refused.
MAX_CHARS = 262_144
UNESCAPE_ROUNDS = 5

HTML_COMMENT = re.compile(r"<!--.*?(?:-->|$)", re.DOTALL)
HTML_TAG = re.compile(r"<[^<>]*>")
MARKDOWN_LINK = re.compile(r"!?\[([^\[\]]*)\]\([^()]*\)")

# The characters that render as a colon and that NFKC does not fold to one: every character whose Unicode name holds
# COLON and reads as one colon (not a semicolon, a tricolon or an operator of two signs), RATIO and ARMENIAN FULL
# STOP. Written once, as data.
COLON_LOOKALIKES = {
    "\u02d0": "MODIFIER LETTER TRIANGULAR COLON",
    "\u02f8": "MODIFIER LETTER RAISED COLON",
    "\u0589": "ARMENIAN FULL STOP",
    "\u05c3": "HEBREW PUNCTUATION SOF PASUQ",
    "\u0703": "SYRIAC SUPRALINEAR COLON",
    "\u0704": "SYRIAC SUBLINEAR COLON",
    "\u0705": "SYRIAC HORIZONTAL COLON",
    "\u0706": "SYRIAC COLON SKEWED LEFT",
    "\u0707": "SYRIAC COLON SKEWED RIGHT",
    "\u0708": "SYRIAC SUPRALINEAR COLON SKEWED LEFT",
    "\u0709": "SYRIAC SUBLINEAR COLON SKEWED RIGHT",
    "\u1365": "ETHIOPIC COLON",
    "\u1804": "MONGOLIAN COLON",
    "\u2236": "RATIO",
    "\u2982": "Z NOTATION TYPE COLON",
    "\ua6f4": "BAMUM COLON",
    "\ua789": "MODIFIER LETTER COLON",
}
# The Cyrillic and Greek letters drawn as a letter of `verdict` (v, e, r, d, i, c, t), in both cases, folded to it
# before lower case. A closed table, written once, as data.
LETTER_LOOKALIKES = {
    "\u0475": "v",  # CYRILLIC SMALL LETTER IZHITSA
    "\u0474": "v",  # CYRILLIC CAPITAL LETTER IZHITSA
    "\u03bd": "v",  # GREEK SMALL LETTER NU
    "\u0435": "e",  # CYRILLIC SMALL LETTER IE
    "\u0415": "e",  # CYRILLIC CAPITAL LETTER IE
    "\u0395": "e",  # GREEK CAPITAL LETTER EPSILON
    "\u0433": "r",  # CYRILLIC SMALL LETTER GHE
    "\u0501": "d",  # CYRILLIC SMALL LETTER KOMI DE
    "\u0456": "i",  # CYRILLIC SMALL LETTER BYELORUSSIAN-UKRAINIAN I
    "\u0406": "i",  # CYRILLIC CAPITAL LETTER BYELORUSSIAN-UKRAINIAN I
    "\u04c0": "i",  # CYRILLIC LETTER PALOCHKA
    "\u03b9": "i",  # GREEK SMALL LETTER IOTA
    "\u0399": "i",  # GREEK CAPITAL LETTER IOTA
    "\u0131": "i",  # LATIN SMALL LETTER DOTLESS I
    "\u0441": "c",  # CYRILLIC SMALL LETTER ES
    "\u0421": "c",  # CYRILLIC CAPITAL LETTER ES
    "\u03f2": "c",  # GREEK LUNATE SIGMA SYMBOL
    "\u03f9": "c",  # GREEK CAPITAL LUNATE SIGMA SYMBOL
    "\u0442": "t",  # CYRILLIC SMALL LETTER TE
    "\u0422": "t",  # CYRILLIC CAPITAL LETTER TE
    "\u03c4": "t",  # GREEK SMALL LETTER TAU
    "\u03a4": "t",  # GREEK CAPITAL LETTER TAU
}
FOLD = str.maketrans({**{char: ":" for char in COLON_LOOKALIKES}, **LETTER_LOOKALIKES})


# What renders as nothing, written once in packages/contracts/src/text.ts (`unseenCharacters`, journal §285): the
# general categories below, then the default-ignorable code points outside them and the blank Braille pattern. Python's
# unicodedata has no Default_Ignorable_Code_Point property: those ranges are written out as Unicode 17 lists them, and
# features/descriptive/unseen-guards.feature compares them with the class of the contract. A Python older than the Node
# of the repository reads more code points as unassigned (Cn), so it removes more, never less.
UNSEEN_CATEGORIES = frozenset({"Cc", "Cf", "Cs", "Co", "Cn", "Zl", "Zp"})
UNSEEN_RANGES = (
    (0x034F, 0x034F),
    (0x115F, 0x1160),
    (0x17B4, 0x17B5),
    (0x180B, 0x180D),
    (0x180F, 0x180F),
    (0x2800, 0x2800),
    (0x3164, 0x3164),
    (0xFE00, 0xFE0F),
    (0xFFA0, 0xFFA0),
    (0xE0100, 0xE01EF),
)
# The line endings of Markdown, as GitHub reads them: CR LF, then a CR alone.
LINE_ENDING = re.compile(r"\r\n?")


def unseen(char: str) -> bool:
    """Whether a character is of the class: it renders as nothing a reader can tell apart."""
    code = ord(char)
    return unicodedata.category(char) in UNSEEN_CATEGORIES or any(low <= code <= high for low, high in UNSEEN_RANGES)


def visible(text: str) -> str:
    """The text as it reads: each line ending of Markdown one line feed, every other character of the class removed (a
    character that renders as nothing does not cut a key or a word), compatibility forms folded (NFKC)."""
    text = LINE_ENDING.sub("\n", text)
    return unicodedata.normalize("NFKC", "".join(c for c in text if c == "\n" or not unseen(c)))


def rendered(text: str) -> str:
    """The text as GitHub shows it, in a fixed order; ValueError past the bounds."""
    if len(text) > MAX_CHARS:
        raise ValueError("too long to read")
    for _ in range(UNESCAPE_ROUNDS):
        unescaped = html.unescape(text)
        if unescaped == text:
            break
        text = unescaped
    else:
        if html.unescape(text) != text:
            raise ValueError("references nested past the bound")
    text = visible(text)
    text = HTML_COMMENT.sub("", text)
    text = HTML_TAG.sub("", text)
    text = MARKDOWN_LINK.sub(r"\1", text)
    text = text.replace("\\", "")
    return text.translate(FOLD).casefold()


def strings(value: Any) -> list[str]:
    """Every string of a JSON value, keys included; ValueError for a value JSON does not give."""
    if isinstance(value, str):
        return [value]
    if isinstance(value, bool) or value is None or isinstance(value, (int, float)):
        return []
    if isinstance(value, list):
        return [text for item in value for text in strings(item)]
    if isinstance(value, dict):
        return [text for key, item in value.items() for text in [*strings(key), *strings(item)]]
    raise ValueError("not a JSON value")


def decide(call: Any) -> str | None:
    """The fixed reason of a refusal, or None to let the call through."""
    if not isinstance(call, dict):
        return UNREADABLE
    tool = call.get("tool_name")
    if not isinstance(tool, str):
        return UNREADABLE
    if tool not in KNOWN:
        return UNKNOWN
    payload = call.get("tool_input")
    if not isinstance(payload, dict):
        return UNREADABLE
    if any(VERDICT_WORD.search(rendered(text)) for text in strings(payload)):
        return VERDICT
    return None


def main() -> int:
    try:
        reason = decide(json.loads(sys.stdin.buffer.read().decode("utf-8")))
    except Exception:  # noqa: BLE001 - whatever breaks, the call is refused
        reason = UNREADABLE
    if reason is not None:
        sys.stdout.write(
            json.dumps(
                {
                    "hookSpecificOutput": {
                        "hookEventName": "PreToolUse",
                        "permissionDecision": "deny",
                        "permissionDecisionReason": reason,
                    }
                }
            )
            + "\n"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
