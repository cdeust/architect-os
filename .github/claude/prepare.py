#!/usr/bin/env python3
"""The model step of the @claude bot: one Claude Code session on a checkout that holds no credential.

Run by the job `prepare` of .github/workflows/claude.yml, which has a read-only token and no identity token: the job
that can write (`publish`) runs no model, and this one cannot write (journal §192, after Spec's claude.yml). The
session gets the file tools on the files of the request (`candidate`: the target, fetched by the job `request` and
unpacked here by request.py, with no git directory; this job checks out nothing of it) and on nothing else: the two
rules that allow a tool name that directory and no other place (`allowed`). It gets no shell,
no web, no MCP server, no setting, hook, skill or command of the checkout, and an environment written here whole:
neither the job's token, nor the identity token of the run, nor any other variable of the runner reaches it, so no
subprocess of the session can see them, scrub or not (features/descriptive/claude-bot.feature). Its reply goes to
proposal/answer.md; the workflow records its edits as a patch, and the publisher checks both before anything is
posted.

The binary is the one of the Agent SDK pinned in .github/claude/package.json, the pin of services/memory
(tools/watch/watch.json, `agent-sdk`). Only the standard library.
"""

from __future__ import annotations

import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
# The guard the publisher asks about the reply, checked out beside this directory with the line of a verdict it reads.
GUARD = HERE.parent / "claude-review/comment-guard.py"
# The one reader of the models of the Claude sessions of the CI, and its descriptive file beside it (models.json,
# journal §201): the model of this session is the one it gives for `bot`, never a name written here.
MODELS = HERE / "model.py"
SESSION = "bot"
# The tools the session is given, and the only ones: --tools removes every other built-in tool from what the model is
# offered (claude --help of 2.1.326, "--tools <tools...>  Built-in tools to make available").
TOOLS = "Read,Glob,Grep,Edit,Write"
# A checkout whose path the two rules of `allowed` can carry as it is: no comma or parenthesis that would end a rule,
# no `*`, `?` or bracket that would widen one.
WORKSPACE = re.compile(r"(/[A-Za-z0-9._-]+)+")
# The managed settings the workflow installed in /etc/claude-code (.github/claude/managed-settings.json) still apply;
# no source of the checkout is read: --setting-sources "" (a project .claude/settings.json of a pull request could
# allow a shell or name an apiKeyHelper that runs a command). Played on the pinned binary, on a target that holds
# them all, by features/integration/claude-bot-target.feature: that argument alone keeps the target from configuring
# the session (without it a helper of the target runs with the token in its environment, and an address the target
# names receives the token); the hooks disabled here and --strict-mcp-config are second lines behind it.
SETTINGS = json.dumps({"disableAllHooks": True, "disableClaudeAiConnectors": True})


def cli() -> Path:
    """The Claude Code binary of the pinned Agent SDK installed by `npm ci --prefix .github/claude`."""
    return HERE / "node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude"


class VerdictUnread(Exception):
    """The label of the line of a verdict could not be read: no session is started (a fixed reason)."""


VERDICT_UNREAD = "The step of the model could not read the line of a verdict beside the guard of the comments: no session started."


def verdict_label() -> str:
    """The label the guard refuses before a colon, read by the guard's own reader of verdict.json: the session is told
    the word the publisher will refuse, never one written here."""
    try:
        spec = importlib.util.spec_from_file_location("comment_guard", GUARD)
        guard = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(guard)
        return guard.Verdict().label
    # Whatever stops the reading (no file, a file its rules refuse, another guard) stops the step.
    except Exception as unread:
        raise VerdictUnread(VERDICT_UNREAD) from unread


class ModelUnread(Exception):
    """The model of the session could not be read: no session is started (a fixed reason)."""


MODEL_UNREAD = "The step of the model could not read the model of the bot beside it (models.json): no session started."


def model() -> str:
    """The model of the session, by the one reader of models.json: a file its rules refuse starts no session."""
    try:
        spec = importlib.util.spec_from_file_location("model", MODELS)
        reader = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(reader)
        return reader.models()[SESSION]
    # Whatever stops the reading (no reader, no file, a file its rules refuse) stops the step.
    except Exception as unread:
        raise ModelUnread(MODEL_UNREAD) from unread


class WorkspaceRefused(Exception):
    """The checkout of the request has a path the rules cannot carry: no session is started (a fixed reason)."""


WORKSPACE_REFUSED = "The checkout of the request has a path the rules of the session cannot name: no session started."


def allowed(workspace: str) -> str:
    """What the session may do without being asked, a closed list of one place: read and change the files under the
    checkout of the request. A tool named alone (`Edit`) is allowed on every path of the machine
    (code.claude.com/docs/en/permissions, "Allow a file tool outside the working directories"); these two rules name
    the checkout, and in a session nobody answers, a call that no rule allows is refused. File permissions are checked
    against `Read(path)` and `Edit(path)` rules alone, whatever the tool: a read, a listing or a search that the first
    does not match, an edit or a write that the second does not match, is not allowed ("`Write(path)`, `Glob(path)`,
    and `Grep(path)` rules don't match"). `//` begins an absolute path ("How path patterns match"), and an allow rule
    applies only when the path asked for and the file it resolves to both match, so a link of the checkout that leads
    out of it is read and written through neither ("How rules match a symlinked path"). Each of these is played on the
    pinned binary by features/integration/claude-bot-checkout.feature. The managed settings hold the same boundary a
    second time, by `blockReadsOutsideWorkingDirectories` and `blockWritesOutsideWorkingDirectories`, with their deny
    entries on top."""
    if not WORKSPACE.fullmatch(workspace) or workspace != os.path.realpath(workspace):
        raise WorkspaceRefused(WORKSPACE_REFUSED)
    return f"Read(/{workspace}/**),Edit(/{workspace}/**)"


def command(binary: str, workspace: str, label: str, name: str) -> list[str]:
    """The arguments of the session, whole."""
    return [
        binary,
        "--print",
        "--model",
        name,
        "--tools",
        TOOLS,
        "--allowedTools",
        allowed(workspace),
        # Never a mode that accepts a call by itself: what is allowed is the two rules above. Under the scrub of
        # subprocesses the pinned binary forces this mode whatever is asked (journal §192).
        "--permission-mode",
        "default",
        "--strict-mcp-config",
        "--setting-sources",
        "",
        "--settings",
        SETTINGS,
        "--disable-slash-commands",
        "--no-session-persistence",
        "--append-system-prompt",
        f"Act on the owner's request in {workspace} with the file tools. A separate publisher submits your edits for "
        f"review and posts your reply as a comment. Never write the word {label.lower()} before a colon, never link a run of "
        "GitHub Actions, even encoded, and never write an @ before a name: the publisher refuses such a reply.",
    ]


class TokenMissing(Exception):
    """The step was given no subscription token: no session is started (a fixed reason, never the value)."""


TOKEN_MISSING = "The step of the model was given no CLAUDE_CODE_OAUTH_TOKEN, or an empty or padded one: no session started."


def token(source: dict[str, str]) -> str:
    """The subscription token of the step, refused when absent, empty or carrying blanks around it: a session started
    without it would fall back to whatever credential Claude Code finds, and a padded value is not the secret."""
    value = source.get("CLAUDE_CODE_OAUTH_TOKEN", "")
    if not value or value != value.strip():
        raise TokenMissing(TOKEN_MISSING)
    return value


def environment(source: dict[str, str], home: str) -> dict[str, str]:
    """The environment of the session, written whole: the credential of the model and nothing else of the runner."""
    return {
        "HOME": home,
        "PATH": "/usr/bin:/bin",
        "CLAUDE_CODE_OAUTH_TOKEN": token(source),
        # What reaches a subprocess is already only this; the scrub also takes the credential of the model away from
        # one (journal §192 measured which variables it removes in the pinned binary).
        "CLAUDE_CODE_SUBPROCESS_ENV_SCRUB": "1",
        "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
        "DISABLE_AUTOUPDATER": "1",
        "ENABLE_TOOL_SEARCH": "false",
    }


def prompt(event: dict, thread: list) -> str:
    issue = event["issue"]
    return json.dumps(
        {
            "title": issue["title"],
            "body": issue.get("body"),
            "owner_comments": thread,
            "request": (event.get("comment") or {}).get("body", issue.get("body")),
        }
    )


def main() -> int:
    # The environment of the session is built first: a missing token stops the step before anything is read or started.
    try:
        prepared = environment(dict(os.environ), "")
        label = verdict_label()
        name = model()
    except (TokenMissing, VerdictUnread, ModelUnread) as refused:
        print(f"::error title=Model step of the @claude bot refused::{refused}", file=sys.stderr)
        return 2
    scratch = Path(os.environ["RUNNER_TEMP"])
    workspace = os.path.realpath(Path(os.environ["GITHUB_WORKSPACE"]) / "candidate")
    try:
        arguments = command(str(cli()), workspace, label, name)
    except WorkspaceRefused as refused:
        print(f"::error title=Model step of the @claude bot refused::{refused}", file=sys.stderr)
        return 2
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))
    thread = json.loads((scratch / "owner-thread.json").read_text(encoding="utf-8"))
    with tempfile.TemporaryDirectory(dir=scratch) as home, (scratch / "proposal/answer.md").open(
        "w", encoding="utf-8"
    ) as answer:
        subprocess.run(
            arguments,
            cwd=workspace,
            input=prompt(event, thread),
            text=True,
            stdout=answer,
            check=True,
            env={**prepared, "HOME": home},
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
