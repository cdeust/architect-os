#!/usr/bin/env python3
"""Keep the answer of a Claude session as a file, for the job of the same run that publishes it.

The job that holds the credential of the model writes nothing, so its answer goes to another job. A job output would
bring it there in one environment variable, and Linux gives a program no variable over 128 KiB (MAX_ARG_STRLEN, 32
pages: include/uapi/linux/binfmts.h): the answer about a large pull request would be lost whole. It goes as an artifact
instead, which the next job takes by the number this job gives it (docs/design/journal/429.md).

Reads EXECUTION_FILE, where the action writes every message of the session, and writes the structured output of the last
one to `model-answer/<PART>-<ATTEMPT>.json` in RUNNER_TEMP, for the part of the pull request the session answers for
(scripts/ci_review_parts.py) and the attempt of the run it answers in; the output `file` says where. An answer that
holds the shape of a credential is left out, with a warning, since an artifact of a public repository is public. What is
wrong with the answer is said in fixed text, never with a byte of it.

A session that ends without an answer hands an empty file over. A session can be started again: with no file of its own,
the answer of the attempt before would stand for it, and an approval that nobody gave this time would be published.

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
        print("::warning title=Claude answer::the session gave no structured output, an empty answer is handed over")
    elif holds_a_credential(given[-1]):
        print("::warning title=Claude answer::withheld: the answer holds the shape of a credential")
        answer = ""
    file = Path(env["RUNNER_TEMP"]) / "model-answer" / f"{int(env['PART'])}-{int(env['ATTEMPT'])}.json"
    file.parent.mkdir()
    file.write_text(answer, encoding="utf-8")
    with open(env["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.write(f"file={file}\n")


if __name__ == "__main__":
    main(dict(os.environ))
