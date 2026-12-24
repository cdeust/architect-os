#!/usr/bin/env python3
"""Publish the findings of the Claude security review on its pull request.

Runs in the job `publish` of .github/workflows/claude-security-review.yml, after the review, with no model and no
secret but the job's token. The reviewer posts nothing itself: it returns JSON (`--json-schema`), which is untrusted,
since a prompt injected by the diff can shape it. This script checks it against findings.schema.json (beside this
file), neutralises what a reader could act on (an @mention, which an app such as Codex obeys whoever writes it; a
line `Verdict:`, which a merge resolver reads; a link, an image, HTML: each field is one code span on one line
after a prefix), refuses an answer that holds the shape of a credential, and writes one comment, or as many as GitHub
needs for the whole answer (docs/design/journal/429.md).

  publish.py render    reads the JSON on stdin, prints the text of the comments; exit 0, or 2 when the JSON is refused
  publish.py post      reads PARTS, the parts of the pull request, and ANSWERS, the directory with the answer about each
                       (.github/claude/answer.py), then PR, INPUT_REFUSED, GITHUB_REPOSITORY, RUN_URL; posts the
                       comments with gh. A part whose JSON is refused, or that has none, is named, and the findings of
                       the others are posted; when every one is refused, a fixed notice is. The reason goes to
                       GITHUB_STEP_SUMMARY; exit 0, 2 when PR is not a number (nothing posted), or 3 when gh fails.
                       For want of an answer it also writes the line that starts the job again
                       (.github/claude/silence.py), and what an attempt before posted is not posted twice

Only the standard library: the job installs nothing.
"""

from __future__ import annotations

import importlib.util
import json
import os
import re
import runpy
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any, Iterable, Iterator

HERE = Path(__file__).resolve().parent
SCHEMA = HERE / "findings.schema.json"
# How a text reads, and the shapes of a credential that no comment may carry, whatever the reviewer was made to return:
# both are written once, for the guard of the comments of the Claude review and for the host. A file of shapes that its
# rules refuse stops this script before it posts anything.
guard = runpy.run_path(str(HERE.parent / "claude-review" / "comment-guard.py"))
visible = guard["visible"]
CREDENTIALS = guard["credential_shapes"]()
_spec = importlib.util.spec_from_file_location("silence", HERE.parent / "claude" / "silence.py")
assert _spec is not None and _spec.loader is not None
silence = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(silence)
# source: what the REST API of GitHub answers to a longer comment: "body is too long (maximum is 65536 characters)".
COMMENT_MAX = 65_536
HEADER = "### Claude security review\n\nAdvisory: these findings block no merge (docs/infrastructure.md).\n"
REFUSED = (
    "### Claude security review\n\nThe review returned an output that failed validation; "
    "nothing of it is published. The job summary says why.\n"
)
# The comment of a pull request the writer of the input refused (terminal control characters, docs/design/journal/
# 232.md): no model ran and nothing of the pull request is quoted.
REFUSED_INPUT = (
    "### Claude security review\n\nreview input refused: the pull request carries terminal control bytes; "
    "strip them; no review was made.\n"
)
# source: operational bound on one `gh` call, far above its usual second.
GH_TIMEOUT_SECONDS = 60


class Refused(ValueError):
    """The output of the reviewer does not satisfy the schema.

    Its message is written to the job summary, which GitHub renders: it names a place of the schema (keys the schema
    declares, indexes) and never a byte of the answer, which is untrusted.
    """


def check(value: Any, schema: dict[str, Any], where: str = "$") -> None:
    """Check `value` against the subset of JSON Schema findings.schema.json uses; refuse any other keyword."""
    known = {
        "type", "enum", "required", "properties", "additionalProperties", "items",
        "maxItems", "minLength", "maxLength", "minimum", "maximum",
    }
    unknown = set(schema) - known
    if unknown:
        raise Refused(f"{where}: schema keyword not supported: {sorted(unknown)}")
    if "enum" in schema and value not in schema["enum"]:
        raise Refused(f"{where}: not one of {schema['enum']}")
    kind = schema.get("type")
    if kind == "object":
        if not isinstance(value, dict):
            raise Refused(f"{where}: not an object")
        for key in schema.get("required", []):
            if key not in value:
                raise Refused(f"{where}: missing {key}")
        properties = schema.get("properties", {})
        if schema.get("additionalProperties") is False:
            extra = set(value) - set(properties)
            if extra:
                raise Refused(f"{where}: {len(extra)} unexpected keys")
        for key, inner in value.items():
            if key in properties:
                check(inner, properties[key], f"{where}.{key}")
    elif kind == "array":
        if not isinstance(value, list):
            raise Refused(f"{where}: not an array")
        if len(value) > schema.get("maxItems", len(value)):
            raise Refused(f"{where}: more than {schema['maxItems']} items")
        for index, inner in enumerate(value):
            check(inner, schema.get("items", {}), f"{where}[{index}]")
    elif kind == "string":
        if not isinstance(value, str):
            raise Refused(f"{where}: not a string")
        if not schema.get("minLength", 0) <= len(value) <= schema.get("maxLength", len(value)):
            raise Refused(f"{where}: length out of bounds")
    elif kind in ("integer", "number"):
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise Refused(f"{where}: not a number")
        if kind == "integer" and not isinstance(value, int):
            raise Refused(f"{where}: not an integer")
        if value < schema.get("minimum", value) or value > schema.get("maximum", value):
            raise Refused(f"{where}: out of bounds")
    elif kind is not None:
        raise Refused(f"{where}: schema type not supported: {kind}")


def span(text: str) -> str:
    """Text a reader cannot act on, as one code span on one line.

    In a code span GitHub renders no Markdown link or image, no autolink, no HTML and no entity: they show as text. A
    backtick of the text, which would close the span, becomes an apostrophe. `@` becomes `\uff20`, so no mention
    notifies and no app that reads the raw text sees one. The span is also what keeps a `Verdict:` line out: a field
    is one span on one line, so a line of the comment that holds it begins with a backtick or with the prefix of the
    field, never with `Verdict:`.
    """
    flat = " ".join(line.strip() for line in visible(text).splitlines() if line.strip())
    return "`" + flat.replace("`", "'").replace("@", "\uff20") + "`"


RUN_URL = re.compile(r"https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/actions/runs/[0-9]+")


def _no_constant(name: str) -> Any:
    """`NaN`, `Infinity` and `-Infinity`, which `json` accepts and JSON does not."""
    raise ValueError(name)


def parse(raw: str) -> list[dict[str, Any]]:
    try:
        data = json.loads(raw, parse_constant=_no_constant)
    except (ValueError, RecursionError) as error:
        raise Refused(f"$: not JSON ({type(error).__name__})") from None
    check(data, json.loads(SCHEMA.read_text(encoding="utf-8")))
    return data["findings"]


def findings_of(env: Any) -> tuple[list[dict[str, Any]], list[str]]:
    """The findings about the parts of the pull request, in order, and the places of the parts without an answer. What
    an attempt before found stays: the session of this one was not told of it."""
    found, unread = [], []
    for where, attempts in answers(env):
        refused = None
        for raw in attempts:
            try:
                found.extend(finding for finding in parse(raw) if finding not in found)
                refused = None
            except Refused as error:
                refused = error
        if refused is not None:
            summary(f"The output of the review was refused{where and f' for {where}'}: `{refused}`.")
            unread.append(where)
    if len(unread) == len(answers(env)):
        raise Refused("no part of the pull request has an answer")
    return found, unread


def render(findings: list[dict[str, Any]], run_url: str = "", unread: Iterable[str] = ()) -> str:
    parts = [HEADER]
    if RUN_URL.fullmatch(run_url):
        parts.append(f"[Run]({run_url})\n")
    for where in unread:
        parts.append(f"\nNo answer could be published for {where} of the pull request: its files are not reviewed.\n")
    if not findings:
        parts.append("\nNo security finding passed the filter.\n")
    for index, finding in enumerate(findings, start=1):
        parts.append(
            f"\n**{index}. {finding['severity']}** {span(finding['category'])} "
            f"{span(finding['file'] + ':' + str(finding['line']))} (confidence {finding['confidence']:.2f})\n\n"
            f"- Description: {span(finding['description'])}\n"
            f"- Exploit scenario: {span(finding['exploit_scenario'])}\n"
            f"- Recommendation: {span(finding['recommendation'])}\n"
        )
    body = "".join(parts)
    # Every byte of the answer reaches the body through span(), which already removed what renders as nothing.
    if any(shape.search(body) for shape in CREDENTIALS):
        raise Refused("the answer holds the shape of a credential")
    return body


def pieces(line: str, room: int) -> Iterator[str]:
    """A line, in pieces of at most `room` characters. A code span is closed where it is cut and opened again after, and
    no cut leaves two backticks side by side, which Markdown reads as another span. Outside a span, the cut comes after
    the last one, or at `room` where there is none."""
    while len(line) > room:
        at = room - 1
        while "`" in line[at - 1 : at + 1]:
            at -= 1
        inside = "`" if line.count("`", 0, at) % 2 else ""
        if not inside:
            at = line.rfind("`", 0, at) + 1 or room
        yield line[:at] + inside
        line = inside + line[at:]
    yield line


def comments(text: str, last: str = "", each: str = "") -> list[str]:
    """The text in as many comments as GitHub needs, cut between two lines. `last` ends the last one, unbroken, and
    `each` ends every one. More than one says its place among them."""
    room = COMMENT_MAX - len(each) - len(place(len(text), len(text)))
    held = [""]
    for line in [*(piece for line in re.findall(r".*\n|.+$", text) for piece in pieces(line, room)), last]:
        if len(held[-1]) + len(line) > room:
            held.append("")
        held[-1] += line
    return [(place(rank, len(held)) if len(held) > 1 else "") + part + each for rank, part in enumerate(held, start=1)]


def place(rank: int, count: int) -> str:
    return f"Part {rank} of {count}.\n\n"


def answer(env: Any, name: str = "ANSWER") -> str:
    """The answer the job of the model handed over, or what another job did, as the file the variable names; empty when
    there is none, which no schema takes."""
    file = Path(env.get(name, ""))
    return file.read_text(encoding="utf-8") if file.is_file() else ""


def answers(env: Any) -> list[tuple[str, list[str]]]:
    """What the sessions answered about each part of the pull request, in order, with the place of the part, empty when
    it is the whole one. PARTS is what the writer of the input said (scripts/ci_review_input.py), so a part without an
    answer is here, with an empty one. A session can be started again on the input it had: its answers come by attempt,
    and the last one is that of the last attempt (.github/claude/answer.py)."""
    try:
        parts = json.loads(env.get("PARTS", ""))
    except ValueError:
        parts = None
    if not isinstance(parts, list) or parts != list(range(1, len(parts) + 1)) or not parts:
        raise Refused("the writer of the input did not say its parts")
    held: dict[int, dict[int, Path]] = {part: {} for part in parts}
    for file in Path(env.get("ANSWERS", "")).glob("*-*.json"):
        part, _, attempt = file.stem.partition("-")
        if part.isdecimal() and attempt.isdecimal() and int(part) in held:
            held[int(part)][int(attempt)] = file
    return [
        (
            f"part {part} of {len(parts)}" if len(parts) > 1 else "",
            [answer({"ANSWER": str(attempts[number])}) for number in sorted(attempts)] or [""],
        )
        for part, attempts in held.items()
    ]


def summary(line: str) -> None:
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(line + "\n")


class NotTaken(Exception):
    """GitHub refused a call, or did not answer it."""


def mark() -> str:
    """The end of every comment of this run, which GitHub does not show: an attempt after the first knows by it what the
    one before posted, whatever any other run says."""
    return f"\n\n<!-- run {os.environ['GITHUB_RUN_ID']} -->"


def post(text: str, last: str = "") -> int:
    """Posts the text, in as many comments as GitHub needs, in order. The first one it does not take ends it. An attempt
    after the first goes on where the one before stopped."""
    bodies = comments(text, last, mark())
    try:
        there = [] if os.environ["GITHUB_RUN_ATTEMPT"] == "1" else posted()
        for body in bodies[taken(bodies, there) :]:
            post_one(body)
    except NotTaken as refused:
        summary(f"The findings could not be posted ({refused}).")
        return 3
    return 0


def taken(bodies: list[str], there: list[str]) -> int:
    """How many of these comments, from the first one, are the last that this run left among those that are there.

    A job that got no answer starts again (scripts/ci_job_retry.py), and what it posted before stays, the comment whose
    answer was lost too. One that is there and is not the last word of the run is posted again: another attempt said
    something else after it."""
    wanted, end = [body.strip() for body in bodies], mark().strip()
    mine = [body.strip() for body in there if body.strip().endswith(end)]
    return max(count for count in range(len(wanted) + 1) if mine[len(mine) - count :] == wanted[:count])


def posted() -> list[str]:
    """The comments of this workflow's author on the pull request, the oldest first.
    source: https://docs.github.com/en/rest/issues/comments#list-issue-comments, "ordered by ascending ID" """
    listing = f"repos/{os.environ['GITHUB_REPOSITORY']}/issues/{os.environ['PR']}/comments?per_page=100"
    ours = '.[] | select(.user.login == "github-actions[bot]") | .body | tojson'
    # A text can hold U+2028. jq writes it as it is, and splitlines() would end a line there.
    return [json.loads(line) for line in gh("api", listing, "--paginate", "--jq", ours).split("\n") if line]


def post_one(body: str) -> None:
    with tempfile.TemporaryDirectory() as scratch:
        file = Path(scratch) / "body.md"
        file.write_text(body, encoding="utf-8")
        gh("pr", "comment", os.environ["PR"], "--repo", os.environ["GITHUB_REPOSITORY"], "--body-file", str(file))


def gh(*arguments: str) -> str:
    """What `gh` writes. When it fails for want of an answer the job says so, and starts again."""
    with tempfile.TemporaryDirectory() as config:
        # A closed environment: the token, the path, and a config directory of its own.
        env = {
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            "GH_TOKEN": os.environ["GH_TOKEN"],
            "GH_CONFIG_DIR": config,
            "GH_PROMPT_DISABLED": "1",
        }
        try:
            said = silence.answer_of(["gh", *arguments], env=env, timeout=GH_TIMEOUT_SECONDS)
        except silence.Unanswered as silent:
            print(silence.SILENCE)
            raise NotTaken(str(silent)) from None
        except subprocess.CalledProcessError as refused:
            raise NotTaken(f"gh exited {refused.returncode}") from None
    return str(said, "utf-8", "replace")


def main(argv: list[str]) -> int:
    if argv == ["render"]:
        try:
            sys.stdout.write(render(parse(sys.stdin.read())))
        except Refused as error:
            sys.stderr.write(f"refused: {error}\n")
            return 2
        return 0
    if argv == ["post"]:
        if not os.environ.get("PR", "").isdigit():
            summary("The findings were not posted: PR is not a number.")
            return 2
        # Only the writer's own word, `true`, says that no model ran.
        if os.environ.get("INPUT_REFUSED") == "true":
            summary("review input refused: the pull request carries terminal control bytes")
            return post(REFUSED_INPUT)
        try:
            found, unread = findings_of(os.environ)
            text = render(found, os.environ.get("RUN_URL", ""), unread)
        except Refused as error:
            summary(f"The review was not published: `{error}`.")
            return post(REFUSED)
        return post(text)
    sys.stderr.write("usage: publish.py render | post\n")
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
