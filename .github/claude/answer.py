#!/usr/bin/env python3
"""Keep the answer of a Claude session as a file, for the job of the same run that publishes it.

The job that holds the credential of the model writes nothing, so its answer goes to another job. A job output would
bring it there in one environment variable, and Linux gives a program no variable over 128 KiB (MAX_ARG_STRLEN, 32
pages: include/uapi/linux/binfmts.h): the answer about a large pull request would be lost whole. It goes as an artifact
instead, which the next job takes by the number this job gives it (docs/design/journal/429.md).

Reads EXECUTION_FILE, where the action writes every message of the session, and writes the structured output of the last
one to `model-answer/answer.json` in RUNNER_TEMP; the output `file` says where. An answer that holds the shape of a
credential is left out, with a warning, since an artifact of a public repository is public: the next job then finds no
answer, and says so. What is wrong with the answer is said in fixed text, never with a byte of it.

The sessions of a review answer for one PART of a pull request each (scripts/ci_review_parts.py), in one ATTEMPT of the
run, and the file is `model-answer/<PART>-<ATTEMPT>.json`. Their answers are taken together, by name, so a session that
ends without one hands an empty file over: with no file of its own, the answer of the attempt before would stand for it,
and an approval that nobody gave this time would be published.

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
    answer = json.dumps(given[-1]) if given else ""
    if not given:
        print("::warning title=Claude answer::the session gave no structured output")
    elif holds_a_credential(given[-1]):
        print("::warning title=Claude answer::withheld: the answer holds the shape of a credential")
        answer = ""
    if not answer and "PART" not in env:
        return
    name = f"{int(env['PART'])}-{int(env['ATTEMPT'])}" if "PART" in env else "answer"
    file = Path(env["RUNNER_TEMP"]) / "model-answer" / f"{name}.json"
    file.parent.mkdir()
    file.write_text(answer, encoding="utf-8")
    with open(env["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.write(f"file={file}\n")


if __name__ == "__main__":
    main(dict(os.environ))
