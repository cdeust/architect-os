"""Tell a refusal from a silence, by what GitHub, `gh` or a tool wrote (docs/design/journal/445.md).

Of a refusal, a wait changes nothing: the credential is wrong, the permission is missing, the thing is not there. A
silence says nothing of what was asked, so the program ends without a decision, writes SILENCE on its job, and
scripts/ci_job_retry.py runs that job again. The table of rattle/github_wait says which of the two an answer is;
tools/workflow-programs reads the same table, with the same words (features/descriptive/no-answer.feature), and so do the
programs that read it through packages/contracts/src/github-answer.ts.

A script of the shell asks through this file, `python3 -I .github/claude/silence.py gh api ...`: it writes what the
program answered, and ends as the program did; after a silence it writes SILENCE too.

Only the standard library: the jobs that import it install nothing.
"""

from __future__ import annotations

import importlib.util
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

# Python runs the readers of this file with -I, which leaves no directory where `import` looks.
_spec = importlib.util.spec_from_file_location("decisions", Path(__file__).with_name("decisions.py"))
assert _spec is not None and _spec.loader is not None
decisions = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(decisions)

# What a program writes on its job when it ends for want of an answer. scripts/ci_job_retry.py reads it (UNREACHED).
SILENCE = "::notice title=No answer::GITHUB"
# The statuses that say that the request is at fault, and the two of them that say to send it again later.
# source: RFC 9110, sections 15.5 ("the client seems to have erred") and 15.5.9; RFC 6585, section 4
BLAMES = range(400, 500)
LATER = (408, 429)
# What GitHub writes when it refuses for now: past a limit it answers 403 as well as 429, or says that comments come too
# quickly. To a merge it answers 405 when main moved under it, or while checks that main requires have not ended, one by
# its name and several by their number; if one of them failed it says that too, and no wait changes it. It answers 409
# when the head is not the one that was sent, and also for a while after a push of that very head.
# source: https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#exceeding-the-rate-limit;
# https://docs.trunk.io/merge-queue/reference/github-api-failures; https://github.com/renovatebot/renovate,
# lib/modules/platform/github/index.ts, `Required status check ".+" is expected`; the messages of GitHub quoted in
# nextcloud/circles#3241, spacedentist/spr#154, BernydotJar/LUMA#104 ("5 expected and 1 failing"),
# mpaulosky/Auth0-Management#233 and elastic/oblt-aw#2367 (409)
FOR_NOW = re.compile(
    r"rate limit|rate_limit|submitted too quickly|(?:Base|Head) branch was modified"
    r"|Required status checks? (?![\s\S]*\bfailing\b).*\b(?:expected|pending)\b",
    re.IGNORECASE,
)
# `gh` ends its message with the status of the answer, as in "gh: Not Found (HTTP 404)". Before a message of GitHub that
# it gives without a status it writes one of these two words, and none before a failure of the network.
# source: https://github.com/cli/cli, pkg/cmd/api/api.go, parseErrorResponse; https://github.com/cli/go-gh,
# pkg/api/errors.go, GraphQLError
STATUS = re.compile(r"\bHTTP (\d{3})\b")
SAID = re.compile(r"^gh: |\bGraphQL: ", re.MULTILINE)
# The error of GraphQL that is a failure of GitHub.
# source: https://github.com/octokit/plugin-retry.js, src/wrap-request.ts
BROKE = "Something went wrong while executing your query"
# What a tool that asked a service for something writes when none answered it, and not when it was refused: the network
# failed, the status is 5xx or 429, or the tool gave up after its last attempt. The image of an action has one message
# for both, so one that is not there is asked for again too, until GitHub's own end.
# source: the annotations of the seven jobs that were lost so from 24 November to 24 December 2026, 149208933733,
# 155416347138 and 155424470322 of this repository, 138688353540 of cdeust/ai-architect-mcp-codebase, 138678334331 and
# 155583601185 of cdeust/ai-architect-mcp-spec, and the machine of ci_job_retry.py. The rest is what the tools wrote when
# they were run on 24 December 2026 against a server that failed so: git 2.43 with curl 8.5, and actions/checkout,
# download-artifact, upload-artifact and attest at the commits that the workflows of ai-architect-mcp-codebase name;
# https://github.com/curl/curl, lib/vtls/gtls.c; https://nodejs.org/api/errors.html#common-system-errors;
# https://github.com/actions/runner, src/Runner.Worker/ActionManager.cs; ourostack/desk#688 and
# UOR-Foundation/prismpm#500 for the store of the artifacts.
NO_SERVICE = re.compile(
    r"Failed to connect|Could(?:n't connect| not resolve host)|Connection (?:reset|refused|died)|timed out"
    # The server went silent past the limit that ci_review_git.py sets, and actions/checkout.
    r"|Operation too slow"
    r"|Request timeout|early EOF|hung up unexpectedly|Empty reply from server|was not closed cleanly"
    r"|SSL_ERROR_SYSCALL|GnuTLS recv error|gnutls_handshake\(\) failed|Failure when receiving data from the peer"
    r"|\b(?:ECONN(?:RESET|REFUSED|ABORTED)|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE)\b"
    r"|(?:returned error|response|status|request|HTTP):? \(?(?:429|5\d\d)\b"
    # One attempt is that of an archive that is not there.
    r"|after (?:[2-9]|\d{2,}) (?:attempts|retries)"
    r"|Upload progress stalled|The server is busy|Ingress is over the account limit"
    r"|Operation could not be completed within the specified time"
    # Alone, or with the status of the service that signs: it writes a refusal so too, "- (400) Bad Request".
    r"|error (?:retrieving identity token|creating (?:signing certificate|tlog entry|timestamp))"
    r"(?=\s*(?:\n|$| - \((?:429|5\d\d)\)))"
    r"|Docker pull failed|Failed to resolve action download info|Can't use 'tar -xzf' extract archive file"
)


class Unanswered(Exception):
    """GitHub did not answer, or refused for now: `code` is what the program that asked it exited with, None for one that
    was stopped at its limit. The program that ends so writes SILENCE."""

    # A program that imports two readers of GitHub holds two copies of this class: it asks this of what stopped it, as
    # of the `Failed` of scripts/ci_review_git.py.
    silent = True

    def __init__(self, program: str, code: int | None = None) -> None:
        super().__init__(f"{program} was silent" if code is None else f"{program} exited {code}")
        self.code = code


def no_service(text: str) -> bool:
    """Whether this text of a tool says that no service answered it."""
    return NO_SERVICE.search(text) is not None


def is_silent(status: int | None, message: str, said: bool = False, limited: bool = False) -> bool:
    """Whether an answer other than the one asked for says nothing of what was asked. `said`: GitHub gave the message
    without a status. `limited`: a header of the answer says that it is past a limit."""
    word = decisions.decide(
        "github_wait",
        "reply",
        blames_request=status in BLAMES if status is not None else said and BROKE not in message,
        asks_to_wait=status in LATER or limited or FOR_NOW.search(message) is not None,
    )
    return bool(word == "silent")


def silent(message: str) -> bool:
    """Whether a call of `gh` that failed with this message had no answer about what it asked for."""
    statuses = STATUS.findall(message)
    return is_silent(int(statuses[-1]) if statuses else None, message, SAID.search(message) is not None)


def answer_of(command: list[str], **options: Any) -> bytes:
    """What a program that asks GitHub writes. A refusal is the error of subprocess, a silence is Unanswered."""
    try:
        return bytes(subprocess.run(command, capture_output=True, check=True, **options).stdout)
    except subprocess.TimeoutExpired:
        raise Unanswered(command[0]) from None
    except subprocess.CalledProcessError as refused:
        # A byte of the message that is no text must not hide what it says.
        if silent(refused.stderr.decode("utf-8", "replace")):
            raise Unanswered(command[0], refused.returncode) from None
        raise


def main(command: list[str]) -> int:
    """Ask as the shell would: the answer goes to the standard output, or nothing does. What the program said goes with
    SILENCE to the standard error: a script reads the other one, and GitHub takes a line for its job from both (the
    annotations of the job 116860215176 of cdeust/Cortex are what a program printed there)."""
    ran = subprocess.run(command, capture_output=True, check=False)
    said = ran.stderr.decode("utf-8", "replace")
    for line in said.splitlines():
        # So that no line of it begins as one that GitHub takes for its job.
        print(f"{command[0]} said: {line}", file=sys.stderr)
    if ran.returncode == 0:
        sys.stdout.buffer.write(ran.stdout)
    elif silent(said):
        print(SILENCE, file=sys.stderr)
    return ran.returncode


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
