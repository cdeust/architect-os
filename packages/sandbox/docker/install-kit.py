"""Extract only the pinned x64 Codex kit members into a private host directory.
The caller mounts that directory read-only in the container. No executable is launched here.
"""
import base64
import hashlib
from pathlib import Path
import shutil
import sys
import tarfile

MEMBERS = ("bin/codex", "bin/codex-code-mode-host", "codex-resources/bwrap", "codex-path/rg")


def main():
    archive, kit = Path(sys.argv[1]), Path(sys.argv[2])
    digest, executable_digest = sys.argv[3:5]
    with archive.open("rb") as f:
        if base64.b64encode(hashlib.file_digest(f, "sha512").digest()).decode() != digest:
            raise ValueError("archive digest")
    kit.mkdir(mode=0o700)
    with tarfile.open(archive) as package:
        for name in MEMBERS:
            member = package.getmember("package/vendor/x86_64-unknown-linux-musl/" + name)
            if not member.isfile():
                raise ValueError("archive member")
            target = kit / name
            target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with package.extractfile(member) as src, target.open("xb") as dst:
                shutil.copyfileobj(src, dst)
            target.chmod(0o555)
    with (kit / "bin/codex").open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != executable_digest:
            raise ValueError("executable digest")


if __name__ == "__main__":
    main()
