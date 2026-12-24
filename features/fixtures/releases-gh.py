#!/usr/bin/env python3
"""The `gh` of the job that publishes a version, on the releases that a file keeps (features/steps/version-published.ts).

It stands beside `releases.json`: `there`, the releases of the repository, the newest first; `lost`, the call whose answer
does not come, once, and `done`, whether GitHub did it all the same, or a part of it; `refused`, the call that GitHub
refuses; `hidden`, whether the list does not hold yet a draft that was just made. It takes the four calls that the
program makes and no other, and answers the list through jq, as `gh` does.
"""

import json
import pathlib
import subprocess
import sys

place = pathlib.Path(__file__).resolve().parent / "releases.json"
kept = json.loads(place.read_text())
API = "repos/o/r/releases"
args = sys.argv[1:]


def end(said=""):
    place.write_text(json.dumps(kept))
    sys.exit(said or 0)


def by_number(path):
    number = path.removeprefix(f"{API}/")
    found = [one for one in kept["there"] if str(one["id"]) == number]
    return found[0] if found else end("gh: Not Found (HTTP 404)")


def asked():
    """The name of the call, and what it does to the releases."""
    if args[:2] == ["api", f"{API}?per_page=100"]:
        return "the list", None
    if args[:3] == ["api", "--method", "DELETE"]:
        release = by_number(*args[3:])
        return "the deletion", lambda: kept["there"].remove(release)
    if args[:3] == ["api", "--method", "PATCH"]:
        path, *fields = args[3:]
        assert fields == ["-F", "draft=false", "-f", "make_latest=false"], args
        release = by_number(path)
        if any(one["tag_name"] == release["tag_name"] and not one["draft"] for one in kept["there"]):
            end("gh: Validation Failed (HTTP 422)")
        return "the publication", lambda: release.update(draft=False, latest=False)
    assert args[:2] == ["release", "create"], args
    tag, *rest = args[2:]
    files = [one for one in rest if one.startswith("version/")]
    named = ["--repo", "o/r", "--target", "c" * 40, "--title", tag, "--notes"]
    assert rest == [*files, *named, rest[-3], "--draft", "--prerelease"], args
    texts = [pathlib.Path(file).read_text() for file in sorted(files)]
    if kept["done"] == "a part":
        texts.pop()
    release = {"id": 900 + kept["made"], "tag_name": tag, "draft": True, "prerelease": True, "body": rest[-3], "files": texts}
    return "the draft", lambda: kept["there"].insert(0, release)


call, act = asked()
kept["calls"].append(call)
if call == kept["refused"]:
    end("HTTP 403: Resource not accessible by integration (https://api.github.com/repos/o/r/releases)")
lost = call == kept["lost"]
if act and (not lost or kept["done"]):
    act()
    kept["made"] += call == "the draft"
if lost:
    kept["lost"] = ""
    end("HTTP 502: Bad Gateway (https://api.github.com/repos/o/r/releases)")
if call == "the list":
    place.write_text(json.dumps(kept))
    paginate, jq, program = args[2:]
    assert (paginate, jq) == ("--paginate", "--jq"), args
    there = kept["there"][1:] if kept["hidden"] and kept["made"] else kept["there"]
    # `gh` gives a page after the other to its filter, each a list.
    pages = "\n".join(json.dumps(there[at : at + 100]) for at in range(0, len(there), 100)) or "[]"
    sys.exit(subprocess.run(["jq", "-c", program], input=pages, encoding="utf-8").returncode)
end()
