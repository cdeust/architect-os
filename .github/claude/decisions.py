"""Take a decision from the table that its proved program printed (docs/design/journal/430.md).

`rattle/` proves what each table of `rattle/tables` says for every combination of the facts, and that this rule of
reading gives back the decision itself: the answer is what follows the first line that begins with the name of the
decision and its cells. tools/watch/src/infrastructure/decision-table.ts reads them by the same rule.

Only the standard library: the jobs that import it install nothing.
"""

from __future__ import annotations

from collections.abc import Callable
from functools import cache
from pathlib import Path
from typing import Union

# The isolated workstation admission check runs under /usr/bin/python3 (3.9 on macOS).
Fact = Union[bool, Callable[[], bool]]
TABLES = Path(__file__).resolve().parents[2] / "rattle" / "tables"


class Undecided(LookupError):
    """No table has the decision, or it does not read these facts."""


@cache
def _lines(program: str) -> list[str]:
    try:
        return (TABLES / f"{program}.tsv").read_text(encoding="utf-8").split("\n")
    except FileNotFoundError as error:
        raise Undecided(f"{program}: it has no table") from error


def decide(program: str, decision: str, **facts: Fact) -> str:
    """The answer to these facts, each by the name its table gives it, in the order of the table.

    A fact that costs a request is a function: it is called only while the answer depends on it, that is while two lines
    that begin with the cells before it differ in their answer.
    """
    lines = _lines(program)
    title = "\t".join([*facts, "answer"])
    cells = f"{decision}\t"
    if next((line for line in lines if line.startswith(cells)), None) == f"{cells}{title}":
        for known, held in enumerate(facts.values(), 1):
            cells += f"{int(held() if callable(held) else held)}\t"
            answers = [line.rpartition("\t")[2] for line in lines if line.startswith(cells)]
            if len(answers) != 2 ** (len(facts) - known):
                break
            if len(set(answers)) == 1:
                return answers[0]
    raise Undecided(f"{program}, {decision}: {title.replace(chr(9), ' ')}")
