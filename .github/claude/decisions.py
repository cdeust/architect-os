"""Take a decision from the table that its proved program printed (docs/design/journal/430.md).

`rattle/` proves what each table of `rattle/tables` says for every combination of the facts, and that this rule of
reading gives back the decision itself: the answer is what follows the first line that begins with the name of the
decision and its cells. tools/watch/src/infrastructure/decision-table.ts reads them by the same rule.

Only the standard library: the jobs that import it install nothing.
"""

from __future__ import annotations

from functools import cache
from pathlib import Path

TABLES = Path(__file__).resolve().parents[2] / "rattle" / "tables"


class Undecided(LookupError):
    """No table has the decision, or it does not read these facts."""


@cache
def _lines(program: str) -> list[str]:
    try:
        return (TABLES / f"{program}.tsv").read_text(encoding="utf-8").split("\n")
    except FileNotFoundError as error:
        raise Undecided(f"{program}: it has no table") from error


def decide(program: str, decision: str, **facts: bool) -> str:
    """The answer to these facts, each by the name its table gives it, in the order of the table."""

    def after(start: str) -> str | None:
        return next((line.removeprefix(start) for line in _lines(program) if line.startswith(start)), None)

    title = [*facts, "answer"]
    cells = "".join(f"{int(held)}\t" for held in facts.values())
    answer = after(f"{decision}\t{cells}")
    if after(f"{decision}\t") != "\t".join(title) or answer is None:
        raise Undecided(f"{program}, {decision}: {' '.join(title)}")
    return answer
