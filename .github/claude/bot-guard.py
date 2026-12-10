#!/usr/bin/env python3
"""Refuse, before it reaches GitHub, anything the @claude bot writes that a reader could take for the review's verdict.

A PreToolUse hook of the managed settings that claude.yml installs in /etc/claude-code (docs/design/journal/220.md;
features/descriptive/bot-guard.feature). Claude Code runs it before each call of a tool of the action's GitHub
servers (matcher `^mcp__github_.*$`), started with an empty environment (`/usr/bin/env -i`, exec form, no shell), so
it never sees the token of the job. It reads the call on stdin (code.claude.com/docs/en/hooks, "PreToolUse input":
`tool_name`, `tool_input`) and refuses it with `permissionDecision: "deny"` on stdout, exit 0 (the same page,
"PreToolUse decision control"); Claude receives the fixed reason and writes again.

The verdict of the Claude review is the step its run of main ended in, never a comment (journal §201, §219): the
merge resolver reads no comment. This guard is a net for a human reader: the bot, which writes code, never writes a
line `Verdict:`, in a comment or in the message of a commit. It reads every string of the input as it reads (format
characters removed, compatibility forms folded: `：` is `:`), and refuses the word `verdict` followed, past spaces and
Markdown marks, by a colon, anywhere. A tool it does not know, an input it cannot read, any error: refused.

Only the standard library: it runs with nothing installed and no environment.
"""

from __future__ import annotations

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

# The tools the action gives the bot (src/modes/tag/index.ts and src/mcp/install-mcp-server.ts at 4411a9e9), and the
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
# `**Verdict:** block`, `verdict : approve`, `> Verdict:`.
VERDICT_WORD = re.compile(r"verdict[\s*_~`>|]*:", re.IGNORECASE)


def visible(text: str) -> str:
    """The text as it reads: no format character (category Cf), compatibility forms folded (NFKC)."""
    return unicodedata.normalize("NFKC", "".join(c for c in text if unicodedata.category(c) != "Cf"))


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
    if any(VERDICT_WORD.search(visible(text)) for text in strings(payload)):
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
