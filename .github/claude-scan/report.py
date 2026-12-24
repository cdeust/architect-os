#!/usr/bin/env python3
"""What the jobs of a scan do without a model: hand a session its files, carry what it found, publish what is confirmed.

Runs in the jobs of .github/workflows/codebase-scan-part.yml, codebase-scan-report.yml and codebase-scan-publish.yml.
The repository is public and an alert is read by its maintainers alone ("You need write permission to view",
docs.github.com, "Assessing code scanning alerts"): so no text of a candidate is ever printed, nor how many there were,
and every message of this script is fixed text.

  report.py admit     before each session: writes the output `read`, false when another run asked a model about the part
                      since this one chose it, or when this is a rerun and main has left the commit of the run
  report.py prepare   for the first session: .scan/files.txt, the files of the part, and .scan/known.json, the flaws of
                      the area that are published already, so that a pass looks for the others
  report.py pack      reads the answer of that session where the action left it, ANSWER; writes the outputs
                      `candidates`, packed, `none`, true when there is none to judge, and `left`, true when not all of
                      it fits
  report.py unpack    for the second session: .scan/candidates.json, one object for each candidate, with its rank
  report.py judge     the same as `pack`, for the answer of the second session; writes the output `verdicts`, packed. With
                      NONE, true when there was nothing to judge, no session was asked and the list is empty
  report.py end       decides whether the part was read whole, from what the jobs before it said; writes the output `end`,
                      `whole` or `due_again`
  report.py publish   uploads the analysis of the area to GitHub, waits, and writes the outputs `alerts`, the numbers of
                      those this reading opened, raised, or found that no reading told the owner of, and `again`, true
                      when the part has to be read again
  report.py sarif     prints the analysis `publish` would upload; EARLIER names a file with what GitHub would answer:
                      the analysis before, and the files it was made of

  CANDIDATES   the answer of the session that read the part (candidates.schema.json), packed
  VERDICTS     the answer of the session that did not write them (verdicts.schema.json), packed
  AREA, PART   the area and its part; PARTS, the file that lists the paths of both, computed without a model
  GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_RUN_ID, GITHUB_OUTPUT, GH_TOKEN

Exit 0, 2 when an answer of a model is refused, 3 when GitHub is.

What each of these decides is in a table of rattle/tables, which a proved program printed: no rule of it is written here.

Both answers are untrusted. A candidate is published when the second session confirmed it with a confidence of 0.8 or
more, its file is one of the area, and the line it quotes is in that file: the script finds the line again itself.

GitHub closes an alert that is absent from the next analysis of its category. A model may miss what it saw before, and a
pass reads one part, so every alert of the previous analysis whose line is still there is carried over. The line is
followed through the change, from the text of the commit analysed to the present one: another line of the same text is
not it. The alert closes when its line changes or when a maintainer dismisses it, with a reason.

An alert keeps its identity when it is found again. Confirmed with a higher severity, it takes that severity and what
shows it, and says what it said before; the lower one of the two never replaces the higher.

A run can be started again for thirty days. A session that did not answer is asked again only while main is still at the
commit of the run and no other run took the part up. A publication is made again without a model, at that same commit
alone: a verdict says something of the text it was given on. When the analysis of the area is of a later commit, nothing
is sent, and the part is read again.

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
import re
import subprocess
import sys
import tempfile
import time
import urllib.parse
import zlib
from collections.abc import Callable, Iterator
from datetime import datetime, timedelta
from functools import partial
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent


def _loaded(name: str, file: Path) -> Any:
    """A script of another folder: `-I` leaves none of them where `import` looks."""
    spec = importlib.util.spec_from_file_location(name, file)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


review = _loaded("security_review", HERE.parent / "claude-security-review" / "publish.py")
silence = review.silence
decisions = silence.decisions
Refused = review.Refused

TOOL = "Codebase scan of architect-os"
REF = "refs/heads/main"
# What a session reads beside the files of the part. It is in the checkout: a session reads nothing out of it.
FOLDER = Path(".scan")
# source: the bar of the security review (false-positive-filtering.txt, adapted from claude-code-security-review).
CONFIDENCE = 0.8
# The most serious first. The severity is the level of the result, never a part of the rule: "The ruleId for a result
# has to be the same across analysis" for GitHub to see one alert, and "This level overrides the default severity
# defined by the rule" ("SARIF support for code scanning", docs.github.com). A `security-severity` belongs to a rule,
# and would be shown in the place of the level ("Code scanning alerts"): the rules have none.
SEVERITY = {"HIGH": "error", "MEDIUM": "warning"}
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
# How long one call waits for GitHub, an hour, whatever GitHub says and however often: as long as the longest limit that
# gives its end. The limit of the hour is waited for beside it, for an hour too: a call lasts two of them at most.
WAIT_SECONDS = 3600
# The first wait for a limit that gives no time; each one after it is twice as long. The number of them is that of the
# waits that end within the hour.
# source: the same page: "Otherwise, wait for at least one minute before retrying. If your request continues to fail due
# to a secondary rate limit, wait for an exponentially increasing amount of time between retries, and throw an error
# after a specific number of retries."
UNSAID_SECONDS = 60


# "GitHub returns a subset of the analysis data that was uploaded" ("REST API endpoints for code scanning"): its example
# shows the text of a result and the line it starts on, neither its fingerprint nor its level. What the next pass has to
# know is therefore the end of the text, which this script writes and reads.
TRAILER = re.compile(r" \[(HIGH|MEDIUM), run (\d+ of [^\[\]]+), identity ([0-9a-f]{16}:\d+)\]\Z")
# After the reading of an alert, once the alert was seen in the queue of the owner: it is looked for there no more.
TOLD = ", told"
# The names of the workflow, of the job and of the step that ask a model to read a part: codebase-scan-part.yml, as
# tools/watch/src/application/scan.ts counts them.
WORKFLOW = "codebase-scan.yml"
EVENTS = ("schedule", "workflow_dispatch")
SCAN = "Scan"
SCAN_STEP = "Ask Claude to read the part"
# The job that publishes, and the one that leaves the numbers of its alerts in the queue of the owner.
PUBLISH = "Report / Publish / Alerts"
HOLD = "Hold"
# "You can re-run a workflow run [...] up to 30 days after its initial run."
# source: https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs
REOPENED = timedelta(days=30)


class Unavailable(RuntimeError):
    """GitHub did not answer as expected. The message is fixed text: never a byte of the answer. `silent`: it gave no
    answer in the time of the call, and the job starts again (.github/claude/silence.py)."""

    def __init__(self, message: str, silent: bool = False) -> None:
        super().__init__(message)
        self.silent = silent


def schema(name: str) -> Any:
    return json.loads((HERE / name).read_text(encoding="utf-8"))


def answer(raw: str, name: str) -> Any:
    try:
        data = json.loads(raw, parse_constant=review._no_constant)
    except (ValueError, RecursionError) as error:
        raise Refused(f"$: not JSON ({type(error).__name__})") from None
    review.check(data, schema(name))
    return data


def packed(name: str, items: list[dict[str, Any]]) -> str:
    """A list and its name on one line, as small as it gets. The same list gives the same text, and the two lists never
    do, even empty: the job of the verdicts holds the candidates as a secret, and "Outputs containing secrets are
    redacted on the runner and not sent to GitHub Actions" (docs.github.com, "Workflow syntax", `jobs.<job_id>.outputs`).
    """
    return base64.b64encode(gzip.compress(json.dumps({name: items}).encode(), mtime=0)).decode()


def unpacked(text: str, name: str) -> list[dict[str, Any]]:
    """The `candidates` or the `verdicts` of a packed text, checked again: it comes from the job of a model."""
    raw = gzip.decompress(base64.b64decode(text, validate=True)).decode()
    return answer(raw, f"{name}.schema.json")[name]


def fits(name: str, items: list[dict[str, Any]]) -> bool:
    """Whether one variable holds them all."""
    return len(packed(name, items)) <= VARIABLE_BYTES


def fitting(name: str, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """As many of the first items as one variable holds."""
    low, high = 0, len(items)
    while low < high:
        middle = (low + high + 1) // 2
        low, high = (middle, high) if fits(name, items[:middle]) else (low, middle - 1)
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
    facts = {"one_each": len(set(ranks)) == len(ranks), "all_known": all(rank <= count for rank in ranks)}
    if decisions.decide("scan_report", "verdicts", **facts) == "refused":
        raise Refused("$.verdicts: two verdicts for a candidate, or one for none")
    return dict(zip(ranks, verdicts))


def lines_of(text: str) -> list[str]:
    """The lines as GitHub counts them: a line feed ends one, and nothing else does."""
    return text.removesuffix("\n").split("\n") if text else []


def lines(root: Path, file: str) -> list[str]:
    path = root / file
    if path.is_symlink() or not path.is_file():
        return []
    # `newline=""`: Python would make a line feed of each carriage return too, and count more lines than GitHub.
    with path.open(encoding="utf-8", errors="replace", newline="") as held:
        return lines_of(held.read())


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


def said(text: str) -> str:
    """A text of the model as an alert may carry it: what a person sees, with no credential in it and no link."""
    seen = " ".join(review.visible(text).split())
    for shape in review.CREDENTIALS:
        seen = shape.sub("[credential]", seen)
    # source: SARIF 2.1.0, §3.11.6: `[text](destination)` is a link in a message. The two halves are kept apart.
    return seen.replace("](", "] (")


def published(text: str) -> tuple[str, str, str, str]:
    """What an alert says, its severity, the reading that gave it both, and its identity: from its text alone."""
    found = TRAILER.search(text)
    if found is None:
        raise Unavailable("an alert of the analysis before has no identity")
    severity, by, mark = found.groups()
    return text[: found.start()], severity, by, mark


def reading(env: dict[str, str]) -> str:
    """The name of a reading: its run and its part, since the parts of one run add to one analysis."""
    return f"{env['GITHUB_RUN_ID']} of {env['PART']}"


def result(flaw: str, severity: str, by: str, mark: str, place: Place, held: str) -> dict[str, Any]:
    file, line, category = place
    start = len(held) - len(held.lstrip()) + 1
    region = {"startLine": line, "startColumn": start, "endLine": line, "endColumn": len(held.rstrip()) + 1}
    return {
        "ruleId": category,
        "level": SEVERITY[severity],
        "message": {"text": f"{flaw} [{severity}, run {by}, identity {mark}]"},
        "locations": [{"physicalLocation": {"artifactLocation": {"uri": file}, "region": region}}],
        "partialFingerprints": {"primaryLocationLineHash": mark},
    }


# An alert by its place: one flaw of a category on a line of a file.
Place = tuple[str, int, str]
Results = dict[Place, dict[str, Any]]
# The lines of a file at one commit; none when the file is not there.
Text = Callable[[str], list[str]]


def carried(now: Text, earlier: dict[str, Any] | None, before: Text) -> Results:
    """The results of the previous analysis whose line is still there, at its present place, each with its identity."""
    kept: Results = {}
    texts: dict[str, tuple[list[str], list[str]]] = {}
    for held in (earlier or {"runs": [{"results": []}]})["runs"][0].get("results", []):
        place = held["locations"][0]["physicalLocation"]
        file, category = place["artifactLocation"]["uri"], held["ruleId"]
        if file not in texts:
            text = now(file)
            texts[file] = (before(file) if text else [], text)
        old, new = texts[file]
        line = followed(old, new, place["region"]["startLine"]) if new else None
        if line is not None:
            at = (file, line, category)
            kept[at] = result(*published(held["message"]["text"]), at, new[line - 1])
    return kept


def analysis(
    now: Text, env: dict[str, str], results: Results, candidates: list[dict[str, Any]]
) -> tuple[dict[str, Any], bool]:
    """The SARIF of the area, and whether a candidate has no verdict: what was carried, and what is confirmed.

    The counts are in the analysis, which the maintainers read, and never in the log, which everybody does.
    """
    files = set(json.loads(Path(env["PARTS"]).read_text(encoding="utf-8"))["areas"][env["AREA"]])
    verdicts = judged(len(candidates), unpacked(env["VERDICTS"], "verdicts"))
    fates = ("unjudged", "refuted", "unproven", "doubted", "unplaced", "repeated", "raised", "new")
    counts = {"candidates": len(candidates), "carried": len(results), **dict.fromkeys(fates, 0)}
    marks = {held["partialFingerprints"]["primaryLocationLineHash"] for held in results.values()}
    for rank, candidate in enumerate(candidates, start=1):
        verdict = verdicts.get(rank, {"verdict": None, "confidence": 0})
        file, quote, category = candidate["file"], candidate["quote"].strip(), candidate["category"]
        severity, text = candidate["severity"], now(file) if file in files else []
        line = quoted(text, quote, candidate["line"])
        place = (file, line or 0, category)
        known = published(results[place]["message"]["text"]) if place in results else None
        fate = decisions.decide(
            "scan_report",
            "fate",
            judged=rank in verdicts,
            confirmed=verdict["verdict"] == "confirmed",
            refuted=verdict["verdict"] == "refuted",
            sure=verdict["confidence"] >= CONFIDENCE,
            in_the_area=file in files,
            line_found=line is not None,
            known=known is not None,
            more_serious=known is not None and list(SEVERITY).index(severity) < list(SEVERITY).index(known[1]),
        )
        counts[fate] += 1
        if fate not in ("raised", "new"):
            continue
        flaw = (
            f"{said(candidate['description'])} Exploit scenario: {said(candidate['exploit_scenario'])} "
            f"Recommendation: {said(candidate['recommendation'])} "
            f"Validation: confirmed by a second session, confidence {verdict['confidence']:.2f}."
        )
        if known is not None:
            said_before, held_severity, _, mark = known
            flaw = f"{flaw} Published before as {held_severity}: {said_before}"
        else:
            mark = fingerprint(file, quote, category, marks)
            marks.add(mark)
        results[place] = result(flaw, severity, reading(env), mark, place, text[place[1] - 1])
    rules = [
        {
            "id": category,
            "name": category,
            "shortDescription": {"text": text},
            "fullDescription": {"text": text},
            "help": {"text": HELP},
            "properties": {"tags": ["security"]},
        }
        for category, text in RULES.items()
    ]
    run = {
        "tool": {"driver": {"name": TOOL, "rules": rules}},
        "automationDetails": {"id": f"{category_of(env['AREA'])}/{env['GITHUB_RUN_ID']}"},
        "properties": {"part": env["PART"], **counts},
        "results": list(results.values()),
    }
    sarif = {"$schema": "https://json.schemastore.org/sarif-2.1.0.json", "version": "2.1.0", "runs": [run]}
    return sarif, counts["unjudged"] > 0


def settled(results: Results, forge: Forge, own: str) -> None:
    """Marks each alert the owner was told of, and takes over those of a reading that ended before it told them.

    A reading is looked up once: what this one takes over, it tells itself, or the next one takes over in its turn.
    """
    run, _, _ = own.partition(" of ")
    told: dict[str, set[str]] = {}
    for held in results.values():
        flaw, severity, by, mark = published(held["message"]["text"])
        its_run, _, part = by.partition(" of ")
        marked, ours = by.endswith(TOLD), its_run == run
        # The queue is read for the others alone: for these two, the decision does not depend on it.
        if not (marked or ours) and its_run not in told:
            told[its_run] = forge.told(its_run)
        facts = {"marked": marked, "of_this_run": ours, "told": part in told.get(its_run, ())}
        now = {"leave": by, "mark": f"{by}{TOLD}", "take_over": own}[decisions.decide("scan_report", "owner", **facts)]
        held["message"]["text"] = f"{flaw} [{severity}, run {now}, identity {mark}]"


def category_of(area: str) -> str:
    return f"codebase-scan/{area}"


def seconds_of(headers: dict[str, str], name: str) -> int | None:
    """A header that is a whole number of seconds."""
    text = headers.get(name, "")
    return int(text) if text.isascii() and text.isdigit() else None


class Patience:
    """How long one call still waits for GitHub, as tools/watch/src/infrastructure/github-ci.ts does."""

    def __init__(self) -> None:
        self.until = time.monotonic() + WAIT_SECONDS
        self.beside: float = WAIT_SECONDS
        self.unsaid = UNSAID_SECONDS

    def pause(self, status: int, headers: dict[str, str], text: str) -> float | None:
        """The seconds to wait before the call is asked again; None when GitHub answered no, or when that wait, which is
        never made shorter, would pass the time of this call.
        """
        after, reset = seconds_of(headers, "retry-after"), seconds_of(headers, "x-ratelimit-reset")
        kind = decisions.decide(
            "github_wait",
            "wait",
            answered=status != 0,
            server_error=status >= 500,
            limit=status in (403, 429),
            too_many=status == 429,
            retry_after=after is not None,
            spent=headers.get("x-ratelimit-remaining") == "0" and reset is not None,
            names_a_limit=silence.FOR_NOW.search(text) is not None,
        )
        seconds = max(PAUSE_SECONDS, self.asked(kind, after or 0, (reset or 0) - time.time()))
        facts = {"asked_again": kind != "never", "fits": time.monotonic() + seconds <= self.until}
        return seconds if decisions.decide("github_wait", "patience", **facts) == "waits" else None

    def asked(self, kind: str, after: int, left: float) -> float:
        """The wait of each kind, from the one GitHub names and from the time left until the second it names."""
        if kind == "retry_after":
            return after
        if kind in ("reset", "later_of_both"):
            # A second more: the one it names has to be over. This limit ends by itself: its wait is added to the time of
            # the call, for an hour of them in all.
            reset = max(left + 1, PAUSE_SECONDS)
            added = min(reset, self.beside)
            self.beside -= added
            self.until += added
            return max(after, reset) if kind == "later_of_both" else reset
        if kind == "longer":
            self.unsaid *= 2
            return self.unsaid / 2
        return PAUSE_SECONDS


class Forge:
    """The repository on GitHub, through `gh`, in a closed environment."""

    def __init__(self, env: dict[str, str]) -> None:
        self.name = env["GITHUB_REPOSITORY"]
        self.base = f"repos/{self.name}"
        self.env = {
            "PATH": env.get("PATH", "/usr/bin:/bin"),
            "GH_TOKEN": env["GH_TOKEN"],
            "GH_PROMPT_DISABLED": "1",
        }

    def call(self, path: str, options: tuple[str, ...], body: dict[str, Any] | None) -> tuple[int, dict[str, str], str]:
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
                    timeout=CALL_TIMEOUT_SECONDS,
                    check=False,
                )
            except subprocess.TimeoutExpired:
                return 0, {}, ""
        # `HTTP/2.0 200 OK`, a header on each line, an empty line, then the text as GitHub holds it. gh 2.89.0 ends the
        # first line with a line feed, and each other line of the head with a carriage return too. When no answer came, it
        # writes its error on the other stream and nothing here.
        head, _, text = done.stdout.decode("utf-8", "replace").partition("\n\r\n")
        first, *rest = head.splitlines() or [""]
        status = [*first.split(" "), ""][1]
        headers = {name.lower(): value.strip() for name, _, value in (line.partition(":") for line in rest)}
        return int(status) if status.isdecimal() else 0, headers, text

    def text(self, path: str, *options: str, body: dict[str, Any] | None = None) -> str | None:
        """The text of an answer, None for a 404. What GitHub did not answer is asked again, for an hour.

        An analysis sent twice for one commit is the same analysis: a call that writes is asked again like the others.
        """
        patience = Patience()
        while True:
            status, headers, text = self.call(path, options, body)
            if 200 <= status < 300:
                return text
            if status == 404:
                return None
            wait = patience.pause(status, headers, text)
            if wait is None:
                kind, name = path.split("?")[0].split("/")[:2]
                asked = name if kind in ("code-scanning", "actions") else kind
                limited = status == 403 and ("retry-after" in headers or headers.get("x-ratelimit-remaining") == "0")
                if silence.is_silent(status or None, text, limited=limited):
                    raise Unavailable(f"GitHub did not answer a call to {asked}", silent=True)
                raise Unavailable(f"GitHub refused a call to {asked}")
            time.sleep(wait)

    def ask(self, path: str, *options: str, body: dict[str, Any] | None = None) -> Any:
        """The JSON of an answer, None for a 404."""
        text = self.text(path, *options, body=body)
        return None if text is None else json.loads(text)

    def pages(self, path: str) -> Iterator[dict[str, Any]]:
        """Every entry of a list. A 404 is what GitHub answers before the first analysis of the repository."""
        page = 1
        while listed := self.ask(f"code-scanning/{path}&per_page=100&page={page}"):
            yield from listed
            page += 1

    def actions(self, path: str, key: str) -> Iterator[dict[str, Any]]:
        """Every entry of a list of runs or of jobs, which GitHub gives under a name. No list is a refusal."""
        page = 1
        while listed := (self.ask(f"actions/{path}&per_page=100&page={page}") or {})[key]:
            yield from listed
            page += 1

    def taken_since(self, part: str, own: str, since: datetime) -> bool:
        """Whether another run of the scan asked a model to read the part since that time.

        A run of a pull request may name its jobs as it likes: only those of main count, as in tools/watch. The jobs of a
        run are listed only when its claim depends on them.
        """
        first = (since - REOPENED).strftime("%Y-%m-%dT%H:%M:%SZ")
        for run in self.actions(f"workflows/{WORKFLOW}/runs?branch=main&created=%3E%3D{first}", "workflow_runs"):
            origin = decisions.decide(
                "scan_rhythm",
                "origin",
                same_repository=(run["head_repository"] or {}).get("full_name") == self.name,
                same_branch=run["head_branch"] == "main",
                known_event=run["event"] in EVENTS,
            )
            claim = decisions.decide(
                "scan_rhythm",
                "claim",
                counted=origin == "counted",
                another_run=str(run["id"]) != own,
                # No job of a run started after its last change.
                moved_since=datetime.fromisoformat(run["updated_at"]) >= since,
                asked=partial(self.asked_since, part, run["id"], since),
            )
            if claim == "taken":
                return True
        return False

    def asked_since(self, part: str, run: int, since: datetime) -> bool:
        """Whether a job of the run asked a model to read the part since that time."""
        for job in self.actions(f"runs/{run}/jobs?filter=all", "jobs"):
            asked = any(step["name"] == SCAN_STEP and step["conclusion"] != "skipped" for step in job["steps"])
            call = decisions.decide("scan_rhythm", "call", reads_a_part=job["name"] == f"{part} / {SCAN}", asked=asked)
            facts = {"calls_the_part": call == "call", "since": datetime.fromisoformat(job["started_at"]) >= since}
            if decisions.decide("scan_rhythm", "request", **facts) == "asked":
                return True
        return False

    def earlier(self, category: str) -> tuple[dict[str, Any] | None, Text, str | None]:
        """The previous analysis of the area, the files at the commit it was made of, and that commit; or none."""
        for held in self.pages(f"analyses?ref={REF}"):
            if held["category"] == category and held["tool"]["name"] == TOOL:
                raw = "Accept: application/vnd.github.raw+json"
                sha = held["commit_sha"]
                sarif = self.ask(f"code-scanning/analyses/{held['id']}", "-H", "Accept: application/sarif+json")
                if sarif is None:
                    # Without it, the upload would close every alert of the area.
                    raise Unavailable("the analysis before is not on GitHub")
                return sarif, lambda file: lines_of(self.text(at(file, sha), "-H", raw) or ""), sha
        return None, lambda file: [], None

    def ahead(self, commit: str, base: str) -> bool:
        """Whether a commit of main comes after another one."""
        return self.ask(f"compare/{base}...{commit}?per_page=1")["status"] == "ahead"

    def open_alerts(self, category: str, marks: set[str]) -> set[int]:
        """The numbers of the open alerts of the area that have one of these identities."""
        return {
            alert["number"]
            for alert in self.pages(f"alerts?state=open&ref={REF}")
            if alert["tool"]["name"] == TOOL
            and alert["most_recent_instance"]["category"] == category
            and published(alert["most_recent_instance"]["message"]["text"])[3] in marks
        }

    def told(self, run: str) -> set[str]:
        """The parts of a run whose alerts are in the queue of the owner: the job that puts them there ended well after
        the last one that published, whatever the attempt. None when the run is no longer on GitHub: to say an alert
        twice is better than never."""
        if self.ask(f"actions/runs/{run}") is None:
            return set()
        published_at: dict[str, str] = {}
        held_at: dict[str, str] = {}
        for job in self.actions(f"runs/{run}/jobs?filter=all", "jobs"):
            part, _, name = job["name"].partition(" / ")
            # A publication that failed may have sent its analysis.
            if name == PUBLISH and job["conclusion"] != "skipped":
                published_at[part] = max(published_at.get(part, ""), job["started_at"])
            if name == HOLD and job["conclusion"] == "success":
                held_at[part] = max(held_at.get(part, ""), job["started_at"])
        return {part for part in {*held_at, *published_at} if self.is_told(held_at.get(part), published_at.get(part))}

    @staticmethod
    def is_told(held: str | None, published: str | None) -> bool:
        """Whether alerts put in the queue at the first of these times are those published at the second."""
        facts = {
            "held": held is not None,
            "published": published is not None,
            "held_last": (held or "") >= (published or ""),
        }
        return bool(decisions.decide("scan_report", "notice", **facts) == "told")

    def upload(self, sarif: dict[str, Any], sha: str) -> None:
        """Sends the analysis and waits until GitHub made its alerts of it: it says so, or the job reaches its end."""
        body = {"commit_sha": sha, "ref": REF, "sarif": squeezed(sarif), "tool_name": TOOL}
        sent = self.ask("code-scanning/sarifs", body=body)
        while True:
            # A 404, for a moment: GitHub does not know its own upload at once.
            held = self.ask(f"code-scanning/sarifs/{sent['id']}") or {"processing_status": "pending"}
            status = held["processing_status"]
            made = decisions.decide("scan_report", "upload", complete=status == "complete", failed=status == "failed")
            if made == "made":
                return
            if made == "failed":
                raise Unavailable("GitHub could not process the analysis")
            time.sleep(PAUSE_SECONDS)


def at(file: str, commit: str) -> str:
    return f"contents/{urllib.parse.quote(file)}?ref={commit}"


def squeezed(sarif: dict[str, Any]) -> str:
    return base64.b64encode(gzip.compress(json.dumps(sarif).encode())).decode()


def write_outputs(env: dict[str, str], **outputs: str) -> None:
    with open(env["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.writelines(f"{name}={value}\n" for name, value in outputs.items())


def keep(name: str, text: str) -> None:
    FOLDER.mkdir(exist_ok=True)
    (FOLDER / name).write_text(text, encoding="utf-8")


def checkout(file: str) -> list[str]:
    return lines(Path.cwd(), file)


def admit(env: dict[str, str]) -> None:
    forge = Forge(env)
    since = datetime.fromisoformat(json.loads(Path(env["PARTS"]).read_text(encoding="utf-8"))["at"])
    # A first attempt reads the commit its run was made for, wherever main goes meanwhile: or a busy day has no reading.
    again = env["GITHUB_RUN_ATTEMPT"] != "1"
    facts = {
        "again": again,
        "main_moved": again and forge.ask("commits/main")["sha"] != env["GITHUB_SHA"],
        "taken": partial(forge.taken_since, env["PART"], env["GITHUB_RUN_ID"], since),
    }
    read = decisions.decide("scan_rhythm", "admission", **facts) == "read"
    print(json.dumps({"event": "scan-admitted", "part": env["PART"], "read": read}))
    write_outputs(env, read=json.dumps(read))


def prepare(env: dict[str, str]) -> None:
    files = json.loads(Path(env["PARTS"]).read_text(encoding="utf-8"))["parts"][env["PART"]]
    keep("files.txt", "".join(f"{file}\n" for file in files))
    earlier, before, _ = Forge(env).earlier(category_of(env["AREA"]))
    known = []
    for (file, line, category), held in carried(checkout, earlier, before).items():
        flaw, severity, *_ = published(held["message"]["text"])
        known.append({"file": file, "line": line, "category": category, "severity": severity, "flaw": flaw})
    keep("known.json", json.dumps(known, indent=1))


def pack(env: dict[str, str]) -> None:
    found = answer(answered(env["ANSWER"]), "candidates.schema.json")["candidates"]
    # One that no variable holds, even alone, would stop those after it, and at each pass again. It is set aside, and the
    # job `unsent` ends the run red: a part where a flaw was found is not a clean one.
    short = [candidate for candidate in found if fits("candidates", [candidate])]
    sent = fitting("candidates", sorted(short, key=lambda candidate: list(SEVERITY).index(candidate["severity"])))
    facts = {"each_fits_alone": len(short) == len(found), "all_that_fit_sent": len(sent) == len(short)}
    handover = decisions.decide("scan_report", "handover", **facts)
    write_outputs(
        env,
        candidates=packed("candidates", sent),
        none=json.dumps(not sent),
        left=json.dumps(handover != "all"),
        unsent=json.dumps(handover == "flaw_unsent"),
    )


def unpack(env: dict[str, str]) -> None:
    held = unpacked(env["CANDIDATES"], "candidates")
    ranked = [{"candidate": rank, **one} for rank, one in enumerate(held, start=1)]
    keep("candidates.json", json.dumps(ranked, indent=1))


def judge(env: dict[str, str]) -> None:
    given = [] if env["NONE"] == "true" else answer(answered(env["ANSWER"]), "verdicts.schema.json")["verdicts"]
    write_outputs(env, verdicts=packed("verdicts", fitting("verdicts", given)))


def publish(env: dict[str, str]) -> None:
    forge, category = Forge(env), category_of(env["AREA"])
    commit, own = env["GITHUB_SHA"], reading(env)
    earlier, before, made_of = forge.earlier(category)
    facts = {"made": made_of is not None, "of_a_later_commit": made_of is not None and forge.ahead(made_of, commit)}
    if decisions.decide("scan_report", "age", **facts) == "late":
        print(json.dumps({"event": "scan-late", "part": env["PART"]}))
        write_outputs(env, alerts="[]", again="true")
        return
    results = carried(checkout, earlier, before)
    settled(results, forge, own)
    sarif, unjudged = analysis(checkout, env, results, unpacked(env["CANDIDATES"], "candidates"))
    forge.upload(sarif, commit)
    # By the reading each alert names, not by what was open before: a publication made again gives the same numbers.
    names = [published(held["message"]["text"]) for held in results.values()]
    new = sorted(forge.open_alerts(category, {mark for _, _, by, mark in names if by == own}))
    print(json.dumps({"event": "scan-published", "part": env["PART"], "new": len(new)}))
    facts = {"some_unjudged": unjudged, "some_new": bool(new)}
    again = decisions.decide("scan_report", "pass", **facts) == "again"
    write_outputs(env, alerts=json.dumps(new), again=json.dumps(again))


def end(env: dict[str, str]) -> None:
    """What a job did not say, because it failed or never ran, is an empty text: it is no evidence."""
    facts = {
        "read": env["SCAN"] == "success",
        "handed_over": env["LEFT"] == "false",
        "published": env["REPORT"] == "success",
        "nothing_new": env["AGAIN"] == "false",
    }
    ended = decisions.decide("scan_rhythm", "end", **facts)
    print(json.dumps({"event": "scan-ended", "part": env["PART"], "end": ended}))
    write_outputs(env, end=ended)


def show(env: dict[str, str]) -> None:
    held = json.loads(Path(env["EARLIER"]).read_text(encoding="utf-8")) if "EARLIER" in env else {"analysis": None}
    results = carried(checkout, held["analysis"], lambda file: lines_of(held["files"][file]))
    sarif, unjudged = analysis(checkout, env, results, unpacked(env["CANDIDATES"], "candidates"))
    print(json.dumps({"unjudged": unjudged, "sarif": sarif}))


COMMANDS = {
    "admit": admit,
    "prepare": prepare,
    "pack": pack,
    "unpack": unpack,
    "judge": judge,
    "publish": publish,
    "end": end,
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
        if error.silent:
            print(silence.SILENCE)
        sys.stderr.write(f"unavailable: {error}\n")
        return 3
    except decisions.Undecided as error:
        sys.stderr.write(f"unavailable: no table decides {error}\n")
        return 3
    except (KeyError, IndexError, TypeError, ValueError, AttributeError, OSError, EOFError, zlib.error):
        # An answer of another shape. A traceback could show a line of it.
        sys.stderr.write("unavailable: an answer has another shape\n")
        return 3
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
