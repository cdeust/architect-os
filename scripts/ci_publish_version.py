#!/usr/bin/env python3
"""Publish the archives of a version as one release of GitHub, once (docs/design/journal/422.md, 445.md).

  ci_publish_version.py <directory>    the release TAG of GITHUB_SHA, with every file of that directory

The release is a draft until its files are there, then it can no longer change; no user is sent to it yet. Each write can
be done though its answer is lost, and the job then starts again (.github/claude/silence.py). So what an earlier attempt
of this run left is read first, by the words that the run writes in it: a release that it published is the one, and a
draft is deleted, since its files may not all be there. What another run made is never touched.

`gh release create` does the three writes by itself, and cannot be asked twice. Run on 24 December 2026 (2.89.0) against a
server that answered 502 to the last one, it deleted the release, which GitHub may have published; and it refuses a tag
that has its release. So it makes the draft alone, and what is published is asked for here.

Only the standard library and `gh`: the job installs nothing.

Sources: https://docs.github.com/en/rest/releases/releases#list-releases (a draft is listed to who may write),
https://docs.github.com/en/rest/releases/releases#update-a-release (`draft`, `make_latest`)
"""

from __future__ import annotations

import importlib.util
import json
import os
import sys
from pathlib import Path
from typing import Any

# Python runs this file with -I, which keeps its directory off the import path.
_spec = importlib.util.spec_from_file_location(
    "silence", Path(__file__).resolve().parents[1] / ".github" / "claude" / "silence.py"
)
assert _spec is not None and _spec.loader is not None
silence = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(silence)

FIELDS = ".[] | {id, tag_name, draft, body}"


def gh(*args: str) -> str:
    return str(silence.answer_of(["gh", *args]), "utf-8", "replace")


def releases(repo: str, tag: str) -> list[dict[str, Any]]:
    """The releases of this tag, the drafts too."""
    listed = gh("api", f"repos/{repo}/releases?per_page=100", "--paginate", "--jq", FIELDS)
    # What a release says can hold U+2028 or U+0085. jq writes them as they are, and splitlines() would end a line there.
    held = [json.loads(line) for line in listed.split("\n") if line]
    return [release for release in held if release["tag_name"] == tag]


def publish(repo: str, tag: str, sha: str, run: str, files: list[str]) -> str:
    """The tag, published: what the run says of it."""
    origin = f"Built from {sha} by run {run}."
    ours, others = [], []
    for release in releases(repo, tag):
        (ours if (release["body"] or "").startswith(origin) else others).append(release)
    if any(not release["draft"] for release in others):
        raise LookupError(f"{tag} is the release of another run")
    if any(not release["draft"] for release in ours):
        return f"{tag} was published by an earlier attempt of this run"
    for draft in ours:
        gh("api", "--method", "DELETE", f"repos/{repo}/releases/{draft['id']}")
    notes = f"{origin} How to verify and install it: docs/preview-bundle.md."
    named = ["--repo", repo, "--target", sha, "--title", tag, "--notes", notes]
    gh("release", "create", tag, *files, *named, "--draft", "--prerelease")
    made = [release["id"] for release in releases(repo, tag) if (release["body"] or "").startswith(origin)]
    if not made:
        # GitHub does not list yet what it made: that says nothing of it.
        raise silence.Unanswered("gh")
    shown = ["-F", "draft=false", "-f", "make_latest=false"]
    gh("api", "--method", "PATCH", f"repos/{repo}/releases/{made[0]}", *shown)
    return f"{tag} is published"


def main(directory: str) -> int:
    files = sorted(str(file) for file in Path(directory).iterdir())
    repo, tag, sha, run = (os.environ[name] for name in ("GITHUB_REPOSITORY", "TAG", "GITHUB_SHA", "GITHUB_RUN_ID"))
    try:
        print(publish(repo, tag, sha, run, files))
    except silence.Unanswered:
        print("::error title=The version is not published::GitHub gave no answer")
        print(silence.SILENCE)
        return 1
    except LookupError as taken:
        print(f"::error title=The version is not published::{taken}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
