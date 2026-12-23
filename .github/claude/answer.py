#!/usr/bin/env python3
"""Keep the answer of a Claude session as a file, for the job of the same run that publishes it.

The job that holds the credential of the model writes nothing, so its answer goes to another job. A job output would
bring it there in one environment variable, and Linux gives a program no variable over 128 KiB (MAX_ARG_STRLEN, 32
pages: include/uapi/linux/binfmts.h): the answer about a large pull request would be lost whole. It goes as an artifact
instead, which the next job takes by the number this job gives it (docs/design/journal/426.md).

Reads EXECUTION_FILE, where the action writes every message of the session, and writes the structured output of the last
one to `model-answer/answer.json` in RUNNER_TEMP, or to `model-answer/<PART>.json` for a session that answers for one
part of a pull request (scripts/ci_review_parts.py); the output `file` says where. An answer that holds the shape of a
credential is left out, with a warning, since an artifact of a public repository is public: the next job then finds no
answer, and says so. What is wrong with the answer is said in fixed text, never with a byte of it.

Only the standard library: the job installs nothing.
"""

from __future__ import annotations

import json
import os
import runpy
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
guard = runpy.run_path(str(HERE.parent / "claude-review" / "comment-guard.py"))
strings = runpy.run_path(str(HERE / "bot-guard.py"))["strings"]


def holds_a_credential(answer: Any) -> bool:
    shapes = guard["credential_shapes"]()
    return any(shape.search(guard["visible"](text)) for text in strings(answer) for shape in shapes)


def main(env: dict[str, str]) -> None:
    messages = json.loads(Path(env["EXECUTION_FILE"]).read_text(encoding="utf-8"))
    given = [message["structured_output"] for message in messages if "structured_output" in message]
    if not given:
        print("::warning title=Claude answer::the session gave no structured output, nothing is handed over")
        return
    if holds_a_credential(given[-1]):
        print("::warning title=Claude answer::withheld: the answer holds the shape of a credential")
        return
    file = Path(env["RUNNER_TEMP"]) / "model-answer" / f"{env.get('PART', 'answer')}.json"
    file.parent.mkdir()
    file.write_text(json.dumps(given[-1]), encoding="utf-8")
    with open(env["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.write(f"file={file}\n")


if __name__ == "__main__":
    main(dict(os.environ))
