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

Exit 0 only for an answer that the job which publishes it takes: PUBLISHER, the script of that job, is asked by its own
`parse`. Else exit 1, once the file is written, so that the session is one that failed: GitHub starts it again with the
others that did, the budget does not count the head as reviewed (scripts/ci_review_runs.py), and the retry names its part
(scripts/ci_review_retry.py). An answer that is refused is handed over as it is, for its reason to be said where the
review is published. What becomes of an output is the decision `handed` of the program rattle/pull_review, read from the
table it printed (decisions.py).

Only the standard library: the job installs nothing.
"""

from __future__ import annotations

import json
import os
import runpy
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
guard = runpy.run_path(str(HERE.parent / "claude-review" / "comment-guard.py"))
strings = runpy.run_path(str(HERE / "bot-guard.py"))["strings"]
decide = runpy.run_path(str(HERE / "decisions.py"))["decide"]


def holds_a_credential(answer: Any) -> bool:
    shapes = guard["credential_shapes"]()
    return any(shape.search(guard["visible"](text)) for text in strings(answer) for shape in shapes)


def refusal(raw: str, publisher: str) -> str:
    """Why this publisher does not take the answer, in words that hold no byte of it; empty when it takes it."""
    module = runpy.run_path(str(HERE.parents[1] / publisher))
    try:
        module["parse"](raw)
    except module["Refused"] as error:
        return str(error)
    return ""


def main(env: dict[str, str]) -> int:
    messages = json.loads(Path(env["EXECUTION_FILE"]).read_text(encoding="utf-8"))
    last = [message["structured_output"] for message in messages if "structured_output" in message][-1:]
    raw = "".join(map(json.dumps, last))
    refused = refusal(raw, env["PUBLISHER"])
    facts = {"given": bool(last), "has_credential": holds_a_credential(last), "valid": not refused}
    handed = decide("pull_review", "handed", **facts)
    file = Path(env["RUNNER_TEMP"]) / "model-answer" / f"{int(env['PART'])}-{int(env['ATTEMPT'])}.json"
    file.parent.mkdir()
    file.write_text(raw if handed in ("taken", "malformed") else "", encoding="utf-8")
    with open(env["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.write(f"file={file}\n")
    if handed == "taken":
        return 0
    why = {
        "malformed": f"the publisher does not take the answer: {refused}",
        "withheld": "withheld: the answer holds the shape of a credential",
        "missing": "the session gave no structured output, an empty answer is handed over",
    }
    print(f"::error title=Claude answer::{why[handed]}")
    return 1


if __name__ == "__main__":
    sys.exit(main(dict(os.environ)))
