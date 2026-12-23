#!/usr/bin/env python3
"""What the jobs of a scan do without a model: hand a session its files, carry what it found, publish what is confirmed.

Runs in the jobs of .github/workflows/codebase-scan-part.yml and codebase-scan-report.yml, for one part of one area.
The repository is public and an alert is read by its maintainers alone ("You need write permission to view",
docs.github.com, "Assessing code scanning alerts"): so no text of a candidate is ever printed, nor how many there were,
and every message of this script is fixed text.

  report.py prepare   for the first session: .scan/files.txt, the files of the part, and .scan/known.json, the flaws of
                      the area that are published already, so that a pass looks for the others
  report.py pack      reads the answer of that session where the action left it, ANSWER; writes the outputs
                      `candidates`, packed, and `left`, true when not all of it fits
  report.py unpack    for the second session: .scan/candidates.json, one object for each candidate, with its rank
  report.py judge     the same as `pack`, for the answer of the second session; writes the output `verdicts`, packed
  report.py publish   uploads the analysis of the area to GitHub, waits, and writes the outputs `alerts`, the numbers of
                      the new ones, and `again`, true when the part has to be read again
  report.py sarif     prints the analysis `publish` would upload; EARLIER names a file with what GitHub would answer:
                      the analysis before, and the files it was made of

  CANDIDATES   the answer of the session that read the part (candidates.schema.json), packed
  VERDICTS     the answer of the session that did not write them (verdicts.schema.json), packed
  AREA, PART   the area and its part; PARTS, the file that lists the paths of both, computed without a model
  GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_RUN_ID, GITHUB_OUTPUT, GH_TOKEN

Exit 0, 2 when an answer of a model is refused, 3 when GitHub is.

Both answers are untrusted. A candidate is published when the second session confirmed it with a confidence of 0.8 or
more, its file is one of the area, and the line it quotes is in that file: the script finds the line again itself.

GitHub closes an alert that is absent from the next analysis of its category. A model may miss what it saw before, and a
pass reads one part, so every alert of the previous analysis whose line is still there is carried over. The line is
followed through the change, from the text of the commit analysed to the present one: another line of the same text is
not it. The alert closes when its line changes or when a maintainer dismisses it, with a reason.

Only the standard library: the job installs nothing.
"""

from __future__ import annotations

import base64
import difflib
import gzip
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.parse
import zlib
from collections.abc import Callable, Iterator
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
# What a session reads beside the files of the part. It is in the checkout: a session reads nothing out of it.
FOLDER = Path(".scan")
# source: the bar of the security review (false-positive-filtering.txt, adapted from claude-code-security-review).
CONFIDENCE = 0.8
# source: "over 9.0 is critical, from 7.0 to 8.9 is high, from 4.0 to 6.9 is medium" ("SARIF support for code
# scanning", docs.github.com): the middle of each interval. The most serious first.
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
# source: MAX_ARG_STRLEN, 32 pages of 4,096 bytes (include/uapi/linux/binfmts.h): one variable of an environment, with
# its name and its final zero byte. GitHub hands an answer to a step in one. What does not fit is left to the next pass,
# which looks for it again: this bounds one pass, not what a scan may find.
VARIABLE_BYTES = 32 * 4096 - len("CANDIDATES=") - 1
# source: "If GitHub takes more than 10 seconds to process an API request, GitHub will terminate the request"
# ("Troubleshooting the REST API", docs.github.com). A call silent for six times that has lost its connection.
CALL_TIMEOUT_SECONDS = 60
# source: "Rate limits for the REST API", docs.github.com: 1,000 requests an hour for each repository with the token of
# a job, 3.6 seconds each, so that one job that asks again at this pace never spends them.
PAUSE_SECONDS = 4
# source: the same page: "Otherwise, wait for at least one minute before retrying", for a limit that gives no time.
LIMITED_SECONDS = 60


class Unavailable(RuntimeError):
    """GitHub did not answer as expected. The message is fixed text: never a byte of the answer."""


def schema(name: str) -> Any:
    return json.loads((HERE / name).read_text(encoding="utf-8"))


def answer(raw: str, name: str) -> Any:
    try:
        data = json.loads(raw, parse_constant=review._no_constant)
    except (ValueError, RecursionError) as error:
        raise Refused(f"$: not JSON ({type(error).__name__})") from None
    review.check(data, schema(name))
    return data


def packed(items: list[dict[str, Any]]) -> str:
    """A list on one line, as small as it gets. The same list gives the same text."""
    return base64.b64encode(gzip.compress(json.dumps(items).encode(), mtime=0)).decode()


def unpacked(text: str, name: str) -> list[dict[str, Any]]:
    """The `candidates` or the `verdicts` of a packed text, checked again: it comes from the job of a model."""
    raw = gzip.decompress(base64.b64decode(text, validate=True)).decode()
    return answer(f'{{"{name}": {raw}}}', f"{name}.schema.json")[name]


def fitting(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """As many of the first items as one variable holds."""
    low, high = 0, len(items)
    while low < high:
        middle = (low + high + 1) // 2
        low, high = (middle, high) if len(packed(items[:middle])) <= VARIABLE_BYTES else (low, middle - 1)
    return items[:low]


def answered(execution: str) -> str:
    """The structured output of a session, from the file where the action writes each of its messages."""
    messages = json.loads(Path(execution).read_text(encoding="utf-8"))
    given = [message["structured_output"] for message in messages if "structured_output" in message]
    if not given:
        raise Refused("$: the session gave no structured output")
    return json.dumps(given[-1])


def judged(count: int, verdicts: list[dict[str, Any]]) -> dict[int, dict[str, Any]]:
    """The verdicts by the rank of their candidate. Two for one, or one for a candidate nobody sent, is refused."""
    ranks = [verdict["candidate"] for verdict in verdicts]
    if len(set(ranks)) != len(ranks) or any(rank > count for rank in ranks):
        raise Refused("$.verdicts: two verdicts for a candidate, or one for none")
    return dict(zip(ranks, verdicts))


def lines_of(text: str) -> list[str]:
    """The lines as GitHub counts them: a line feed ends one, and nothing else does."""
    return text.removesuffix("\n").split("\n") if text else []


def lines(root: Path, file: str) -> list[str]:
    path = root / file
    if path.is_symlink() or not path.is_file():
        return []
    return lines_of(path.read_text(encoding="utf-8", errors="replace"))


def nearest(numbers: list[int], line: int) -> int | None:
    return min(numbers, key=lambda number: (abs(number - line), number), default=None)


def quoted(text: list[str], quote: str, line: int) -> int | None:
    """The line that holds the quoted text, the closest to the one named; None when no line does."""
    return nearest([number for number, held in enumerate(text, start=1) if quote and held.strip() == quote], line)


def followed(before: list[str], now: list[str], line: int) -> int | None:
    """Where a line of a text is in the next one: at its place, or moved. None when it changed or was removed.

    The spaces around a line do not count: a block that is indented is the same block.
    """
    old, new = [[held.strip() for held in text] for text in (before, now)]
    kept = {
        block.a + offset + 1: block.b + offset + 1
        for block in difflib.SequenceMatcher(None, old, new, autojunk=False).get_matching_blocks()
        for offset in range(block.size)
    }
    if line in kept:
        return kept[line]
    added = set(range(1, len(new) + 1)) - set(kept.values())
    return nearest([number for number in added if new[number - 1] == old[line - 1]], line)


def fingerprint(file: str, quote: str, category: str, taken: set[str]) -> str:
    """The identity a new alert is given, and keeps as its line moves: its file, the text of its line, its category, and
    a rank, the first that no alert has, for a second line of the same text.

    A severity judged otherwise the next time makes no second alert.
    """
    # source: the form of primaryLocationLineHash, the one fingerprint GitHub reads: 16 hexadecimal digits, `:`, a rank.
    digest = hashlib.sha256(f"{file}\0{quote}\0{category}".encode()).hexdigest()[:16]
    rank = 1
    while f"{digest}:{rank}" in taken:
        rank += 1
    return f"{digest}:{rank}"


def category_in(rule: str) -> str:
    """The category of a finding, from the name of its rule: `<category>-<severity>`."""
    return rule.rpartition("-")[0]


def said(text: str) -> str:
    """A text of the model as an alert may carry it: what a person sees, with no credential in it."""
    return review.CREDENTIAL.sub("[credential]", " ".join(review.visible(text).split()))


def result(rule: str, level: str, message: str, place: tuple[str, int], held: str, mark: str) -> dict[str, Any]:
    file, line = place
    start = len(held) - len(held.lstrip()) + 1
    region = {"startLine": line, "startColumn": start, "endLine": line, "endColumn": len(held.rstrip()) + 1}
    return {
        "ruleId": rule,
        "level": level,
        "message": {"text": message},
        "locations": [{"physicalLocation": {"artifactLocation": {"uri": file}, "region": region}}],
        "partialFingerprints": {"primaryLocationLineHash": mark},
    }


# An alert by its place: one flaw of a category on a line.
Results = dict[tuple[str, int, str], dict[str, Any]]


def carried(root: Path, earlier: dict[str, Any] | None, before: Callable[[str], list[str]]) -> Results:
    """The results of the previous analysis whose line is still there, at its present place, each with its identity."""
    kept: Results = {}
    texts: dict[str, tuple[list[str], list[str]]] = {}
    for held in (earlier or {"runs": [{"results": []}]})["runs"][0].get("results", []):
        place = held["locations"][0]["physicalLocation"]
        file, mark = place["artifactLocation"]["uri"], held["partialFingerprints"]["primaryLocationLineHash"]
        if file not in texts:
            now = lines(root, file)
            texts[file] = (before(file) if now else [], now)
        old, now = texts[file]
        line = followed(old, now, place["region"]["startLine"]) if now else None
        if line is not None:
            level, message = held.get("level", "warning"), held["message"]["text"]
            kept[(file, line, category_in(held["ruleId"]))] = result(
                held["ruleId"], level, message, (file, line), now[line - 1], mark
            )
    return kept


def analysis(
    root: Path, env: dict[str, str], results: Results, candidates: list[dict[str, Any]]
) -> tuple[dict[str, Any], bool]:
    """The SARIF of the area, and whether a candidate has no verdict: what was carried, and what is confirmed.

    The counts are in the analysis, which the maintainers read, and never in the log, which everybody does.
    """
    files = set(json.loads(Path(env["PARTS"]).read_text(encoding="utf-8"))["areas"][env["AREA"]])
    verdicts = judged(len(candidates), unpacked(env["VERDICTS"], "verdicts"))
    counts = dict.fromkeys(("confirmed", "refuted", "unproven", "doubted", "unplaced", "repeated"), 0)
    counts = {"candidates": len(candidates), "carried": len(results), **counts}
    marks = {held["partialFingerprints"]["primaryLocationLineHash"] for held in results.values()}
    for rank, candidate in enumerate(candidates, start=1):
        verdict = verdicts.get(rank)
        if verdict is None:
            continue
        if verdict["verdict"] != "confirmed" or verdict["confidence"] < CONFIDENCE:
            counts["doubted" if verdict["verdict"] == "confirmed" else verdict["verdict"]] += 1
            continue
        counts["confirmed"] += 1
        file, quote, category = candidate["file"], candidate["quote"].strip(), candidate["category"]
        text = lines(root, file) if file in files else []
        line = quoted(text, quote, candidate["line"])
        if line is None or (file, line, category) in results:
            counts["unplaced" if line is None else "repeated"] += 1
            continue
        mark = fingerprint(file, quote, category, marks)
        marks.add(mark)
        severity = candidate["severity"]
        message = (
            f"{said(candidate['description'])} Exploit scenario: {said(candidate['exploit_scenario'])} "
            f"Recommendation: {said(candidate['recommendation'])} "
            f"Validation: confirmed by a second session, confidence {verdict['confidence']:.2f}."
        )
        rule, level = f"{category}-{severity.lower()}", SEVERITY[severity][0]
        results[(file, line, category)] = result(rule, level, message, (file, line), text[line - 1], mark)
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
        "properties": {"part": env["PART"], **counts},
        "results": list(results.values()),
    }
    sarif = {"$schema": "https://json.schemastore.org/sarif-2.1.0.json", "version": "2.1.0", "runs": [run]}
    return sarif, len(verdicts) < len(candidates)


def category_of(area: str) -> str:
    return f"codebase-scan/{area}"


def pause(status: int, headers: dict[str, str]) -> float | None:
    """The seconds to wait before a call is asked again; None when GitHub answered no, which asking does not change.

    source: "Rate limits for the REST API", docs.github.com: a limit is a 403 or a 429, with `retry-after`, or with
    `x-ratelimit-remaining: 0` and the time of `x-ratelimit-reset`, or with neither.
    """
    if "retry-after" in headers:
        return int(headers["retry-after"])
    if status in (403, 429) and headers.get("x-ratelimit-remaining") == "0":
        return max(int(headers["x-ratelimit-reset"]) - time.time(), 0) + 1
    if status == 429:
        return LIMITED_SECONDS
    return PAUSE_SECONDS if status == 0 or status >= 500 else None


class Forge:
    """The repository on GitHub, through `gh`, in a closed environment."""

    def __init__(self, env: dict[str, str]) -> None:
        self.base = f"repos/{env['GITHUB_REPOSITORY']}"
        self.env = {
            "PATH": env.get("PATH", "/usr/bin:/bin"),
            "GH_TOKEN": env["GH_TOKEN"],
            "GH_PROMPT_DISABLED": "1",
        }

    def call(
        self, path: str, options: tuple[str, ...], body: dict[str, Any] | None
    ) -> tuple[int, dict[str, str], str]:
        """One call: the status, the headers and the text of the answer; status 0 when none came."""
        with tempfile.TemporaryDirectory() as scratch:
            command = ["gh", "api", "--include", f"{self.base}/{path}", *options]
            if body is not None:
                file = Path(scratch) / "body.json"
                file.write_text(json.dumps(body), encoding="utf-8")
                command += ["--method", "POST", "--input", str(file)]
            try:
                done = subprocess.run(
                    command,
                    env={**self.env, "GH_CONFIG_DIR": scratch},
                    capture_output=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=CALL_TIMEOUT_SECONDS,
                    check=False,
                )
            except subprocess.TimeoutExpired:
                return 0, {}, ""
        # `HTTP/2.0 200 OK`, a header on each line, an empty line, the text.
        head, _, text = done.stdout.partition("\n\n")
        first, *rest = head.split("\n")
        status = [*first.split(" "), ""][1]
        headers = {name.lower(): value.strip() for name, _, value in (line.partition(":") for line in rest)}
        return int(status) if status.isdecimal() else 0, headers, text

    def text(self, path: str, *options: str, body: dict[str, Any] | None = None) -> str | None:
        """The text of an answer, None for a 404. What GitHub did not answer is asked again, when it says to.

        An analysis sent twice for one commit is the same analysis: a call that writes is asked again like the others.
        """
        while True:
            status, headers, text = self.call(path, options, body)
            if 200 <= status < 300:
                return text
            if status == 404:
                return None
            wait = pause(status, headers)
            if wait is None:
                named = "contents" if path.startswith("contents/") else path.split("?")[0].split("/")[1]
                raise Unavailable(f"GitHub refused a call to {named}")
            time.sleep(wait)

    def ask(self, path: str, *options: str, body: dict[str, Any] | None = None) -> Any:
        """The JSON of an answer, None for a 404."""
        text = self.text(f"code-scanning/{path}", *options, body=body)
        return None if text is None else json.loads(text)

    def pages(self, path: str) -> Iterator[dict[str, Any]]:
        """Every entry of a list. A 404 is what GitHub answers before the first analysis of the repository."""
        page = 1
        while listed := self.ask(f"{path}&per_page=100&page={page}"):
            yield from listed
            page += 1

    def earlier(self, category: str) -> tuple[dict[str, Any] | None, Callable[[str], list[str]]]:
        """The previous analysis of the area, and the files at the commit it was made of; none before the first."""
        for held in self.pages(f"analyses?ref={REF}"):
            if held["category"] == category and held["tool"]["name"] == TOOL:
                raw = "Accept: application/vnd.github.raw+json"
                sha = held["commit_sha"]
                return self.ask(f"analyses/{held['id']}", "-H", "Accept: application/sarif+json"), lambda file: (
                    lines_of(self.text(f"contents/{urllib.parse.quote(file)}?ref={sha}", "-H", raw) or "")
                )
        return None, lambda file: []

    def open_alerts(self, category: str) -> set[int]:
        return {
            alert["number"]
            for alert in self.pages(f"alerts?state=open&ref={REF}")
            if alert["tool"]["name"] == TOOL and alert["most_recent_instance"]["category"] == category
        }

    def upload(self, sarif: dict[str, Any], sha: str) -> None:
        """Sends the analysis and waits until GitHub made its alerts of it: it says so, or the job reaches its end."""
        sent = self.ask("sarifs", body={"commit_sha": sha, "ref": REF, "sarif": squeezed(sarif), "tool_name": TOOL})
        while True:
            # A 404, for a moment: GitHub does not know its own upload at once.
            status = (self.ask(f"sarifs/{sent['id']}") or {"processing_status": "pending"})["processing_status"]
            if status == "complete":
                return
            if status == "failed":
                raise Unavailable("GitHub could not process the analysis")
            time.sleep(PAUSE_SECONDS)


def squeezed(sarif: dict[str, Any]) -> str:
    return base64.b64encode(gzip.compress(json.dumps(sarif).encode())).decode()


def write_outputs(env: dict[str, str], **outputs: str) -> None:
    with open(env["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.writelines(f"{name}={value}\n" for name, value in outputs.items())


def keep(name: str, text: str) -> None:
    FOLDER.mkdir(exist_ok=True)
    (FOLDER / name).write_text(text, encoding="utf-8")


def prepare(env: dict[str, str]) -> None:
    files = json.loads(Path(env["PARTS"]).read_text(encoding="utf-8"))["parts"][env["PART"]]
    keep("files.txt", "".join(f"{file}\n" for file in files))
    known = [
        {"file": file, "line": line, "category": category, "flaw": held["message"]["text"]}
        for (file, line, category), held in carried(Path.cwd(), *Forge(env).earlier(category_of(env["AREA"]))).items()
    ]
    keep("known.json", json.dumps(known, indent=1))


def pack(env: dict[str, str]) -> None:
    found = answer(answered(env["ANSWER"]), "candidates.schema.json")["candidates"]
    sent = fitting(sorted(found, key=lambda candidate: list(SEVERITY).index(candidate["severity"])))
    write_outputs(env, candidates=packed(sent), left=json.dumps(len(sent) < len(found)))


def unpack(env: dict[str, str]) -> None:
    held = unpacked(env["CANDIDATES"], "candidates")
    ranked = [{"candidate": rank, **one} for rank, one in enumerate(held, start=1)]
    keep("candidates.json", json.dumps(ranked, indent=1))


def judge(env: dict[str, str]) -> None:
    write_outputs(env, verdicts=packed(fitting(answer(answered(env["ANSWER"]), "verdicts.schema.json")["verdicts"])))


def publish(env: dict[str, str]) -> None:
    forge, category = Forge(env), category_of(env["AREA"])
    results = carried(Path.cwd(), *forge.earlier(category))
    sarif, unjudged = analysis(Path.cwd(), env, results, unpacked(env["CANDIDATES"], "candidates"))
    before = forge.open_alerts(category)
    forge.upload(sarif, env["GITHUB_SHA"])
    new = sorted(forge.open_alerts(category) - before)
    print(json.dumps({"event": "scan-published", "part": env["PART"], "new": len(new)}))
    write_outputs(env, alerts=json.dumps(new), again=json.dumps(unjudged or bool(new)))


def show(env: dict[str, str]) -> None:
    held = json.loads(Path(env["EARLIER"]).read_text(encoding="utf-8")) if "EARLIER" in env else {"analysis": None}
    results = carried(Path.cwd(), held["analysis"], lambda file: lines_of(held["files"][file]))
    sarif, unjudged = analysis(Path.cwd(), env, results, unpacked(env["CANDIDATES"], "candidates"))
    print(json.dumps({"unjudged": unjudged, "sarif": sarif}))


COMMANDS = {
    "prepare": prepare,
    "pack": pack,
    "unpack": unpack,
    "judge": judge,
    "publish": publish,
    "sarif": show,
}


def main(argv: list[str]) -> int:
    if len(argv) != 1 or argv[0] not in COMMANDS:
        sys.stderr.write(f"usage: report.py {' | '.join(COMMANDS)}\n")
        return 2
    try:
        COMMANDS[argv[0]](dict(os.environ))
    except Refused as error:
        sys.stderr.write(f"refused: {error}\n")
        return 2
    except Unavailable as error:
        sys.stderr.write(f"unavailable: {error}\n")
        return 3
    except (KeyError, IndexError, TypeError, ValueError, AttributeError, OSError, EOFError, zlib.error):
        # An answer of another shape. A traceback could show a line of it.
        sys.stderr.write("unavailable: an answer has another shape\n")
        return 3
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
