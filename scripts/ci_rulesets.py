#!/usr/bin/env python3
"""Compare the rules GitHub applies to this repository with the ones it holds (docs/design/journal/434.md).

  ci_rulesets.py    exit 0 when each `docs/design/ruleset-*.json` is what GitHub applies; else 1, with the difference

Each file is the body that recreates one ruleset of the repository. Nobody but the owner can change the rulesets, and
nothing else says that they were changed: a check required by the file and not by GitHub lets a merge by hand through.
The order of a list means nothing to GitHub, so none is compared. GitHub shows who may bypass a ruleset only to an
account that can change it: without that key the comparison says that it did not look.

Only the standard library and `gh`: the job installs nothing.

Source: https://docs.github.com/en/rest/repos/rules#get-a-repository-ruleset
"""

from __future__ import annotations

import difflib
import importlib.util
import json
import os
import sys
from pathlib import Path
from typing import Any

# Python runs this file with -I, which keeps its directory off the import path.
_spec = importlib.util.spec_from_file_location(
    "silence", Path(__file__).resolve().parents[1] / ".github" / "claude" / "silence.py"
)
assert _spec is not None and _spec.loader is not None
silence = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(silence)

FILES = Path(__file__).resolve().parents[1] / "docs" / "design"
# What the owner decides of a ruleset. GitHub adds its number, its dates and its links.
DECIDED = ("name", "target", "enforcement", "conditions", "rules", "bypass_actors")
BYPASS = "bypass_actors"
# source: operational bound on one `gh api` call, far above its usual second.
GH_TIMEOUT_SECONDS = 60


def gh_api(*args: str) -> str:
    return str(silence.answer_of(["gh", "api", *args], timeout=GH_TIMEOUT_SECONDS), "utf-8", "replace")


def unordered(value: Any) -> Any:
    """The same value, each list in one order whatever the one it was given in."""
    if isinstance(value, dict):
        return {key: unordered(one) for key, one in sorted(value.items())}
    if isinstance(value, list):
        return sorted(map(unordered, value), key=json.dumps)
    return value


def written(ruleset: dict[str, Any], keys: list[str]) -> list[str]:
    """What is decided of a ruleset, one value a line."""
    return json.dumps(unordered({key: ruleset.get(key) for key in keys}), indent=2).splitlines()


def difference(repo: str, held: dict[str, Any], numbers: list[int]) -> tuple[str, list[str]]:
    """What GitHub applies that the file does not say, and the reverse; and where the owner changes it."""
    if len(numbers) != 1:
        return "settings/rules", [f"GitHub has {len(numbers)} rulesets of this name"]
    applied = json.loads(gh_api(f"repos/{repo}/rulesets/{numbers[0]}"))
    keys = [key for key in DECIDED if key != BYPASS or BYPASS in applied]
    if BYPASS not in keys:
        print(f"{held['name']}: GitHub does not show this token who may bypass the ruleset")
    lines = difflib.unified_diff(written(held, keys), written(applied, keys), "the repository", "GitHub", lineterm="")
    return f"rules/{numbers[0]}", list(lines)


def compared() -> int:
    repo = os.environ["GITHUB_REPOSITORY"]
    listed = gh_api(
        f"repos/{repo}/rulesets?includes_parents=false&per_page=100",
        "--paginate",
        "--jq",
        ".[] | [.id, .name, .target]",
    )
    # A name can hold U+2028 or U+0085. jq writes them as they are, and splitlines() would end a line there.
    applied = [json.loads(line) for line in listed.split("\n") if line]
    different = False
    for file in sorted(FILES.glob("ruleset-*.json")):
        held = json.loads(file.read_text(encoding="utf-8"))
        same = [number for number, *names in applied if names == [held["name"], held["target"]]]
        page, lines = difference(repo, held, same)
        if not lines:
            print(f"{held['name']}: GitHub applies {file.name}")
            continue
        different = True
        where = f"https://github.com/{repo}/{page}"
        print(f"::error title=The ruleset {held['name']} is not the one of {file.name}::{where}")
        print("\n".join(lines))
    return int(different)


def main() -> int:
    try:
        return compared()
    except silence.Unanswered as silent:
        print(f"::error title=The rulesets of GitHub were not read::{silent}")
        print(silence.SILENCE)
        return 1


if __name__ == "__main__":
    sys.exit(main())
