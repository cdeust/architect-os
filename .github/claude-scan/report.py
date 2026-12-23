#!/usr/bin/env python3
"""Publish what a scan of one area confirmed, as code scanning alerts of the repository.

Runs in the job `publish` of .github/workflows/codebase-scan-report.yml, with no model and no secret but the token of
the job and the candidates, which GitHub masks. The repository is public and an alert is read by its maintainers alone
("You need write permission to view", docs.github.com, "Assessing code scanning alerts"): so no text of a candidate is
ever printed, and every message of this script is fixed text with a count or a number.

  report.py sarif     reads the environment below and the answers of GitHub in EARLIER; prints the SARIF; exit 0 or 2
  report.py publish   does the same with GitHub itself, uploads the SARIF and waits; exit 0, 2 or 3 when GitHub refuses

  CANDIDATES   the answer of the session that read the area (candidates.schema.json)
  VERDICTS     the answer of the session that did not write them (verdicts.schema.json)
  AREA, FILES  the area, and the JSON list of its files, both computed without a model
  GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_RUN_ID, GITHUB_OUTPUT, GH_TOKEN

Both answers are untrusted. A candidate is published when the second session confirmed it with a confidence of 0.8 or
more, its file is one of the area, and the line it quotes is in that file: the script finds the line again itself.

GitHub closes an alert that is absent from the next analysis of its category. A model may miss what it saw before, so
an alert of the previous analysis whose line is still in its file is carried over: it closes when the line changes or
when a maintainer dismisses it, with a reason.

Only the standard library: the job installs nothing.
"""

from __future__ import annotations

import base64
import gzip
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
_SPEC = importlib.util.spec_from_file_location("security_review", HERE.parent / "claude-security-review" / "publish.py")
assert _SPEC is not None and _SPEC.loader is not None
review = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(review)
Refused = review.Refused

TOOL = "Codebase scan of architect-os"
REF = "refs/heads/main"
# source: the bar of the security review (false-positive-filtering.txt, adapted from claude-code-security-review).
CONFIDENCE = 0.8
# source: "over 9.0 is critical, from 7.0 to 8.9 is high, from 4.0 to 6.9 is medium" ("SARIF support for code
# scanning", docs.github.com): the middle of each interval.
SEVERITY = {"HIGH": ("error", "8.0"), "MEDIUM": ("warning", "5.5")}
RULES = {
    "injection": "What an attacker controls reaches a command, a query, a path or a template",
    "authorization": "A check is absent, can be passed by, or trusts the wrong party",
    "credential": "A credential is stored, logged, passed on or readable beyond its holder",
    "isolation": "A sandbox, a container or a process reaches more than its closed list",
    "supply-chain": "Code or an image enters without a pin, a digest or a reviewed script",
    "exposure": "Data is shown or kept where it must not be",
    "other": "A vulnerability outside the named categories",
}
HELP = (
    "One session of Claude read the area and quoted this line; a second one, which had not written the finding, "
    "confirmed it. Correct it by a pull request, or dismiss it with its reason. The alert closes at the next scan of "
    "the area once the quoted line has changed."
)
# source: operational bounds. GitHub processes an upload in seconds; an answer that never comes fails the job.
CALL_TIMEOUT_SECONDS = 60
PROCESSING_ATTEMPTS = 30
PROCESSING_PAUSE_SECONDS = 4
LISTING_ATTEMPTS = 3


class Unavailable(RuntimeError):
    """GitHub did not answer as expected. The message is fixed text: never a byte of the answer."""


def answer(raw: str, schema: str) -> Any:
    try:
        data = json.loads(raw, parse_constant=review._no_constant)
    except (ValueError, RecursionError) as error:
        raise Refused(f"$: not JSON ({type(error).__name__})") from None
    review.check(data, json.loads((HERE / schema).read_text(encoding="utf-8")))
    return data


def confirmed(candidates: list[dict[str, Any]], verdicts: list[dict[str, Any]]) -> list[tuple[dict[str, Any], float]]:
    """The candidates the second session confirmed. One verdict for each, in order, or the answer is refused."""
    if [verdict["candidate"] for verdict in verdicts] != list(range(1, len(candidates) + 1)):
        raise Refused("$.verdicts: not one verdict for each candidate, in order")
    return [
        (candidate, verdict["confidence"])
        for candidate, verdict in zip(candidates, verdicts)
        if verdict["verdict"] == "confirmed" and verdict["confidence"] >= CONFIDENCE
    ]


def lines(root: Path, file: str) -> list[str]:
    path = root / file
    if path.is_symlink() or not path.is_file():
        return []
    return path.read_text(encoding="utf-8", errors="replace").splitlines()


def nearest(text: list[str], quote: str, line: int) -> int | None:
    """The line that holds the quoted text, the closest to the one named; None when no line does."""
    found = [number for number, held in enumerate(text, start=1) if quote and held.strip() == quote]
    return min(found, key=lambda number: (abs(number - line), number), default=None)


def fingerprint(file: str, quote: str, category: str) -> str:
    """The identity of an alert: its file, the text of its line and its category.

    Code added above a line moves its alert and does not rename it, a second flaw of another category on the same line
    has its own alert, and a severity judged otherwise the next time makes no second one.
    """
    # source: the form of primaryLocationLineHash, the one fingerprint GitHub reads: 16 hexadecimal digits, `:`, a rank.
    return hashlib.sha256(f"{file}\0{quote}\0{category}".encode()).hexdigest()[:16] + ":1"


def category_in(rule: str) -> str:
    """The category of a finding, from the name of its rule: `<category>-<severity>`."""
    return rule.rpartition("-")[0]


def said(text: str) -> str:
    """A text of the model as an alert may carry it: what a person sees, with no credential in it."""
    return review.CREDENTIAL.sub("[credential]", " ".join(review.visible(text).split()))


def result(rule: str, level: str, message: str, file: str, text: list[str], line: int) -> dict[str, Any]:
    held = text[line - 1]
    start = len(held) - len(held.lstrip()) + 1
    end = len(held.rstrip()) + 1
    region = {"startLine": line, "startColumn": start, "endLine": line, "endColumn": end}
    return {
        "ruleId": rule,
        "level": level,
        "message": {"text": message},
        "locations": [{"physicalLocation": {"artifactLocation": {"uri": file}, "region": region}}],
        "partialFingerprints": {"primaryLocationLineHash": fingerprint(file, held.strip(), category_in(rule))},
    }


def carried(root: Path, files: list[str], earlier: dict[str, Any] | None) -> dict[str, dict[str, Any]]:
    """The results of the previous analysis whose line is still in its file, by fingerprint, at its present place."""
    kept: dict[str, dict[str, Any]] = {}
    for held in (earlier or {"runs": [{"results": []}]})["runs"][0].get("results", []):
        place = held["locations"][0]["physicalLocation"]
        file, mark = place["artifactLocation"]["uri"], held["partialFingerprints"]["primaryLocationLineHash"]
        if file not in files:
            continue
        text = lines(root, file)
        for number, line in enumerate(text, start=1):
            if fingerprint(file, line.strip(), category_in(held["ruleId"])) == mark:
                level = held.get("level", "warning")
                kept[mark] = result(held["ruleId"], level, held["message"]["text"], file, text, number)
                break
    return kept


def analysis(root: Path, env: dict[str, str], earlier: dict[str, Any] | None) -> tuple[dict[str, Any], dict[str, int]]:
    """The SARIF of the area, and what the log may say of it: counts."""
    files = json.loads(env["FILES"])
    candidates = answer(env["CANDIDATES"], "candidates.schema.json")["candidates"]
    kept = confirmed(candidates, answer(env["VERDICTS"], "verdicts.schema.json")["verdicts"])
    results = carried(root, files, earlier)
    counts = {"candidates": len(candidates), "confirmed": len(kept), "carried": len(results), "unplaced": 0, "repeated": 0}
    for candidate, confidence in kept:
        file, quote = candidate["file"], candidate["quote"].strip()
        text = lines(root, file) if file in files else []
        line = nearest(text, quote, candidate["line"])
        if line is None:
            counts["unplaced"] += 1
            continue
        mark = fingerprint(file, quote, candidate["category"])
        if mark in results:
            counts["repeated"] += 1
            continue
        severity = candidate["severity"]
        message = (
            f"{said(candidate['description'])} Exploit scenario: {said(candidate['exploit_scenario'])} "
            f"Recommendation: {said(candidate['recommendation'])} "
            f"Validation: confirmed by a second session, confidence {confidence:.2f}."
        )
        rule = f"{candidate['category']}-{severity.lower()}"
        results[mark] = result(rule, SEVERITY[severity][0], message, file, text, line)
    rules = [
        {
            "id": f"{category}-{severity.lower()}",
            "name": f"{category}-{severity.lower()}",
            "shortDescription": {"text": text},
            "fullDescription": {"text": text},
            "help": {"text": HELP},
            "defaultConfiguration": {"level": level},
            "properties": {"tags": ["security"], "security-severity": score},
        }
        for category, text in RULES.items()
        for severity, (level, score) in SEVERITY.items()
    ]
    run = {
        "tool": {"driver": {"name": TOOL, "rules": rules}},
        "automationDetails": {"id": f"{category_of(env['AREA'])}/{env['GITHUB_RUN_ID']}"},
        "results": list(results.values()),
    }
    sarif = {"$schema": "https://json.schemastore.org/sarif-2.1.0.json", "version": "2.1.0", "runs": [run]}
    return sarif, counts


def category_of(area: str) -> str:
    return f"codebase-scan/{area}"


class Forge:
    """The code scanning API of the repository, through `gh`, in a closed environment."""

    def __init__(self, env: dict[str, str]) -> None:
        self.base = f"repos/{env['GITHUB_REPOSITORY']}/code-scanning"
        self.env = {
            "PATH": env.get("PATH", "/usr/bin:/bin"),
            "GH_TOKEN": env["GH_TOKEN"],
            "GH_PROMPT_DISABLED": "1",
        }

    def ask(self, path: str, *options: str, body: dict[str, Any] | None = None, absent: Any = None) -> Any:
        """The JSON of an answer. `absent` is what a 404 means, where it has a meaning."""
        with tempfile.TemporaryDirectory() as scratch:
            command = ["gh", "api", f"{self.base}/{path}", *options]
            if body is not None:
                file = Path(scratch) / "body.json"
                file.write_text(json.dumps(body), encoding="utf-8")
                command += ["--method", "POST", "--input", str(file)]
            done = subprocess.run(
                command,
                env={**self.env, "GH_CONFIG_DIR": scratch},
                capture_output=True,
                text=True,
                timeout=CALL_TIMEOUT_SECONDS,
                check=False,
            )
        if done.returncode != 0:
            if absent is not None and "(HTTP 404)" in done.stderr:
                return absent
            raise Unavailable(f"GitHub refused a call to code scanning ({path.split('?')[0].split('/')[0]})")
        return json.loads(done.stdout)

    def earlier(self, category: str) -> dict[str, Any] | None:
        """The previous analysis of the area, as GitHub gives it back; None before the first one."""
        page = 1
        # A 404 is what GitHub answers before the first analysis of the repository.
        while listed := self.ask(f"analyses?ref={REF}&per_page=100&page={page}", absent=[]):
            for held in listed:
                if held["category"] == category and held["tool"]["name"] == TOOL:
                    return self.ask(f"analyses/{held['id']}", "-H", "Accept: application/sarif+json")
            page += 1
        return None

    def open_alerts(self, category: str) -> set[int]:
        numbers: set[int] = set()
        page = 1
        while listed := self.ask(f"alerts?state=open&ref={REF}&per_page=100&page={page}", absent=[]):
            numbers |= {
                alert["number"]
                for alert in listed
                if alert["tool"]["name"] == TOOL and alert["most_recent_instance"]["category"] == category
            }
            page += 1
        return numbers

    def alerts_after(self, category: str) -> set[int]:
        """The open alerts once the analysis is there, asked again when GitHub fails.

        The next run finds the new ones among the old: this one alone can give them an intent.
        """
        for _ in range(LISTING_ATTEMPTS):
            try:
                return self.open_alerts(category)
            except (Unavailable, subprocess.TimeoutExpired):
                time.sleep(PROCESSING_PAUSE_SECONDS)
        raise Unavailable("the analysis is published, but GitHub did not list its alerts: no intent names the new ones")

    def upload(self, sarif: dict[str, Any], sha: str) -> None:
        packed = base64.b64encode(gzip.compress(json.dumps(sarif).encode())).decode()
        sent = self.ask("sarifs", body={"commit_sha": sha, "ref": REF, "sarif": packed, "tool_name": TOOL})
        for _ in range(PROCESSING_ATTEMPTS):
            status = self.ask(f"sarifs/{sent['id']}", absent={"processing_status": "pending"})
            if status["processing_status"] == "complete":
                return
            if status["processing_status"] == "failed":
                raise Unavailable("GitHub could not process the analysis")
            time.sleep(PROCESSING_PAUSE_SECONDS)
        raise Unavailable("GitHub did not finish processing the analysis")


def publish(env: dict[str, str]) -> int:
    forge, category = Forge(env), category_of(env["AREA"])
    sarif, counts = analysis(Path.cwd(), env, forge.earlier(category))
    before = forge.open_alerts(category)
    forge.upload(sarif, env["GITHUB_SHA"])
    after = forge.alerts_after(category)
    new = sorted(after - before)
    print(json.dumps({"event": "scan-published", "area": env["AREA"], **counts, "new": len(new), "open": len(after)}))
    with open(env["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.write(f"alerts={json.dumps(new)}\n")
    return 0


def main(argv: list[str]) -> int:
    env = dict(os.environ)
    try:
        if argv == ["sarif"]:
            earlier = json.loads(env["EARLIER"]) if env.get("EARLIER") else None
            sarif, counts = analysis(Path.cwd(), env, earlier)
            print(json.dumps({"counts": counts, "sarif": sarif}))
            return 0
        if argv == ["publish"]:
            return publish(env)
    except Refused as error:
        sys.stderr.write(f"refused: {error}\n")
        return 2
    except (Unavailable, subprocess.TimeoutExpired) as error:
        sys.stderr.write(f"unavailable: {error if isinstance(error, Unavailable) else 'GitHub did not answer in time'}\n")
        return 3
    except (KeyError, IndexError, TypeError, ValueError, AttributeError):
        # An answer of another shape. A traceback could show a line of it.
        sys.stderr.write("unavailable: an answer of GitHub has another shape\n")
        return 3
    sys.stderr.write("usage: report.py sarif | publish\n")
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
