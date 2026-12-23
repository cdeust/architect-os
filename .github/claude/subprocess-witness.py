#!/usr/bin/env python3
"""Show, on each run of the @claude bot, which forge token a subprocess of its session is given: none.

The action puts the token of the job in GITHUB_TOKEN and GH_TOKEN of Claude Code (src/entrypoints/run.ts at 92108e37),
and CLAUDE_CODE_SUBPROCESS_ENV_SCRUB leaves both names to what Claude Code starts. The managed settings of the bot empty
them (`env`), and nobody could see from outside that they do (docs/design/journal/439.md).

`record` is a hook of those settings that Claude Code starts with the session, with the environment that any subprocess
of it is given: it writes the names of the variables that hold a forge token to `forge-token-names.json` in RUNNER_TEMP,
never a value. `check` is the step after the session: it fails unless that file is there and names none. A hook that
did not run left no file, so a session nobody watched is not taken for one that saw nothing.

A variable holds a forge token when gh or git would read it under its name (cli.github.com/manual/gh_help_environment)
or when its value has the prefix of a token of GitHub, whatever its name (docs.github.com, "GitHub's token formats").

Only the standard library: it runs with nothing installed.
"""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

NAMES = frozenset({"GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"})
TOKEN = re.compile(r"(?:gh[opsur]|github_pat)_")


def forge_tokens(env: dict[str, str]) -> list[str]:
    return sorted(name for name, value in env.items() if value and (name in NAMES or TOKEN.search(value)))


def main(mode: str, env: dict[str, str]) -> None:
    file = Path(env["RUNNER_TEMP"]) / "forge-token-names.json"
    if mode == "record":
        file.write_text(json.dumps(forge_tokens(env)), encoding="utf-8")
        return
    if not file.is_file():
        raise SystemExit("::error title=Forge token::no subprocess of the session said what it was given")
    seen = json.loads(file.read_text(encoding="utf-8"))
    if seen:
        raise SystemExit(f"::error title=Forge token::a subprocess of the session was given {', '.join(seen)}")
    print("::notice title=Forge token::a subprocess of the session was given none")


if __name__ == "__main__":
    main(sys.argv[1], dict(os.environ))
