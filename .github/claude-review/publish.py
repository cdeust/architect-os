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
open, and the part blocks.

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
from typing import Any

HERE = Path(__file__).resolve().parent


def _load(name: str, path: Path) -> Any:
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise ImportError(str(path))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# One checker of a schema, one code span and one way to post for the two publishers; one guard for every comment.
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
    "writes it says why. When the pull request has a newer commit, that one has a review of its own.\n"
)
SHA = re.compile(r"[0-9a-f]{40}")
# What the writer of the input says of a cut: its own fixed words and numbers, never a path or a byte of the pull
# request. A value outside this alphabet is not the writer's, and is not published.
CUT = re.compile(r"[a-z0-9 .;]{1,200}")
UNSAID = "the writer of the input did not say that it is complete"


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


def found_before(review: dict[str, Any], attempts: list[str]) -> list[dict[str, Any]]:
    """The blockers of the answers that attempts before gave about a part, and that its last one does not name. An
    answer that is refused has none: the attempt that gave it has said so, and has approved nothing."""
    found: list[dict[str, Any]] = []
    for raw in attempts:
        try:
            named = parse(raw)["blockers"]
        except Refused:
            continue
        found.extend(blocker for blocker in named if blocker not in (*review["blockers"], *found))
    return found


def said(review: dict[str, Any] | None) -> str:
    """What the answers about one part amount to: `approves`, `blocks`, or `none` when the last one is not there."""
    return decisions.decide(
        "pull_review",
        "said",
        valid=review is not None,
        approves=review is not None and review["verdict"] == "approve",
        names_a_blocker=review is not None and bool(review["blockers"] or review["before"]),
    )


def merged(answered: list[dict[str, Any] | None]) -> dict[str, Any]:
    """The review of the whole pull request, from those of its parts; None is a part without one."""
    reviews = [review for review in answered if review is not None]
    return {
        "said": [said(review) for review in answered],
        "summaries": [review["summary"] for review in reviews],
        "blockers": [blocker for review in reviews for blocker in review["blockers"]],
        "before": [blocker for review in reviews for blocker in review["before"]],
        "notes": [note for review in reviews for note in review["notes"]],
    }


def review_of(env) -> dict[str, Any]:
    """The review the sessions handed over, whole: one that gives no verdict is refused, with the reason of each part
    without an answer. An input that was refused has no part. A session that failed the last time it was started handed
    nothing over: what it answered before says what it found then, and approves nothing in its place."""
    if env.get("INPUT_REFUSED") == "true":
        return merged([])
    answered: list[dict[str, Any] | None] = [] if env.get("SESSIONS") == "success" else [None]
    missing: dict[str, str] = {}
    for where, attempts in shared.answers(env):
        try:
            review = parse(attempts[-1])
            answered.append({**review, "before": found_before(review, attempts[:-1])})
        except Refused as error:
            answered.append(None)
            missing[where] = str(error)
    review = merged(answered)
    if verdict_of(review, env) == "none":
        raise Unanswered(missing, review)
    return review


def incomplete(env) -> str | None:
    """What was cut of the input of the review, in the writer's words; None for an input said to be whole."""
    complete, cut = env.get("INPUT_COMPLETE", ""), env.get("INPUT_CUT", "")
    if complete == "true" and cut == "":
        return None
    if complete == "false" and CUT.fullmatch(cut):
        return cut
    return UNSAID


def verdict_of(review: dict[str, Any], env) -> str:
    """`approve`, `block`, or `none` when the answers give none. Only the writer's own word, `true`, says that the input
    was refused and that no model ran."""
    return decisions.decide(
        "pull_review",
        "verdict",
        refused=env.get("INPUT_REFUSED") == "true",
        input_whole=incomplete(env) is None,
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


def render(review: dict[str, Any], env) -> tuple[str, str]:
    """The text of the review, and its last lines, which no comment may cut: the link of the run and the verdict."""
    link = guard.run_link()
    if link is None:
        raise Refused("no run to link the verdict to")
    head = env.get("HEAD_SHA", "")
    if not SHA.fullmatch(head):
        raise Refused("the head of the review is not what the workflow writes")
    blockers, before, notes = review["blockers"], review["before"], review["notes"]
    parts = [f"### Claude review\n\nReview of commit `{head}`.\n\n"]
    summaries = [span(summary) for summary in review["summaries"]]
    if len(summaries) == 1:
        parts.append(f"{summaries[0]}\n")
    else:
        parts.extend(f"- Part {part} of {len(summaries)}: {said}\n" for part, said in enumerate(summaries, start=1))
    if not blockers and not before:
        parts.append("\nNo blocker.\n")
    parts.append(listed("Blockers", blockers, 1))
    parts.append(listed("Blockers that an attempt before this one found, still open", before, len(blockers) + 1))
    if notes:
        parts.append("\n**Notes, no action before merge**\n\n" + "".join(f"- {span(note)}\n" for note in notes))
    cut = incomplete(env)
    if cut is not None:
        parts.append(f"\nreview input incomplete: {cut}\n\nThe reviewer did not read the whole pull request.\n")
    return guarded("".join(parts), f"\n{link}\nVerdict: {verdict_of(review, env)}\n")


def guarded(text: str, last: str) -> tuple[str, str]:
    """A comment and its last lines, once the guard has read the whole of it, so that no cut between two comments hides
    a credential from it."""
    if guard.decide({"tool_name": guard.TRACKING, "tool_input": {"body": text + last}}) is not None:
        raise Refused("the guard of the comments refused the comment")
    return text, last


def refusal(error: Exception) -> tuple[str, str]:
    """What is said of a review that gives no verdict: why, the blockers that the answers name, and the run its sessions
    can be started again from. Nothing of an answer when the guard refuses that."""
    if not isinstance(error, Unanswered):
        return REFUSED, ""
    found = listed("Blockers that the answers name", error.review["blockers"] + error.review["before"], 1)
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
            sys.stdout.write("".join(render(merged([{**parse(sys.stdin.read()), "before": []}]), env)))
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
        cut = incomplete(env)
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
