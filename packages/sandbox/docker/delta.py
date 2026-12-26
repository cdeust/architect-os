"""Trusted guest observes only the private staged worktree, never a host path outside its mount."""

import base64
import hashlib
import json
import os
import stat
from pathlib import Path

EXCLUDED = {".git", ".claude", ".codex", "steps", "reflection"}
LIMIT = 16 * 1024 * 1024


def digest(value):
    return hashlib.sha256(value).hexdigest()


def snapshot(root):
    entries = {}
    size = 0
    for directory, dirs, files in os.walk(root, followlinks=False):
        prefix = Path(directory).relative_to(root)
        names = list(dirs) + list(files)
        dirs[:] = [
            name
            for name in dirs
            if name != "node_modules"
            and not (prefix == Path(".") and name in EXCLUDED)
            and not (Path(directory) / name).is_symlink()
        ]
        for name in names:
            if name == "node_modules" or prefix == Path(".") and name in EXCLUDED:
                continue
            path = str(prefix / name)
            full = Path(directory) / name
            st = full.lstat()
            if stat.S_ISDIR(st.st_mode):
                continue
            if stat.S_ISLNK(st.st_mode):
                entries[path] = [path, "symlink", os.readlink(full), False]
            elif stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and st.st_size <= LIMIT:
                data = full.read_bytes()
                size += len(data)
                if size > 512 * 1024 * 1024 or len(data) != st.st_size:
                    raise ValueError("docker worktree limit")
                entries[path] = [path, "file", digest(data), bool(st.st_mode & 0o111)]
            else:
                raise ValueError("docker worktree entry")
    lines = [entries[key] for key in sorted(entries, key=lambda x: x.encode("utf-8"))]
    return entries, digest(
        json.dumps(lines, ensure_ascii=False, separators=(",", ":")).encode()
    )


def delta(root, before, base):
    after, _ = snapshot(root)
    changes = []
    size = 0
    for path in sorted(set(before) | set(after), key=lambda x: x.encode("utf-8")):
        prior, value = before.get(path), after.get(path)
        if prior == value:
            continue
        if prior and prior[1] != "file" or value and value[1] != "file":
            raise ValueError("docker link change refused")
        if value is None:
            changes.append({"op": "remove", "path": path})
        else:
            data = (root / path).read_bytes()
            size += len(data)
            if size > 64 * 1024 * 1024 or digest(data) != value[2]:
                raise ValueError("docker delta limit")
            changes.append(
                {
                    "op": "write",
                    "path": path,
                    "content": base64.b64encode(data).decode(),
                    "sha256": value[2],
                    "executable": value[3],
                }
            )
        if len(changes) > 512:
            raise ValueError("docker delta limit")
    return {"base_sha256": base, "changes": changes}
