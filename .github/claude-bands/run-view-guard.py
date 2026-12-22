#!/usr/bin/env python3
"""Let the diagnosis of the control bands start one command, `gh run view`, and nothing else.

A PreToolUse hook of the managed settings that bands.yml installs in /etc/claude-code (docs/design/journal/406.md;
features/descriptive/bands-workflow.feature). The tools of bands.yaml allow `Bash(gh run view *)`, but Claude Code also
starts the commands it knows as read-only (`cat`, `ls`, `head`) without asking (code.claude.com/docs/en/permissions,
"Read-only commands"): `cat /proc/self/environ` would print the token of the job. So the whole command is matched here:
one run, by its number, and the options that choose what is printed. No other word, no pipe, no substitution, no
second line, no other repository.

Claude Code runs it before each call of Bash, with an empty environment (`/usr/bin/env -i`, exec form, no shell). It
reads the call on stdin and refuses with `permissionDecision: "deny"` on stdout, exit 0 (code.claude.com/docs/en/hooks,
"PreToolUse decision control"). An input it cannot read, any error: refused.

Only the standard library: it runs with nothing installed and no environment.
"""

from __future__ import annotations

import json
import re
import sys
from typing import Any

NUMBER = r"[1-9][0-9]{0,19}"
OPTION = rf"(?:--log|--log-failed|--verbose|--exit-status|--attempt {NUMBER}|--job {NUMBER}|--json [a-zA-Z]+(?:,[a-zA-Z]+)*)"
COMMAND = re.compile(rf"gh run view {NUMBER}(?: {OPTION})*")
REASON = (
    "Only `gh run view <run>` is allowed, with --log, --log-failed, --verbose, --exit-status, --attempt <n>, "
    "--job <id> or --json <fields>, separated by single spaces, and nothing else on the line."
)


def allowed(call: Any) -> bool:
    """Whether the call is the one command, whole."""
    if not isinstance(call, dict) or call.get("tool_name") != "Bash":
        return False
    payload = call.get("tool_input")
    command = payload.get("command") if isinstance(payload, dict) else None
    return isinstance(command, str) and COMMAND.fullmatch(command) is not None


def main() -> int:
    try:
        passes = allowed(json.loads(sys.stdin.buffer.read().decode("utf-8")))
    except Exception:  # noqa: BLE001 - whatever breaks, the call is refused
        passes = False
    if not passes:
        decision = {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": REASON,
        }
        sys.stdout.write(json.dumps({"hookSpecificOutput": decision}) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
