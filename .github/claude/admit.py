"""Whether gate-linux judges what its producers made (docs/design/journal/430.md).

gate-run.yml runs it from the commit that the file itself comes from: main when the entries of the gate call it there, and
then never the commit that is judged. The answer is in rattle/tables/gate_admission.tsv, which a proved program printed.
An output that a job did not set is empty: it is no commit. A refusal is an answer and no failure: gate-linux is red on it.

Only the standard library, and always `python3 -I`: without it Python imports a file of the working directory first.
"""

from __future__ import annotations

import os
import runpy
from pathlib import Path

decide = runpy.run_path(str(Path(__file__).with_name("decisions.py")))["decide"]


def main() -> None:
    ended = {fact: os.environ[f"{fact.upper()}_RESULT"] for fact in ("suite", "plan", "lanes", "proof")}
    proved, judged = os.environ["PROVED_COMMIT"], os.environ["GITHUB_SHA"]
    answer = decide(
        "gate_admission",
        "admission",
        **{fact: result == "success" for fact, result in ended.items()},
        same_commit=proved == judged,
    )
    said = ", ".join(f"{fact} {result or 'absent'}" for fact, result in ended.items())
    print(f"{answer}: {said}; proved {proved or 'no commit'}, judged {judged}")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.write(f"answer={answer}\n")


if __name__ == "__main__":
    main()
