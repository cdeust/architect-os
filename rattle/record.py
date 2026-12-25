"""What rattle/prove.sh proves, and the signed record of a proof that was made before (docs/design/journal/430.md).

  record.py export <judged> <folder>   writes there what is proved of the repository <judged>, the pins of its toolchain
                                       included, and the manifest of the proof, then gives the step the name of its record,
                                       the two commits and the surface of the judged one; refuses what is not admitted
  record.py ask <folder>               gives the step the run and the attempt that proved the manifest, when the gate of main
                                       signed a record of it
  record.py sign <judged> <folder>     writes there the manifest of a proof that this run made, and what its record says

Two commits are read. The one that is judged brings the programs. The one that judges brings this script and the other
files of JUDGE: in the gate it is the commit that gate-run.yml comes from. That is main when the entries of the gate call
it there, so what decides that a proof may be left out is then never brought by the change under judgement.

The manifest is what git says of the files of both: the path, the mode and the digest of the bytes of each. What is proved
is written from those same bytes, so no attribute, filter or file beside the commit comes between the manifest and the
proof. The name of its record is its SHA-256.

A record is an attestation that a job of the gate of main signs, once the job of the proof succeeded: it says which run,
which attempt and which job proved this manifest, at which commit, and which commit judged. The certificate, which GitHub
gives, says the run and the two commits too. Nothing else is asked of GitHub, and without such a record all is proved.

What each of these decides is in rattle/tables/proof_record.tsv, which a proved program printed. Only the standard library,
and always `python3 -I`: without it Python imports a file of the working directory first.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import runpy
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import Any, NamedTuple

FOLDER = Path(__file__).resolve().parent
ROOT = FOLDER.parent
READER = ".github/claude/decisions.py"
# How the proof is called is a part of it: this workflow gives the two commits, the machine and the steps.
CALLER = ".github/workflows/gate-proof.yml"
OWN = tuple(
    f"rattle/{name}" for name in ("pins.json", "prove.sh", "record.py", "surface.py", "tables/proof_record.tsv")
)
JUDGE = (READER, CALLER, *OWN)
decide = runpy.run_path(str(ROOT / READER))["decide"]
surface = runpy.run_path(str(FOLDER / "surface.py"))
canonical = surface["canonical"]

# A program is a crate with src/main.rt, and what the programs share a crate with src/lib.rt.
CRATE = r"rattle/(?P<crate>[a-z][a-z0-9_]*)"
SOURCE = re.compile(rf"{CRATE}/(?:src/.+\.rt|(?:specs|proofs)/.+\.antt)")
BUILD = re.compile(rf"{CRATE}/BUILD\.bazel")
TABLE = re.compile(r"rattle/tables/[a-z][a-z0-9_]*\.tsv")
WEAKENED = re.compile(r"rattle/weakened/[a-z][a-z0-9-]*\.patch")
# What the toolchain reads of the folder: each pin gives the SHA-256 of the two files.
MODULES = ("MODULE.bazel", "MODULE.bazel.lock")
# prove.sh gives Bazel by its digest, and no other wrapper is run.
HELD = (*OWN, surface["LIST"], *(f"rattle/{name}" for name in (*MODULES, ".bazelversion")))

# The build file of a crate is one of these two texts: another could leave out its proof, or allow it an axiom
# (`proved` and `axioms` of rattle_binary, bazel/rules.bzl of Rattle).
LIBRARY = """\
load("@rattle//bazel:rules.bzl", "rattle_library")

rattle_library(
    name = "{crate}",
    visibility = ["//visibility:public"],
    deps = ["@rattle//library/std"],
)
"""
BINARY = """\
load("@rattle//bazel:rules.bzl", "rattle_binary")

rattle_binary(
    name = "{crate}",
    deps = [
{shared}        "@rattle//library/std",
    ],
)
"""

# What a program may do is in its claim, and its build fails unless `main` has that very claim: it writes its table on the
# standard output, and makes no other call to the system. A pin gives the SHA-256 of the two texts that say so, that of
# the claim with `<program>` for the name of the program, which no source can hold. The proofs of a program begin with these lines, so the claim is checked.
CLAIM = "rattle/{crate}/proofs/Guarantee.antt"
PRINTING = "rattle/decision_table/specs/Lib.antt"
PROOFS = "rattle/{crate}/proofs/Lib.antt"
CLAIMED = """\
from RattleGenerated.Prelude use ThisTarget
mod proofs ⦃this_target : ThisTarget⦄ where

mod Guarantee
"""

# The record of a proof: its kind, the file of main that signs it, and the job that proves.
# source: the certificate of a receipt of the gate of a pull request, github.com/cdeust/architect-os/attestations/85888516
# (23 December 2026): its identity is the file that is called, at the branch that the caller names.
KIND = "https://github.com/cdeust/architect-os/rattle-proof/v1"
SIGNER = ".github/workflows/gate-run.yml@refs/heads/main"
ISSUER = "https://token.actions.githubusercontent.com"
JOB = "gate-linux-proof / proof"
COMMIT = re.compile(r"[0-9a-f]{40}")


class Entry(NamedTuple):
    """A path of a commit, as git lists it."""

    path: str
    mode: str
    blob: str


def git(root: Path, *arguments: str) -> bytes:
    return subprocess.run(["git", "-C", str(root), *arguments], stdout=subprocess.PIPE, check=True).stdout


def committed(root: Path, *paths: str) -> list[Entry]:
    """What HEAD has of these paths. Each line is `<mode> <type> <digest>`, a tab and the path."""
    if changed := git(root, "status", "--porcelain", "--untracked-files=all", "--", *paths).decode():
        sys.exit(f"rattle: the proof is that of a commit, and these are not in it:\n{changed}")
    rows = git(root, "ls-tree", "-r", "-z", "--full-tree", "HEAD", "--", *paths).decode().split("\0")
    listed = (row.partition("\t") for row in rows if row)
    return [Entry(path, *said.split(" ")[::2]) for said, _, path in listed]


def manifest_of(root: Path) -> dict[str, dict[str, str]]:
    """The files of the commit that judges and those that are judged, each with its mode and the digest of its bytes."""
    sides = {"judging": committed(ROOT, *JUDGE), "judged": committed(root, "rattle")}
    return {side: {path: f"{mode} {blob}" for path, mode, blob in entries} for side, entries in sides.items()}


def head_of(root: Path) -> str:
    return git(root, "rev-parse", "HEAD").decode().strip()


class Judged:
    """The folder rattle/ of the commit that is judged."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.entries = committed(root, "rattle")
        self.blobs = {it.path: it.blob for it in self.entries}
        for path, mode, _ in self.entries:
            facts = {
                "has_a_place": path in HELD or any(kind.fullmatch(path) for kind in (SOURCE, BUILD, TABLE, WEAKENED)),
                "is_file": mode == "100644",
                "is_program": mode == "100755",
            }
            if decide("proof_record", "entry", **facts) != "counted":
                sys.exit(f"rattle: {path}, of the mode {mode}, is not a file that the proof knows")

    def read(self, path: str) -> bytes:
        return git(self.root, "cat-file", "blob", self.blobs[path])

    def text(self, path: str) -> str:
        """The text of a file, empty when the commit has none."""
        return self.read(path).decode() if path in self.blobs else ""

    def crates(self) -> tuple[list[str], list[str]]:
        """The names of the programs, and of what they share."""
        found = (kind.fullmatch(path) for path in self.blobs for kind in (SOURCE, BUILD))
        names = sorted({match["crate"] for match in found if match})
        shared = [crate for crate in names if f"rattle/{crate}/src/lib.rt" in self.blobs]
        return [crate for crate in names if crate not in shared], shared

    def write(self, folder: Path) -> None:
        for path in self.blobs:
            file = folder / path
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(self.read(path))

    def pin(self) -> dict[str, Any]:
        """The first toolchain of its pins, empty without one."""
        try:
            return dict(json.loads(self.text("rattle/pins.json"))[0])
        except (ValueError, LookupError, TypeError):
            return {}

    # Each of these gives the faults that it finds, one for each file, and none when the fact holds.

    def builds(self) -> Iterator[str]:
        programs, shared = self.crates()
        listed = "".join(f'        "//{crate}",\n' for crate in shared)
        for form, crates in ((BINARY, programs), (LIBRARY, shared)):
            for crate in crates:
                text, path = form.format(crate=crate, shared=listed), f"rattle/{crate}/BUILD.bazel"
                if self.text(path) != text:
                    yield f"{path} must be, and be no more than:\n{text}"

    def toolchain(self) -> Iterator[str]:
        if self.pin() not in json.loads((FOLDER / "pins.json").read_text(encoding="utf-8")):
            yield "the first toolchain of rattle/pins.json is not one that main has: add it there first"

    def modules(self) -> Iterator[str]:
        pinned = self.pin().get("modules", {})
        for name in MODULES:
            if digest(self.text(f"rattle/{name}")) != pinned.get(name):
                yield f"rattle/{name} is not that of the toolchain"

    def claims(self) -> Iterator[str]:
        pinned = self.pin().get("claim", {})
        said = {PRINTING: (self.text(PRINTING), "printing")}
        for crate in self.crates()[0]:
            path, proofs = CLAIM.format(crate=crate), PROOFS.format(crate=crate)
            said[path] = (self.text(path).replace(f" Rattle.{crate}.", " Rattle.<program>."), "program")
            if not self.text(proofs).startswith(CLAIMED):
                yield f"{proofs} must begin with:\n{CLAIMED}"
        for path, (text, claim) in said.items():
            if digest(text) != pinned.get(claim):
                yield f"{path} is not the claim of the toolchain: a program prints its table, and no more"

    def weakened(self, folder: Path) -> Iterator[str]:
        """Whether each weakened set, in the folder that was written, changes sources of the commit and nothing else."""
        for path in filter(WEAKENED.fullmatch, self.blobs):
            try:
                said = git(folder / "rattle", "apply", "--numstat", "-z", str(folder / path)).decode().split("\0")
                made = git(folder / "rattle", "apply", "--summary", str(folder / path)).decode()
            except subprocess.CalledProcessError:
                yield f"{path} is not a change that git reads"
                continue
            changed = [f"rattle/{row.rpartition(chr(9))[2]}" for row in said if row]
            if made or not all(it in self.blobs and SOURCE.fullmatch(it) for it in changed):
                yield f"{path} changes more than sources: {' '.join(changed)}\n{made}"

    def surface(self) -> Iterator[str]:
        """Whether its list of what decides says something of this commit, and has what the proof reads outside the folder."""
        try:
            missing = {READER, CALLER} - set(surface["surface_of"](str(self.root), "HEAD"))
        except (ValueError, subprocess.CalledProcessError) as error:
            yield str(error)
            return
        if missing:
            yield f"{surface['LIST']} must have {' and '.join(sorted(missing))}"


def digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def give(**outputs: object) -> None:
    """What the step gives to the ones after it, each on a line; nothing by hand."""
    lines = "".join(f"{name}={value}\n" for name, value in outputs.items())
    if path := os.environ.get("GITHUB_OUTPUT"):
        with open(path, "a", encoding="utf-8") as output:
            output.write(lines)


def export(root: Path, folder: Path) -> None:
    judged = Judged(root)
    judged.write(folder)
    faults = {
        "builds": [*judged.builds()],
        "toolchain": [*judged.toolchain()],
        "modules": [*judged.modules()],
        "claims": [*judged.claims()],
        "weakened": [*judged.weakened(folder.resolve())],
        "surface": [*judged.surface()],
    }
    if decide("proof_record", "export", **{fact: not found for fact, found in faults.items()}) != "exported":
        sys.exit("\n".join(f"rattle: {fault}" for found in faults.values() for fault in found))
    (folder / "pins.json").write_text(json.dumps(judged.pin()), encoding="utf-8")
    manifest = canonical(manifest_of(root))
    (folder / "manifest.json").write_text(manifest, encoding="utf-8")
    give(
        record=digest(manifest),
        commit=head_of(root),
        judge=head_of(ROOT),
        surface=canonical(surface["surface_of"](str(root), "HEAD")),
    )


def verified(manifest: Path, repository: str) -> list[Any]:
    """The attestations of these bytes that GitHub has and that `gh` verified, none when it has none or does not answer."""
    # source: cli.github.com/manual/gh_attestation_verify.
    asked = {
        "--repo": repository,
        "--cert-identity": f"https://github.com/{repository}/{SIGNER}",
        "--cert-oidc-issuer": ISSUER,
        "--predicate-type": KIND,
        "--format": "json",
    }
    options = [word for pair in asked.items() for word in pair]
    command = ["gh", "attestation", "verify", str(manifest), "--deny-self-hosted-runners", *options]
    ended = subprocess.run(command, stdout=subprocess.PIPE, check=False)
    # A byte that is no text hides no other.
    return json.loads(ended.stdout.decode("utf-8", "replace")) if ended.returncode == 0 else []


def at(value: Any, *path: str) -> Any:
    """A field of what was signed, None where there is none."""
    for name in path:
        value = value.get(name) if isinstance(value, dict) else None
    return value


def is_kept(answer: Any, manifest: Any, repository: str) -> bool:
    """Whether an attestation is the record of a proof of this manifest, by what is signed and by its certificate."""
    statement = at(answer, "verificationResult", "statement")
    certificate = at(answer, "verificationResult", "signature", "certificate")
    said = at(statement, "predicate")
    signed = re.fullmatch(
        rf"https://github\.com/{re.escape(repository)}/actions/runs/([0-9]+)/attempts/([0-9]+)",
        at(certificate, "runInvocationURI") or "",
    )
    run, attempt = map(int, signed.groups()) if signed else (0, 0)
    proved = at(said, "run_attempt")
    # source: github.com/sigstore/fulcio, docs/oid-info.md, 1.3.6.1.4.1.57264.1.13 and .10: the commit that the run was
    # started on, and that of the reusable workflow that signs.
    commits = {"commit": "sourceRepositoryDigest", "judge": "buildSignerDigest"}
    answered = decide(
        "proof_record",
        "receipt",
        this_kind=at(statement, "predicateType") == KIND,
        this_signer=at(certificate, "subjectAlternativeName") == f"https://github.com/{repository}/{SIGNER}",
        # A job that signs can be started again alone: the proof is then of an attempt before.
        this_run=at(said, "job") == JOB
        and at(said, "run_id") == run
        and isinstance(proved, int)
        and 1 <= proved <= attempt,
        these_commits=all(
            COMMIT.fullmatch(at(said, name) or "") and at(said, name) == at(certificate, digest_of)
            for name, digest_of in commits.items()
        ),
        same_files=at(said, "manifest") == manifest,
    )
    return answered == "kept"


def ask(folder: Path, repository: str) -> None:
    path = folder / "manifest.json"
    manifest = json.loads(path.read_text(encoding="utf-8"))
    kept = next((it for it in verified(path, repository) if is_kept(it, manifest, repository)), None)
    if decide("proof_record", "proof", kept=kept is not None) == "done":
        said = at(kept, "verificationResult", "statement", "predicate")
        give(run=said["run_id"], attempt=said["run_attempt"])
        print(f"rattle: the run {said['run_id']}, attempt {said['run_attempt']}, has proved these very files")


def sign(root: Path, folder: Path) -> None:
    """The manifest is made again from the two commits: a job that proved gives its name, and never its text."""
    manifest = manifest_of(root)
    text = canonical(manifest)
    made = {"RECORD": digest(text), "COMMIT": head_of(root), "JUDGE": head_of(ROOT)}
    if different := [name for name, value in made.items() if os.environ[name] != value]:
        sys.exit(f"rattle: the proof is not that of these two commits: {' '.join(different)}")
    said = {
        "commit": made["COMMIT"],
        "judge": made["JUDGE"],
        "run_id": int(os.environ["PROOF_RUN"]),
        "run_attempt": int(os.environ["PROOF_ATTEMPT"]),
        "job": JOB,
        "manifest": manifest,
    }
    folder.mkdir()
    (folder / "manifest.json").write_text(text, encoding="utf-8")
    (folder / "predicate.json").write_text(canonical(said), encoding="utf-8")


if __name__ == "__main__":
    match sys.argv[1:]:
        case ["export", root, folder]:
            export(Path(root).resolve(), Path(folder))
        case ["ask", folder]:
            ask(Path(folder), os.environ["GITHUB_REPOSITORY"])
        case ["sign", root, folder]:
            sign(Path(root).resolve(), Path(folder))
        case _:
            sys.exit(__doc__)
