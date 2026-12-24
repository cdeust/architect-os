#!/usr/bin/env python3
"""Publish the answer of the Claude review on its pull request, and say its verdict to the workflow.

Runs in the job `Claude review verdict` of .github/workflows/claude-review.yml, after the review, with no model, no
identity token and no secret but the job's token, from the files of the default branch's commit
(docs/design/journal/201.md). The reviewer posts nothing itself: it returns JSON (`--json-schema`), which is
untrusted, since a prompt injected by the diff can shape it. This script

  - checks it against review.schema.json (beside this file), with the checker of the security review's publisher;
  - writes every field of it as one code span on one line, where GitHub renders no link, image, HTML or mention;
  - gives the whole text to the guard of the comments (comment-guard.py, beside this file), which refuses a
    mention, a line `Verdict:` anywhere but the last one after the link of this run, and the shape of a credential;
  - posts it, in as many comments as GitHub needs for it, and only then writes the verdict to $GITHUB_OUTPUT.

The verdict the merge resolver reads is not this comment: it is the step of the workflow that GitHub marks in
success for the value written here (`Verdict approve`, `Verdict block`). A verdict is `block` whenever the answer
holds a blocker, whatever its field `verdict` says.

A verdict is `block` too whenever the reviewer was not given the whole pull request, whatever it answered. The writer
of the input (scripts/ci_review_input.py) says it to the job: INPUT_COMPLETE is `true` and INPUT_CUT empty for a
whole input, and nothing else lets an `approve` through. A cut, a missing value or one that is not in the writer's
words gives `block` with the fixed line `review input incomplete: <what was cut>`: an author who hides a file behind
a large one obtains no approval, and the rule asks nothing of the model (docs/design/journal/201.md, § 4).

  publish.py render    reads the JSON on stdin and HEAD_SHA, INPUT_COMPLETE, INPUT_CUT; prints the text of the comments;
                       exit 0, or 2 when refused
  publish.py post      reads PARTS, the parts of the pull request, and ANSWERS, the directory with the answer about each
                       (.github/claude/answer.py), then INPUT and SESSIONS, how the job that writes the input and the
                       sessions ended the last time they were started, PR, HEAD_SHA, INPUT_COMPLETE, INPUT_CUT,
                       INPUT_REFUSED, GITHUB_REPOSITORY; posts the comments with gh and writes `verdict`. An input that
                       was not written, a session that failed, an answer refused and a part without one give no verdict:
                       the comment says which, with the blockers of the others, and the reason goes to
                       GITHUB_STEP_SUMMARY. Exit 0, 2 when PR is not a number (nothing posted), or 3 when gh fails (no
                       verdict)

A pull request larger than one session reads is reviewed in parts (scripts/ci_review_parts.py). Its review is the sum of
theirs: every blocker and every note, and `approve` only when each part is approved (docs/design/journal/429.md). A
session started again has the input it had, and is not told of what the attempt before found: a blocker of that one stays
open, and the part blocks. When the last attempt gives no answer there is no verdict, and the comment says the blockers
that the attempts before it found.

What an answer amounts to and what the review says are the decisions `said` and `verdict` of the program
rattle/pull_review, proved for any number of parts and read from the table it printed (.github/claude/decisions.py).

Only the standard library: the job installs nothing.
"""

from __future__ import annotations

import importlib.util
import json
import os
import re
import sys
from pathlib import Path
from typing import Any, NamedTuple

HERE = Path(__file__).resolve().parent


def _load(name: str, path: Path) -> Any:
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise ImportError(str(path))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# One checker of a schema, one code span, one reading of what the writer of the input says and one way to post for the
# two publishers; one guard for every comment.
shared = _load("security_publish", HERE.parent / "claude-security-review" / "publish.py")
guard = _load("comment_guard", HERE / "comment-guard.py")
decisions = _load("decisions", HERE.parent / "claude" / "decisions.py")

SCHEMA = HERE / "review.schema.json"
Refused = shared.Refused
REFUSED = (
    "### Claude review\n\nThe review returned an output that failed validation; "
    "nothing of it is published and it gives no verdict. The job summary says why.\n"
)
# Why a review gives no verdict, by what is missing. The words are the program's own: nothing of an answer is here.
TITLE = "### Claude review\n\n"
NO_ANSWER = "There is no answer that can be published{}: this review gives no verdict. The job summary says why.\n"
FAILED = "A session failed the last time it was started: this review gives no verdict.\n"
NO_INPUT = (
    "What the sessions were to read could not be written this time, so no session read anything: the log of the job that "
    "writes it says why. When the pull request has a newer commit, its own run judges that one.\n"
)
SHA = re.compile(r"[0-9a-f]{40}")


class Unanswered(Refused):
    """The session of a part failed the last time it was started, or the last answer about these parts is missing or
    refused, each for its reason: the review gives no verdict, and says what the others found."""

    def __init__(self, missing: dict[str, str], review: dict[str, Any]) -> None:
        said = "; ".join(f"{where}: {why}" if where else why for where, why in missing.items())
        super().__init__(said or "a session failed the last time it was started")
        parts = ", ".join(missing)  # empty for the whole one, which has no place
        self.why = NO_ANSWER.format(f" about {parts}" if parts else "") if missing else FAILED
        self.review = review


def span(text: str) -> str:
    """The code span of the security review's publisher, with `(at)` for its full-width at sign.

    The guard reads a comment as it reads (NFKC), where a full-width at sign is an at sign again: before a letter
    it would be a mention, and the guard would refuse the whole comment.
    """
    return shared.span(text).replace("＠", "(at)")


def parse(raw: str) -> dict[str, Any]:
    try:
        data = json.loads(raw, parse_constant=shared._no_constant)
    except (ValueError, RecursionError) as error:
        raise Refused(f"$: not JSON ({type(error).__name__})") from None
    shared.check(data, json.loads(SCHEMA.read_text(encoding="utf-8")))
    return data


class Part(NamedTuple):
    """What was answered about one part: the answer of the last attempt, None when it is not there or is refused, and
    the blockers of the attempts before that it does not name."""

    last: dict[str, Any] | None
    before: list[dict[str, Any]]


def part_of(attempts: list[str]) -> tuple[Part, str]:
    """What the attempts at one part answered, and why the last answer is refused, empty when it is not. An answer
    before it that is refused names no blocker: the attempt that gave it has said so, and has approved nothing."""
    read: list[dict[str, Any] | None] = []
    refused = ""
    for raw in attempts:
        try:
            read.append(parse(raw))
            refused = ""
        except Refused as error:
            read.append(None)
            refused = str(error)
    *earlier, last = read
    before: list[dict[str, Any]] = []
    for review in filter(None, earlier):
        before.extend(one for one in review["blockers"] if one not in (*blockers_of(last), *before))
    return Part(last, before), refused


def blockers_of(review: dict[str, Any] | None) -> list[dict[str, Any]]:
    return [] if review is None else review["blockers"]


def said(part: Part) -> str:
    """What the answers about one part amount to: `approves`, `blocks`, or `none` when the last one is not there."""
    return decisions.decide(
        "pull_review",
        "said",
        valid=part.last is not None,
        approves=part.last is not None and part.last["verdict"] == "approve",
        names_a_blocker=bool(blockers_of(part.last) or part.before),
    )


def merged(parts: list[Part]) -> dict[str, Any]:
    """The review of the whole pull request, from what was answered about each of its parts."""
    reviews = [part.last for part in parts if part.last is not None]
    return {
        "said": [said(part) for part in parts],
        "summaries": [review["summary"] for review in reviews],
        "blockers": [blocker for review in reviews for blocker in review["blockers"]],
        "before": [blocker for part in parts for blocker in part.before],
        "notes": [note for review in reviews for note in review["notes"]],
    }


def review_of(env) -> dict[str, Any]:
    """The review the sessions handed over, whole: one that gives no verdict is refused, with the reason of each part
    without an answer. An input that was refused has no part. A session that failed the last time it was started handed
    nothing over: what it answered before says what it found then, and approves nothing in its place."""
    if env.get("INPUT_REFUSED") == "true":
        return merged([])
    parts = [] if env.get("SESSIONS") == "success" else [Part(None, [])]
    missing: dict[str, str] = {}
    for where, attempts in shared.answers(env):
        part, refused = part_of(attempts)
        parts.append(part)
        if part.last is None:
            missing[where] = refused
    review = merged(parts)
    if verdict_of(review, env) == "none":
        raise Unanswered(missing, review)
    return review


def verdict_of(review: dict[str, Any], env) -> str:
    """`approve`, `block`, or `none` when the answers give none. Only the writer's own word, `true`, says that the input
    was refused and that no model ran."""
    return decisions.decide(
        "pull_review",
        "verdict",
        refused=env.get("INPUT_REFUSED") == "true",
        input_whole=shared.incomplete(env) is None,
        has_parts=bool(review["said"]),
        some_unanswered="none" in review["said"],
        some_block="blocks" in review["said"],
    )


def listed(title: str, blockers: list[dict[str, Any]], start: int) -> str:
    """The blockers under their title, numbered from `start`; nothing for none."""
    lines = (
        f"\n{index}. {span(blocker['file'] + ':' + str(blocker['line']))} {span(blocker['title'])}\n\n"
        f"   {span(blocker['description'])}\n"
        for index, blocker in enumerate(blockers, start=start)
    )
    return f"\n**{title}**\n{''.join(lines)}" if blockers else ""


def all_listed(title: str, review: dict[str, Any]) -> str:
    """The blockers of the last answers under this title, then those that an attempt before found."""
    before = "Blockers that an attempt before this one found, still open"
    return listed(title, review["blockers"], 1) + listed(before, review["before"], len(review["blockers"]) + 1)


def render(review: dict[str, Any], env) -> tuple[str, str]:
    """The text of the review, and its last lines, which no comment may cut: the link of the run and the verdict."""
    link = guard.run_link()
    if link is None:
        raise Refused("no run to link the verdict to")
    head = env.get("HEAD_SHA", "")
    if not SHA.fullmatch(head):
        raise Refused("the head of the review is not what the workflow writes")
    notes = review["notes"]
    parts = [f"### Claude review\n\nReview of commit `{head}`.\n\n"]
    summaries = [span(summary) for summary in review["summaries"]]
    if len(summaries) == 1:
        parts.append(f"{summaries[0]}\n")
    else:
        parts.extend(f"- Part {part} of {len(summaries)}: {said}\n" for part, said in enumerate(summaries, start=1))
    parts.append(all_listed("Blockers", review) or "\nNo blocker.\n")
    if notes:
        parts.append("\n**Notes, no action before merge**\n\n" + "".join(f"- {span(note)}\n" for note in notes))
    parts.append(shared.not_whole(shared.incomplete(env)))
    return guarded("".join(parts), f"\n{link}\nVerdict: {verdict_of(review, env)}\n")


def guarded(text: str, last: str) -> tuple[str, str]:
    """A comment and its last lines, once the guard has read the whole of it, so that no cut between two comments hides
    a credential from it."""
    if guard.decide({"tool_name": guard.TRACKING, "tool_input": {"body": text + last}}) is not None:
        raise Refused("the guard of the comments refused the comment")
    return text, last


def refusal(error: Exception) -> tuple[str, str]:
    """What is said of a review that gives no verdict: why, the blockers that the answers of every attempt name, and the
    run its sessions can be started again from. Nothing of an answer when the guard refuses that."""
    if not isinstance(error, Unanswered):
        return REFUSED, ""
    found = all_listed("Blockers that the answers name", error.review)
    try:
        return guarded(TITLE + error.why + found, again())
    except Refused:
        return REFUSED, ""


def again() -> str:
    """The last lines of a review that gives no verdict: where to start it again."""
    return linked("\nStarted again, this run gives the whole review.\n")


def linked(text: str) -> str:
    """The last lines of a comment that gives no verdict, with the link of the run; nothing without that link."""
    link = guard.run_link()
    return "" if link is None else f"{text}\n{link}\n"


# The comment of a pull request the writer of the input refused (terminal control characters, journal §232): no model
# ran, nothing of the pull request is quoted, and the verdict is `block`.
REFUSED_INPUT = (
    "### Claude review\n\nreview input refused: the pull request carries terminal control bytes; strip them; "
    "no review was made.\n"
)


def refused_input(env) -> str:
    """The comment for a refused input, with the link of the run and the verdict; the guard judges it too."""
    link = guard.run_link()
    if link is None:
        raise Refused("no run to link the verdict to")
    return "".join(guarded(REFUSED_INPUT, f"\n{link}\nVerdict: {verdict_of(review_of(env), env)}\n"))


def write_verdict(verdict: str) -> None:
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
        out.write(f"verdict={verdict}\n")


def main(argv: list[str]) -> int:
    env = os.environ
    if argv == ["render"]:
        try:
            sys.stdout.write("".join(render(merged([Part(parse(sys.stdin.read()), [])]), env)))
        except (Refused, OSError, re.error) as error:
            sys.stderr.write(f"refused: {error}\n")
            return 2
        return 0
    if argv == ["post"]:
        if not env.get("PR", "").isdigit():
            shared.summary("The review was not posted: PR is not a number.")
            return 2
        if env.get("INPUT") != "success":
            shared.summary(NO_INPUT.rstrip())
            return shared.post(TITLE + NO_INPUT + linked(""))
        if env.get("INPUT_REFUSED") == "true":
            try:
                body = refused_input(env)
            except Refused as error:
                shared.summary(f"The comment of a refused input was refused: `{error}`.")
                return shared.post(REFUSED)
            shared.summary("review input refused: the pull request carries terminal control bytes")
            code = shared.post(body)
            if code == 0:
                write_verdict(verdict_of(review_of(env), env))
            return code
        try:
            review = review_of(env)
            text, last = render(review, env)
        except (Refused, OSError, re.error) as error:
            reason = str(error) if isinstance(error, Refused) else type(error).__name__
            shared.summary(f"The output of the review was refused: `{reason}`.")
            return shared.post(*shared.comments(*refusal(error)))
        cut = shared.incomplete(env)
        if cut is not None:
            shared.summary(f"review input incomplete: {cut}")
        code = shared.post(*shared.comments(text, last))
        if code == 0:
            write_verdict(verdict_of(review, env))
        return code
    sys.stderr.write("usage: publish.py render | post\n")
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
