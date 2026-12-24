#!/usr/bin/env python3
"""The `gh` of a job that posts comments, on a pull request that a file keeps (features/steps/no-answer.ts).

It stands beside `comments.json`: `there`, the comments in order, each with its author; `lost`, the rank of the post whose
answer does not come, once, and `done`, whether GitHub took that comment all the same; `says`, what every call fails with,
or nothing. It takes the two calls a publisher makes and no other, and answers the list through jq, as `gh` does.
"""

import json
import os
import pathlib
import subprocess
import sys

place = pathlib.Path(__file__).resolve().parent / "comments.json"
kept = json.loads(place.read_text())
# The token, the path and an empty folder of settings, and nothing else of the job. Python adds LC_CTYPE by itself.
assert set(os.environ) - {"LC_CTYPE"} == {"PATH", "GH_TOKEN", "GH_CONFIG_DIR", "GH_PROMPT_DISABLED"}, set(os.environ)
assert os.listdir(os.environ["GH_CONFIG_DIR"]) == []
if kept["says"]:
    # What it writes may hold a byte that is no text.
    sys.stderr.buffer.write(b"\xff " + kept["says"].encode())
    sys.exit(1)
if sys.argv[1] == "api":
    path, paginate, jq, program = sys.argv[2:]
    assert (path, paginate, jq) == ("repos/o/r/issues/7/comments?per_page=100", "--paginate", "--jq"), sys.argv
    kept["listed"] += 1
    place.write_text(json.dumps(kept))
    listed = [{"user": {"login": login}, "body": body} for login, body in kept["there"]]
    # `gh` gives a page after the other to its filter, each a list.
    pages = "\n".join(json.dumps(listed[at : at + 100]) for at in range(0, len(listed), 100))
    sys.exit(subprocess.run(["jq", "-r", program], input=pages, encoding="utf-8").returncode)
assert sys.argv[1:-1] == ["pr", "comment", "7", "--repo", "o/r", "--body-file"], sys.argv
body = pathlib.Path(sys.argv[-1]).read_text(encoding="utf-8")
if len(body) > 65536:
    sys.exit("GraphQL: Body is too long (maximum is 65536 characters) (addComment)")
kept["posts"] += 1
lost = kept["posts"] == kept["lost"]
if not lost or kept["done"]:
    # GitHub gives a comment back without the empty lines around it.
    kept["there"].append(["github-actions[bot]", body.strip()])
place.write_text(json.dumps(kept))
if lost:
    sys.exit("error connecting to api.github.com")
print("https://github.com/o/r/pull/7#issuecomment-1")
