#!/usr/bin/env python3
"""Refuse, before it is created, a comment of claude[bot] that a reader could act on.

A PreToolUse hook of the managed settings that claude-review.yml installs in /etc/claude-code
(features/descriptive/comment-guard.feature). Claude Code runs it before each call of the two tools that publish:
the tracking comment (`mcp__github_comment__update_claude_comment`) and the inline comments
(`mcp__github_inline_comment__create_inline_comment`). It reads the call on stdin (code.claude.com/docs/en/hooks,
"PreToolUse input": `tool_name`, `tool_input`) and refuses it with `permissionDecision: "deny"` on stdout, exit 0
(the same page, "PreToolUse decision control"); Claude receives the reason and writes the comment again.

A comment is acted on when it is created: an app such as Codex obeys an @mention whoever writes it, and the merge
resolver of pipeline-after-merge.yml reads a line `Verdict:` of claude[bot] next to the link of the run. So the
guard refuses a mention anywhere, a verdict anywhere but the last line of the tracking comment after the link of
this run, and the shape of a credential. The line of a verdict is written once, in verdict.json beside this file:
the resolver builds what it takes for a verdict from that file, this guard what it refuses, so every line the resolver
reads as a verdict is one the guard knows (features/descriptive/verdict-line.feature). It reads the body as it reads (format characters removed, compatibility
forms folded), so a zero-width character cuts neither a mention nor a key. Its reasons are fixed: none echoes the
comment. What it cannot read, it refuses.

The @claude bot posts as the same account. Its answer is published by the job `publish` of claude.yml, which runs no
model (.github/claude/request.py) and asks this guard before posting, with the same input on stdin and the tool name
`claude_mention_answer` (journal §192). For that answer the guard refuses, beside a mention and a credential, the word
verdict followed by a colon anywhere, and any link to a run of GitHub Actions: the bot never gives a verdict, and the
resolver counts a verdict only next to the link of a review run. It reads that answer as a reader, a renderer or a
decoder could, in one order (`skeleton`): HTML entities and percent escapes decoded, compatibility forms and accents
folded, one case, tags and emphasis marks removed; then one closed rule, a word that mixes Latin letters with letters
of another script is refused (`mixed`), whatever the letters; then the letters of a table that look Latin are folded
(`LOOKALIKE`), which reads a word written whole in another script. That reading is a net, not the boundary: the
resolver of pipeline-after-merge.yml never reads a verdict in a comment that carries the marker of the publisher, and
it reads ASCII alone. What the net leaves through is a word of one script whose letters the table does not hold (a
Latin letter with a stroke, a small capital): no reader of this repository takes it for a verdict or a link.

Only the standard library: it runs as Claude Code's child, with nothing installed.
"""

from __future__ import annotations

import html
import json
import os
import re
import sys
import unicodedata
import urllib.parse
from typing import Any

MENTION = "The comment holds an @ followed by a name: GitHub apps obey a mention whoever writes it. Name the account without @."
VERDICT = "A line Verdict: may only end the tracking comment, after the link of this run. Put the verdict there, once."
CREDENTIAL = "The comment holds the shape of a credential. Do not quote a key or a token."
UNREADABLE = "The guard could not read this call."
RUN = "The answer links a run of GitHub Actions: the merge resolver reads a verdict next to such a link. Name the run without its link."
ANSWER_VERDICT = "The answer holds the word verdict before a colon: the @claude bot never gives a verdict."
MIXED = "The answer holds a word that mixes Latin letters with letters of another script. Write each word in one script."

TRACKING = "mcp__github_comment__update_claude_comment"
INLINE = "mcp__github_inline_comment__create_inline_comment"
# The answer of the @claude bot, which the publisher of claude.yml submits to this guard before posting it.
ANSWER = "claude_mention_answer"

# An @ before a letter or a digit: the start of a GitHub login, which a mention needs.
AT_NAME = re.compile(r"@[A-Za-z0-9]")
# The line of a verdict, written once for this guard and for the resolver of pipeline-after-merge.yml (the workflows
# install or check out the file with the guard): a label, the word that approves, the word that blocks, each of ASCII
# letters. The resolver reads `<label>: <approve or block>` alone on a line; `Verdict` builds from the same words what
# the guard refuses.
VERDICT_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "verdict.json")
VERDICT_WORD = re.compile(r"[A-Za-z]+")
# For the answer of the bot, matched on its skeleton (`skeleton`): the path of a run of GitHub Actions in any form the
# resolver could match (it searches `/actions/runs/<id>` anywhere). `[\W_]`: an underscore is a word character.
RUN_PATH = re.compile(r"actions[\W_]*runs[\W_]*[0-9]")
# An HTML tag as a renderer removes it (`<b>`, `</b>`, `<span class="x">`).
TAG = re.compile(r"<[^<>\n]*>")
# How many rounds of decoding the skeleton takes at most: `%252F` needs two; a body that still changes after this many
# is refused as unreadable rather than read half-decoded.
DECODE_ROUNDS = 8
# The letters of another script that a reader takes for Latin ones, the Latin letters NFKC keeps apart from the one
# they resemble, the colons NFKC keeps (U+2236 RATIO, U+A789 MODIFIER LETTER COLON, U+02D0 MODIFIER LETTER TRIANGULAR
# COLON, U+05C3 HEBREW PUNCTUATION SOF PASUQ, U+0589 ARMENIAN FULL STOP) and the solidi it keeps (U+2215, U+2044,
# U+29F8). The table is applied last, to a text already plain (`plain`): every key is a character that reading
# leaves as it is, so none is dead (features/descriptive/comment-guard.feature goes through the whole table), and no
# capital, no accented letter, no compatibility form and no format character belongs here. It reads a word written whole in another
# script; a Latin word with one foreign letter is refused by `mixed`, table or not.
LOOKALIKE = str.maketrans(
    {
        **dict.fromkeys("аαɑ", "a"),
        **dict.fromkeys("с", "c"),
        **dict.fromkeys("ԁ", "d"),
        **dict.fromkeys("еε", "e"),
        **dict.fromkeys("іιɩı", "i"),
        **dict.fromkeys("оοσ", "o"),
        **dict.fromkeys("рρ", "p"),
        **dict.fromkeys("гᴦ", "r"),
        **dict.fromkeys("ѕ", "s"),
        **dict.fromkeys("тτ", "t"),
        **dict.fromkeys("υս", "u"),
        **dict.fromkeys("νѵ", "v"),
        **dict.fromkeys("∶꞉ː׃։", ":"),
        **dict.fromkeys("∕⁄⧸", "/"),
    }
)
# The tags and the emphasis marks a renderer removes.
EMPHASIS = str.maketrans("", "", "*_~`")
# The shapes of a credential are written once, in credential-shapes.json beside this file (the workflow installs both;
# packages/sandbox/src/credential-shapes.ts reads the same file). The rules of its shape are those of that module:
# a pattern is written over an alphabet that re and RegExp read alike.
SHAPES_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "credential-shapes.json")
SHAPE_NAME = re.compile(r"[a-z][a-z-]*")
SHAPE_PATTERN = re.compile(r"[A-Za-z0-9_{},\[\]-]+")


def credential_shapes() -> list[re.Pattern[str]]:
    """The compiled shapes of the file; ValueError for a file its schema refuses, re.error for a pattern."""
    with open(SHAPES_FILE, encoding="utf-8") as file:
        data = json.load(file)
    if not isinstance(data, dict) or set(data) != {"normalisation", "shapes"}:
        raise ValueError("credential shapes")
    shapes = data["shapes"]
    # Shapes that are not a list fail below: an object or a string yields keys or characters, none of them a shape.
    if data["normalisation"] != "remove-format-then-nfkc" or not shapes:
        raise ValueError("credential shapes")
    names = []
    for shape in shapes:
        if not isinstance(shape, dict) or set(shape) != {"name", "pattern"}:
            raise ValueError("credential shapes")
        name, pattern = shape["name"], shape["pattern"]
        if not (isinstance(name, str) and isinstance(pattern, str)):
            raise ValueError("credential shapes")
        if not (SHAPE_NAME.fullmatch(name) and SHAPE_PATTERN.fullmatch(pattern)):
            raise ValueError("credential shapes")
        names.append(name)
    if len(set(names)) != len(names):
        raise ValueError("credential shapes")
    return [re.compile(shape["pattern"]) for shape in shapes]


class Verdict:
    """What the guard reads of a verdict, from the words of verdict.json; ValueError for a file its rules refuse."""

    def __init__(self) -> None:
        with open(VERDICT_FILE, encoding="utf-8") as file:
            data = json.load(file)
        if not isinstance(data, dict) or set(data) != {"label", "approve", "block"}:
            raise ValueError("verdict words")
        label, approve, block = data["label"], data["approve"], data["block"]
        if not all(isinstance(word, str) and VERDICT_WORD.fullmatch(word) for word in (label, approve, block)):
            raise ValueError("verdict words")
        if approve == block:
            raise ValueError("verdict words")
        # A line that starts as a verdict, in any case and spacing: wider than what the resolver reads.
        self.line = re.compile(rf"^\s*{label}\s*:", re.IGNORECASE)
        # The one line a review may end its tracking comment with: what the resolver reads, to the letter.
        self.exact = re.compile(rf"{label}: ({approve}|{block})")
        # For the answer of the bot, on its skeleton, which is in one case: the label before a colon wherever it
        # stands (`> Verdict:`, `**Verdict:**`, `_Verdict_:`, mid-sentence).
        self.word = re.compile(rf"{label.casefold()}[\W_]*:")


def visible(text: str) -> str:
    """The text as it reads: no format character (category Cf), compatibility forms folded (NFKC: `＠` is `@`)."""
    return unicodedata.normalize("NFKC", "".join(c for c in text if unicodedata.category(c) != "Cf"))


def decoded(text: str) -> str:
    """The visible text with its HTML entities and percent escapes decoded until it no longer changes (a format character
    inside an escape is removed first, so it cuts none); ValueError past the bound."""
    text = visible(text)
    for _ in range(DECODE_ROUNDS):
        once = visible(urllib.parse.unquote(html.unescape(text)))
        if once == text:
            return text
        text = once
    raise ValueError("decoding does not settle")


def folded(text: str) -> str:
    """The text with its compatibility forms folded, its accents and other marks removed, in one case, until it no
    longer changes (a case folding can yield a form to fold again); ValueError past the bound. `ё` is `е` here, and
    a capital its small letter: what the table of lookalikes is written for."""
    for _ in range(DECODE_ROUNDS):
        apart = unicodedata.normalize("NFKD", unicodedata.normalize("NFKC", text))
        once = "".join(c for c in apart if not unicodedata.category(c).startswith("M")).casefold()
        if once == text:
            return text
        text = once
    raise ValueError("folding does not settle")


def plain(text: str) -> str:
    """The answer decoded, folded, without tag nor emphasis mark: its words as a reader sees them, each letter still
    in its own script. After this, nothing is removed from the text and no character becomes two."""
    return TAG.sub("", folded(decoded(text))).translate(EMPHASIS)


def mixed(text: str) -> bool:
    """True when a word of this plain text, a run of letters (categories L*), holds a Latin letter and a letter that
    is not one. The script is the first word of the name Unicode gives the letter: a closed rule, with no list of
    the scripts nor of the letters that resemble a Latin one."""
    latin: set[bool] = set()
    for character in text + " ":
        if unicodedata.category(character).startswith("L"):
            latin.add(unicodedata.name(character, "").startswith("LATIN "))
        elif len(latin) == 2:
            return True
        else:
            latin = set()
    return False


def skeleton(text: str) -> str:
    """The plain answer with its lookalikes folded, one character for one: what the verdict, the link and the mention
    of the answer are matched on."""
    return plain(text).translate(LOOKALIKE)


def run_link() -> str | None:
    """The line that links this run, as the prompt of claude-review.yml asks for it; None outside a run."""
    server = os.environ.get("GITHUB_SERVER_URL", "")
    repository = os.environ.get("GITHUB_REPOSITORY", "")
    run_id = os.environ.get("GITHUB_RUN_ID", "")
    if not (server and repository and run_id.isdigit()):
        return None
    return f"[View job run]({server}/{repository}/actions/runs/{run_id})"


def verdict_refused(verdict: Verdict, tool: str, lines: list[str]) -> bool:
    at = [index for index, line in enumerate(lines) if verdict.line.match(line)]
    if not at:
        return False
    if tool != TRACKING or len(at) > 1:
        return True
    filled = [line.strip() for line in lines if line.strip()]
    if len(filled) < 2 or not verdict.exact.fullmatch(filled[-1]):
        return True
    link = run_link()
    return link is None or filled[-2] != link


def answer_refused(verdict: Verdict, body: str) -> str | None:
    """The fixed reason of a refusal of the @claude bot's answer, or None. The credential is sought in the visible text
    and in its decoded form, case kept; the mention, the verdict and the run in the skeleton; the word of two
    scripts in the plain text, before the lookalikes are folded."""
    if any(shape.search(text) for shape in credential_shapes() for text in (visible(body), decoded(body))):
        return CREDENTIAL
    words = plain(body)
    bare = words.translate(LOOKALIKE)
    if AT_NAME.search(bare):
        return MENTION
    if verdict.word.search(bare):
        return ANSWER_VERDICT
    if RUN_PATH.search(bare):
        return RUN
    return MIXED if mixed(words) else None


def decide(call: Any) -> str | None:
    """The fixed reason of a refusal, or None to let the call through."""
    if not isinstance(call, dict):
        return UNREADABLE
    tool = call.get("tool_name")
    if tool not in (TRACKING, INLINE, ANSWER):
        return None
    payload = call.get("tool_input")
    body = payload.get("body") if isinstance(payload, dict) else None
    if not isinstance(body, str):
        return UNREADABLE
    # Read before anything is decided: a guard that cannot read the line of a verdict refuses every comment.
    verdict = Verdict()
    if tool == ANSWER:
        return answer_refused(verdict, body)
    text = visible(body)
    if any(shape.search(text) for shape in credential_shapes()):
        return CREDENTIAL
    if AT_NAME.search(text):
        return MENTION
    if verdict_refused(verdict, tool, text.splitlines()):
        return VERDICT
    return None


def main() -> int:
    try:
        reason = decide(json.loads(sys.stdin.read()))
    except (ValueError, RecursionError, UnicodeDecodeError, OSError, re.error):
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
