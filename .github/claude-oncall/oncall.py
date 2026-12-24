#!/usr/bin/env python3
"""The thread of an incident: what is posted in it, the decision its owner takes there, and what is learnt from it.

Runs in the jobs of .github/workflows/bands.yml, live.yml and oncall.yml that run no model (docs/design/journal/423.md).
An incident is an issue labelled `incident` that this script opened: one at a time for each source, `gate` (the control
bands of main) and `live` (the version users are on). A script detects, Claude diagnoses, a person decides and closes.

  oncall.py version    TAG and VERSIONS for the probe of the live version; no output before the first deployment
  oncall.py judge      TAG: what the machines of this run saw of it, and whether that is news
  oncall.py gate       READING, ALERT: opens or follows the incident of the gate, before any model is asked. Once the
                       session has ended, ANSWER, MINUTES, REVERT and ROLLBACK too: completes it with what came of it
  oncall.py returned   ROLLBACK, PLAN, RESULT: says in it what became of the return the control bands started
  oncall.py live       TAG, STATE, FAILURES, then ANSWER and MINUTES too: the same for the live version
  oncall.py decide     the event: `/rollback`, alone in a comment of the owner, about the version the thread said last
  oncall.py confirm    BEFORE, WHY, RESULT, the event: answers it with the version users are on, whatever became of it
  oncall.py thread     the event: writes the closed thread for the session that drafts its lesson
  oncall.py learn      ANSWER, the event: commits the lesson on a new branch, for a pull request

ALERT and ANSWER are files: the alert of the day, and the answer of the model (.github/claude/answer.py). MINUTES is the
limit of the job. Every one also reads GITHUB_REPOSITORY, GITHUB_SERVER_URL, GITHUB_SHA, GITHUB_RUN_ID,
GITHUB_RUN_ATTEMPT and GH_TOKEN, and writes GITHUB_OUTPUT. This repository
is public: anyone may comment, so only the owner and this script are read in a thread. The answers of the model are
untrusted: each text is one code span a line, and a claim is posted only with a link to a run, a job or a line that this
script found. Nothing here writes a file of the repository but the lessons. A job that GitHub left without an answer
says it (.github/claude/silence.py) and starts again: what it posted or committed before is found, and not done twice.

Only the standard library: the job installs nothing.
"""

from __future__ import annotations

import json
import os
import re
import runpy
import subprocess
import sys
import time
import uuid
from pathlib import Path
from typing import Any, Callable, Iterable, NamedTuple
from urllib.parse import quote

HERE = Path(__file__).resolve().parent
bot = runpy.run_path(str(HERE.parent / "claude" / "mention.py"))
shared, comment, span, silence = bot["shared"], bot["comment"], bot["review"]["span"], bot["silence"]
Call = Callable[..., Any]
Env = dict[str, str]
STARTED = time.monotonic()

# source: the account of GITHUB_TOKEN, `41898282+github-actions[bot]@users.noreply.github.com` (README of
# actions/checkout, "Push a commit using the built-in token").
BOT = 41898282
LABEL = "incident"
LESSONS = ".github/claude-oncall/lessons.md"
DECISION = "/rollback"
TITLES = {
    "gate": "The gate on main left its control bands",
    "live": "The version users are on does not install",
}
TAG = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}")
# In place of the version users are on: there is none, or GitHub did not tell. No tag has this shape.
NONE = "-"
# The last line of everything this script posts: what the next run reads. The text of a model is never the last line.
MARK = re.compile(
    r"<!-- incident source=(gate|live) state=(out|back|returned|answered) id=([A-Za-z0-9_.-]+)"
    rf" live=({TAG.pattern}|{NONE}) -->"
)
# What the name of a breach ends with while nobody has explained it: its explanation is news, and not the reverse.
UNEXPLAINED = "-unexplained"
SOURCE = re.compile(
    r"run ([1-9][0-9]{0,19})(?: job ([1-9][0-9]{0,19}))?|([A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*)#L([1-9][0-9]{0,6})"
)
# The steps of release-try.yml a user would live through too. Any other step that fails says nothing of the version.
PROBES = ("Download it from its public address", "Install it and prepare the example Plan")


class Refused(ValueError):
    """The message is fixed text: never a byte of an answer, of a comment or of the model."""


class Mark(NamedTuple):
    """What a post of this script says to the next run; `live` is the version its reader was told users are on."""

    source: str
    state: str
    name: str
    live: str


def absent(call: Call, path: str) -> Any:
    """What GitHub answers, or None when it has no such thing."""
    try:
        return call(path)
    except subprocess.CalledProcessError as error:
        if b"HTTP 404" in error.stderr:
            return None
        raise


def pages(call: Call, path: str, key: str | None = None) -> list[Any]:
    held: list[Any] = []
    page = 1
    # source: "per_page: the number of results per page (max 100)", REST API of GitHub.
    while found := (lambda answer: answer[key] if key else answer)(call(f"{path}per_page=100&page={page}")):
        held += found
        page += 1
    return held


def output(env: Env, **values: str) -> None:
    with open(env["GITHUB_OUTPUT"], "a", encoding="utf-8") as file:
        for name, value in values.items():
            end = uuid.uuid4().hex
            file.write(f"{name}<<{end}\n{value}\n{end}\n")


def address(env: Env, path: str) -> str:
    return f"{env['GITHUB_SERVER_URL']}/{env['GITHUB_REPOSITORY']}/{path}"


def run_link(env: Env) -> str:
    return f"[run {env['GITHUB_RUN_ID']}]({address(env, 'actions/runs/' + env['GITHUB_RUN_ID'])})"


# The thread.


def mark_of(post: dict[str, Any]) -> Mark | None:
    """The mark of a post of this script; None for the post of anyone else."""
    if post["user"]["id"] != BOT:
        return None
    lines = (post["body"] or "").splitlines()
    found = MARK.fullmatch(lines[-1]) if lines else None
    return Mark(*found.groups()) if found else None


def signed(text: str, mark: Mark) -> list[str]:
    """What this script posts of a text: as many posts as GitHub needs, each with the mark."""
    end = f"\n\n<!-- incident source={mark.source} state={mark.state} id={mark.name} live={mark.live} -->"
    return shared.comments(text, each=end)


def incidents(call: Call, source: str, state: str) -> list[dict[str, Any]]:
    held = [(issue, mark_of(issue)) for issue in pages(call, f"/issues?labels={LABEL}&state={state}&")]
    return [
        issue for issue, mark in held if mark is not None and mark.source == source and "pull_request" not in issue
    ]


def open_incident(call: Call, source: str) -> dict[str, Any] | None:
    return next(iter(incidents(call, source, "open")), None)


def comments_of(call: Call, number: int) -> list[dict[str, Any]]:
    return pages(call, f"/issues/{number}/comments?")


def posts_of(call: Call, incident: dict[str, Any] | None) -> list[dict[str, Any]]:
    return [] if incident is None else [incident, *comments_of(call, incident["number"])]


def marks_of(posts: list[dict[str, Any]]) -> list[Mark]:
    """What the thread already says of the measure, in its order."""
    return [mark for mark in map(mark_of, posts) if mark is not None and mark.state in ("out", "back")]


def is_news(said: list[Mark], state: str, name: str) -> bool:
    """A failure is said once until it is over, and its end once."""
    if state == "back":
        return bool(said) and said[-1].state == "out"
    ended = max((index for index, mark in enumerate(said) if mark.state == "back"), default=-1)
    return {name, name.removesuffix(UNEXPLAINED)}.isdisjoint(mark.name for mark in said[ended + 1 :])


def is_settled(call: Call, source: str, name: str, day: str) -> bool:
    """Whether an incident a person closed already told this breach of that day: a late explanation opens no other."""
    breach = name.removesuffix(UNEXPLAINED)
    return any(
        mark.state == "out" and mark.name.removesuffix(UNEXPLAINED) == breach
        for issue in incidents(call, source, "closed")
        if issue["closed_at"][:10] >= day
        for mark in marks_of(posts_of(call, issue))
    )


def follow(env: Env, call: Call, mark: Mark, text: str, day: str = "") -> None:
    """Opens the incident or adds to it. `day` is the day of a breach, which stays past; a state of today has none."""
    incident, bodies = open_incident(call, mark.source), signed(text, mark)
    posts = posts_of(call, incident)
    lately = since_the_other(posts, mark.state)
    if incident is not None and bodies[0] in written(lately):
        # The same job started again: what it had not posted yet is still owed.
        add(call, incident, lately, bodies)
        return
    if not is_news(marks_of(posts), mark.state, mark.name):
        return
    if day != "" and is_settled(call, mark.source, mark.name, day):
        return
    if incident is None:
        if absent(call, f"/labels/{LABEL}") is None:
            call("/labels", {"name": LABEL, "color": "b60205", "description": "Opened by Claude on call"})
        owner, title = env["GITHUB_REPOSITORY"].split("/")[0], TITLES[mark.source]
        first = bodies.pop(0)
        incident = call("/issues", {"title": title, "body": first, "labels": [LABEL], "assignees": [owner]})
    add(call, incident, lately, bodies)


def since_the_other(posts: list[dict[str, Any]], state: str) -> list[dict[str, Any]]:
    """The posts after the last one of the other state: a failure that comes back after its end is said again."""
    other = {"out": "back", "back": "out"}[state]
    marks = [mark_of(post) for post in posts]
    ended = max((index for index, mark in enumerate(marks) if mark is not None and mark.state == other), default=-1)
    return posts[ended + 1 :]


def written(posts: list[dict[str, Any]]) -> set[str]:
    return {post["body"] for post in posts if mark_of(post) is not None}


def add(call: Call, incident: dict[str, Any], posts: list[dict[str, Any]], bodies: list[str]) -> None:
    """Each once: the same job started again finds there what it had posted."""
    for body in bodies:
        if body not in written(posts):
            call(f"/issues/{incident['number']}/comments", {"body": body})


def answer(call: Call, incident: dict[str, Any], mark: Mark, text: str) -> None:
    add(call, incident, comments_of(call, incident["number"]), signed(text, mark))


def choices(live: str) -> str:
    """What the owner may do. A return is decided about the version named here, and about no other."""
    back = (
        f"- `{DECISION}`, alone in a new comment: users, who are on {live}, go back to the version before it. This "
        "thread says what became of it.\n"
    )
    return (
        f"### What you decide\n\n{'' if live == NONE else back}"
        "- A comment that asks Claude for a change: it prepares the change on a branch, for the review gate.\n"
        "- Closing this issue as completed: Claude drafts the lesson, and a pull request proposes it.\n\n"
        "Nothing here changes what users run without you, but the return the control bands prove by themselves "
        "(journal 422)."
    )


# The diagnosis.


def said(text: str) -> str:
    return "\n\n".join(span(line) for line in comment.visible(text).splitlines() if line.strip())


def look_up(env: Env, call: Call, sources: Iterable[str]) -> dict[str, str | None]:
    """The link of each source, once what it names was found in this repository, and None when there is no such thing.
    Each is looked up once, whatever cites it. One GitHub did not answer for, or no time was left for, is not in it.

    The model chose the names: a path too long for the disk, or a number GitHub refuses, names nothing."""
    # source: job-time-limits.feature. A job's limit is at least ten times its longest run: half of it is five times
    # what the look-ups and the posts took together, and the other half is left to the posts.
    until = STARTED + 60 * float(env["MINUTES"]) / 2
    links: dict[str, str | None] = {}
    for source in dict.fromkeys(sources):
        left = until - time.monotonic()
        if left <= 0:
            break
        try:
            links[source] = found_at(env, lambda path: call(path, timeout=min(30, left)), source)
        except OSError:
            links[source] = None
        except silence.Unanswered:
            continue
        except subprocess.CalledProcessError as error:
            if b"HTTP 422" in error.stderr:
                links[source] = None
    return links


def found_at(env: Env, call: Call, source: str) -> str | None:
    found = SOURCE.fullmatch(source)
    if found is None:
        return None
    run, job, path, line = found.groups()
    if path is not None:
        file = Path.cwd().resolve() / path
        if ".git" in file.parts or file.resolve() != file or not file.is_file():
            return None
        if int(line) > len(file.read_bytes().splitlines()):
            return None
        return f"[{path}:{line}]({address(env, f'blob/{env["GITHUB_SHA"]}/{quote(path)}#L{line}')})"
    if job is None:
        return f"[run {run}]({address(env, f'actions/runs/{run}')})" if absent(call, f"/actions/runs/{run}") else None
    held = absent(call, f"/actions/jobs/{job}")
    if held is None or held["run_id"] != int(run):
        return None
    return f"[run {run}, job {job}]({address(env, f'actions/runs/{run}/job/{job}')})"


def diagnosis_of(env: Env, call: Call, live: str) -> tuple[str, bool]:
    """What Claude answered, as the thread may carry it; and whether it did. A failure nobody explained is still one."""
    raw, why = shared.answer(env), "Claude gave none: the run says why."
    if raw != "":
        try:
            text = explained(env, call, raw)
            return f"### Diagnosis of Claude\n\nIt answered in {run_link(env)}. {users_on(live)}\n\n{text}", True
        except (ValueError, RecursionError):
            why = "What Claude answered is not of the shape asked for, or a comment may not carry it."
    return f"### Diagnosis\n\n{why} The facts above stand without it ({run_link(env)}). {users_on(live)}", False


def explained(env: Env, call: Call, raw: str) -> str:
    data = json.loads(raw, object_pairs_hook=bot["unique"], parse_constant=shared._no_constant)
    shared.check(data, json.loads((HERE.parent / "claude-bands" / "diagnosis.schema.json").read_text(encoding="utf-8")))
    links, claims = look_up(env, call, (claim["source"] for claim in data["claims"])), data["claims"]
    rests = [f"- {span(claim['claim'])} ({links[claim['source']]})" for claim in claims if links.get(claim["source"])]
    wrong = sum(links.get(claim["source"], "") is None for claim in claims)
    if wrong > 0:
        rests.append(f"- Left out, because what they cite was not found: {wrong}.")
    missing = [claim for claim in claims if claim["source"] not in links]
    unread = [f"- {span(claim['claim'])}, from {span(claim['source'])}" for claim in missing]
    parts = [
        said(data["cause"]),
        "### What it rests on", "\n".join(rests) or "Nothing it cited was found.",
    ]
    if unread:
        asked = "GitHub did not answer in time for these: check them."
        parts += ["### What was not looked up", asked, "\n".join(unread)]
    parts += [
        "### The correction it proposes", said(data["outcome"]), said(data["affected"]),
        "### What it does not know", said(data["questions"]),
    ]
    text = "\n\n".join(parts)
    if comment.decide({"tool_name": comment.TRACKING, "tool_input": {"body": text}}) is not None:
        raise Refused("the diagnosis carries a mention, a verdict or the shape of a credential")
    return text


def tell(env: Env, call: Call, mark: Mark, facts: str, day: str = "") -> None:
    """A failure as it was measured, told before anything of a model is read, whatever becomes of the rest."""
    rest = "What Claude answers, or that it gave nothing, follows in this thread. The facts above stand without it."
    text = f"{facts}\n\n### Diagnosis\n\n{rest}\n\n{choices(mark.live)}"
    follow(env, call, mark._replace(name=mark.name + UNEXPLAINED), text, day)


def explain(env: Env, call: Call, mark: Mark, acts: str = "") -> None:
    """Completes the thread that tells this failure with what came of the session, and with what this run does of it. An
    explanation is given once; that there is none, only in the thread this run told the failure in."""
    incident, asked = open_incident(call, mark.source), mark._replace(name=mark.name + UNEXPLAINED)
    posts = since_the_other(posts_of(call, incident), mark.state)
    told = {held.name for held in marks_of(posts)}
    here = {held.name for held in marks_of([post for post in posts if run_link(env) in (post["body"] or "")])}
    if incident is None or asked.name not in told or (mark.name in told and mark.name not in here):
        return
    text, answered = diagnosis_of(env, call, mark.live)
    if answered or (asked.name in here and mark.name not in told):
        add(call, incident, posts, signed(f"{text}\n\n{acts}".strip(), mark if answered else asked))


# The two sources.


def gate(env: Env, call: Call) -> None:
    reading, live = json.loads(env["READING"]), seen(call)
    if reading["kind"] == "flat-baseline" and reading["departed"]:
        text = (
            f"On {reading['day']}, the gate refused {reading['failed']} of {reading['judged']} commits of main. Its rate "
            f"had not moved for {reading['baselinePoints']} days, so no distance can be measured. No model took part, "
            f"and Claude was not asked ({run_link(env)})."
        )
        mark = Mark("gate", "out", f"flat-baseline-{reading['day']}", live)
        follow(env, call, mark, f"{text}\n\n{choices(live)}", reading["day"])
    raised = shared.answer(env, "ALERT")
    if raised != "":
        alert = json.loads(raised)
        day = alert["reading"]
        facts = (
            f"On {day['day']}, the gate refused {day['failed']} of {day['judged']} commits of main. That is "
            f"{day['distance']} standard deviations above the mean of {day['baselinePoints']} days: tier {alert['tier']}. "
            f"No model took part in the measure ({run_link(env)})."
        )
        runs = "\n".join(
            f"- [run {failure['run']}]({address(env, 'actions/runs/' + failure['run'])}), commit {failure['sha']}"
            for failure in alert["failures"]
        )
        acts = []
        if env.get("REVERT"):
            acts.append(f"This run also prepares a draft pull request that reverts {env['REVERT']}.")
        if env.get("ROLLBACK"):
            acts.append(
                "It sends users back to the version before, if that takes the commit away from them: this thread will "
                "say what became of it."
            )
        mark = Mark("gate", "out", alert["breach"], live)
        tell(env, call, mark, f"{facts}\n\n{runs}", day["day"])
        if "ANSWER" in env:
            explain(env, call, mark, " ".join(acts))
    if is_back(reading):
        text = (
            f"The gate is back inside its bands: on {reading['day']}, it refused {reading['failed']} of "
            f"{reading['judged']} commits of main ({run_link(env)}). Close this issue once you agree."
        )
        follow(env, call, Mark("gate", "back", reading["day"], live), text)


def returned(env: Env, call: Call) -> None:
    """What became of the return the control bands started beside this thread: its next decision is about what is left."""
    incident = open_incident(call, "gate")
    if incident is None:
        print("::warning title=Claude on call::no incident is open, nobody is told what became of the return")
        return
    changes = json.loads(env["PLAN"])["changes"] if env["PLAN"] else []
    now, well, run = seen(call), env["RESULT"] == "success", run_link(env)
    if env["PLAN"] and not changes and well:
        text = (
            f"Users were not sent back: that would not take {env['ROLLBACK']} away from them, or the version they are on "
            f"passed the gate with it ({run}). {users_on(now)}"
        )
    elif well and changes and changes[-1]["tag"] == now:
        text = f"Users were sent back to {now}, which was installed again on clean machines ({run})."
    else:
        text = f"The return the control bands started did not end well, and {run} says why. {users_on(now)}"
    answer(call, incident, Mark("gate", "returned", env["GITHUB_RUN_ID"], now), text)


def is_back(reading: dict[str, Any]) -> bool:
    if reading["kind"] == "measured":
        return reading["tier"] == "none"
    return reading["kind"] == "flat-baseline" and not reading["departed"]


def live_tag(call: Call) -> str | None:
    """The version users are sent to: the latest release, by GitHub's own mark. None before the first deployment."""
    latest = absent(call, "/releases/latest")
    if latest is not None and TAG.fullmatch(latest["tag_name"]) is None:
        raise Refused("the latest release has a tag of another shape")
    return None if latest is None else latest["tag_name"]


def seen(call: Call) -> str:
    """The version users are on, as a post says it: an incident is told even when GitHub does not tell that."""
    try:
        return live_tag(call) or NONE
    except (Refused, silence.Unanswered, subprocess.CalledProcessError):
        return NONE


def users_on(live: str) -> str:
    return "No version is known to be live." if live == NONE else f"Users are on {live}."


def version(env: Env, call: Call) -> None:
    tag = live_tag(call)
    if tag is None:
        print("::notice title=Claude on call::no version is live yet, nothing to try")
        return
    output(env, tag=tag, versions=json.dumps([tag]))


def judge(env: Env, call: Call) -> None:
    run, attempt, tag = env["GITHUB_RUN_ID"], env["GITHUB_RUN_ATTEMPT"], env["TAG"]
    jobs = pages(call, f"/actions/runs/{run}/attempts/{attempt}/jobs?", "jobs")
    tried = [job for job in jobs if f"Install {tag} on " in job["name"]]
    failures = [
        {"machine": job["name"].rpartition(" on ")[2], "job": str(job["id"]), "step": step["name"]}
        for job in tried
        for step in job["steps"]
        if step["name"] in PROBES and step["conclusion"] == "failure"
    ]
    well = bool(tried) and all(job["conclusion"] == "success" for job in tried)
    state = "out" if failures else "back" if well else "unmeasured"
    if state == "unmeasured":
        print("::warning title=Claude on call::a machine gave no answer, the live version is not judged")
    news = state == "out" and is_news(marks_of(posts_of(call, open_incident(call, "live"))), state, tag)
    print(json.dumps({"event": "live", "version": tag, "state": state, "machines": len(tried), "news": news}))
    output(env, state=state, failures=json.dumps(failures), news=json.dumps(news))


def live(env: Env, call: Call) -> None:
    tag, state, now = env["TAG"], env["STATE"], seen(call)
    mark = Mark("live", state, tag, now)
    if now not in (tag, NONE):
        print("::notice title=Claude on call::users left the version that was tried, the next run tries the other")
    elif state == "back":
        text = (
            f"Users are on {tag}, and it installs on every machine that was tried ({run_link(env)}). Close this issue "
            "once you agree."
        )
        follow(env, call, mark, text)
    elif state == "out":
        run = env["GITHUB_RUN_ID"]
        failures = "\n".join(
            f"- {failure['machine']}: [{failure['step']}]({address(env, f'actions/runs/{run}/job/{failure["job"]}')})"
            for failure in json.loads(env["FAILURES"])
        )
        facts = (
            f"Users are sent to {tag}, and a clean machine could not install it. No model took part in the trial "
            f"({run_link(env)})."
        )
        tell(env, call, mark, f"{facts}\n\n{failures}")
    if state == "out" and "ANSWER" in env:
        explain(env, call, mark)


# The decision of the owner.


def event_of(env: Env) -> dict[str, Any]:
    return json.loads(Path(env["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))


def incident_of(env: Env, call: Call) -> tuple[dict[str, Any], int]:
    """The incident of the event as GitHub holds it now, and the account of the owner."""
    owner = call("")["owner"]["id"]
    issue = call(f"/issues/{int(event_of(env)['issue']['number'])}")
    if mark_of(issue) is None:
        raise Refused("this issue is not an incident")
    return issue, owner


def decide(env: Env, call: Call) -> None:
    try:
        output(env, before=decided(env, call))
    except Refused as error:
        output(env, why=str(error))
        raise


def decided(env: Env, call: Call) -> str:
    """The version to go back from. A decision is about the version its writer was told users are on: once they are on
    another, by a return of the control bands or by the decision before, this one is refused and says so."""
    issue, owner = incident_of(env, call)
    if issue["state"] != "open":
        raise Refused("this incident is closed")
    asked, comments = event_of(env)["comment"]["id"], comments_of(call, issue["number"])
    place = next((index for index, post in enumerate(comments) if post["id"] == asked), None)
    if place is None or comments[place]["user"]["id"] != owner or comments[place]["body"].strip() != DECISION:
        raise Refused(f"the comment is no longer {DECISION}, alone, from the owner")
    if answered(comments, asked):
        raise Refused("this decision already has its answer: write it again in the thread")
    told = [mark for mark in map(mark_of, [issue, *comments[:place]]) if mark is not None][-1].live
    live = live_tag(call)
    if live is None:
        raise Refused("no version is live")
    if live != told:
        raise Refused("users are no longer on the version this thread had said: write it again if you still want it")
    return live


def answered(comments: list[dict[str, Any]], asked: int) -> bool:
    return any(mark is not None and mark[1:3] == ("answered", str(asked)) for mark in map(mark_of, comments))


def confirm(env: Env, call: Call) -> None:
    """The answer to the decision, whatever became of it."""
    issue, _ = incident_of(env, call)
    asked = event_of(env)["comment"]["id"]
    before, result, now, run = env["BEFORE"], env["RESULT"], seen(call), run_link(env)
    if before == "" and answered(comments_of(call, issue["number"]), asked):
        print("::notice title=Claude on call::this decision already has its answer")
        return
    if before == "":
        text = f"This decision was not carried out: {env['WHY'] or 'the run says why'} ({run}). {users_on(now)}"
    elif now == before:
        text = f"Users are still on {before}: the return did not happen, and {run} says why."
    elif now == NONE:
        text = f"GitHub did not tell which version users are on now. Read {run}."
    elif result == "success":
        text = f"Users are on {now}, no longer on {before}. {now} was installed again on clean machines ({run})."
    else:
        text = f"Users are on {now}, no longer on {before}, but {run} did not end well. Read it."
    answer(call, issue, Mark(mark_of(issue).source, "answered", str(asked), now), text)  # type: ignore[union-attr]


# The lesson.


def closed_incident(env: Env, call: Call) -> tuple[dict[str, Any], int]:
    issue, owner = incident_of(env, call)
    if issue["state"] != "closed" or issue["state_reason"] != "completed" or (issue["closed_by"] or {}).get("id") != owner:
        raise Refused("the incident was not settled by the owner")
    return issue, owner


def thread(env: Env, call: Call) -> None:
    issue, owner = closed_incident(env, call)
    posts = [
        {"by": "owner" if post["user"]["id"] == owner else "on call", "at": post["created_at"], "text": post["body"]}
        for post in [issue, *comments_of(call, issue["number"])]
        if post["user"]["id"] == owner or mark_of(post) is not None
    ]
    held = {"incident": issue["number"], "opened": issue["created_at"], "closed": issue["closed_at"], "posts": posts}
    folder = Path("oncall-input")
    folder.mkdir()
    (folder / "incident.json").write_text(json.dumps(held, indent=1, ensure_ascii=False), encoding="utf-8")


def learn(env: Env, call: Call) -> None:
    issue, _ = closed_incident(env, call)
    number, source = issue["number"], mark_of(issue).source  # type: ignore[union-attr]
    lesson = json.loads(shared.answer(env), object_pairs_hook=bot["unique"], parse_constant=shared._no_constant)
    shared.check(lesson, json.loads((HERE / "lesson.schema.json").read_text(encoding="utf-8")))
    learnt = Path(LESSONS).read_text(encoding="utf-8")
    heading = f"## Incident {number}: "
    if heading in learnt:
        print(f"::notice title=Claude on call::incident {number} already has its lesson")
        return
    entry = "\n".join([
        f"{heading}{TITLES[source].lower()}", "",
        f"Opened {issue['created_at'][:10]}, closed {issue['closed_at'][:10]}: [the thread]({address(env, f'issues/{number}')}).",
        "",
        f"- What happened: {span(lesson['happened'])}",
        f"- The cause: {span(lesson['cause'])}",
        f"- The correction: {span(lesson['correction'])}",
        f"- What to watch: {span(lesson['watch'])}", "",
    ])
    if comment.decide({"tool_name": comment.TRACKING, "tool_input": {"body": entry}}) is not None:
        raise Refused("the lesson carries a mention, a verdict or the shape of a credential")
    branch, title = f"oncall/incident-{number}-{env['GITHUB_RUN_ID']}", f"Learn from incident {number}"
    # The same job started again finds there the branch, and the commit, whose answer was lost.
    target = {"repository": env["GITHUB_REPOSITORY"], "branch": branch, "head": env["GITHUB_SHA"]}
    head = bot["proposed"](call, {**target, "at": bot["tip"](call, branch)}, title, {LESSONS: f"{learnt}\n{entry}"})
    body = (
        f"Incident #{number} is closed. Claude drafted this lesson from its thread and {run_link(env)} proposes it: every "
        f"later diagnosis reads `{LESSONS}` first, so correct what is wrong here before it is merged."
    )
    output(env, branch=branch, head=head, title=title, body=body)


COMMANDS: dict[str, Callable[[Env, Call], None]] = {
    held.__name__: held for held in (version, judge, gate, returned, live, decide, confirm, thread, learn)
}


def main(argv: list[str]) -> int:
    try:
        COMMANDS[argv[0]](dict(os.environ), bot["api"])
    except (Refused, shared.Refused) as error:
        sys.stderr.write(f"refused: {error}\n")
        return 2
    except silence.Unanswered:
        print(silence.SILENCE)
        sys.stderr.write("failed: GitHub did not answer\n")
        return 3
    except Exception as error:  # noqa: BLE001 - a traceback could show an answer
        sys.stderr.write(f"failed: {type(error).__name__}\n")
        return 3
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
