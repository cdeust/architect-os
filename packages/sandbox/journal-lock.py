"""A host journal under flock(2): a read under a shared lock, and the repair then the append of a line under an
exclusive one (docs/design/journal/214.md).

Node opens and checks the journal (packages/sandbox/src/state-journal.ts) and hands the checked descriptor as fd 3:
this helper never opens a path. Node has no flock(2); Python's fcntl module, the primitive of the gate's lease
(tools/test-gate/with-tree-lock.py), has it on Linux and macOS.

  read    flock(LOCK_SH), then the whole journal on standard output.
  append  flock(LOCK_EX), then, under the same lock: read the journal, cut the bytes after its last line break (a write
          that did not complete), append standard input, and flush it to the disk (fcntl F_FULLFSYNC on macOS, where
          fsync(2) leaves the bytes in the drive's cache; fsync(2) elsewhere). The lock ends with the process.
"""

import fcntl
import os
import sys

JOURNAL = 3


def whole(fd: int) -> bytes:
    size = os.fstat(fd).st_size
    parts = []
    offset = 0
    while offset < size:
        part = os.pread(fd, size - offset, offset)
        if not part:
            break
        parts.append(part)
        offset += len(part)
    return b"".join(parts)


def flush(fd: int) -> None:
    if sys.platform == "darwin":
        fcntl.fcntl(fd, fcntl.F_FULLFSYNC)
    else:
        os.fsync(fd)


def write_all(fd: int, data: bytes) -> None:
    view = memoryview(data)
    while view:
        view = view[os.write(fd, view) :]


def main(mode: str) -> int:
    if mode == "read":
        fcntl.flock(JOURNAL, fcntl.LOCK_SH)
        write_all(sys.stdout.fileno(), whole(JOURNAL))
        return 0
    if mode == "append":
        line = sys.stdin.buffer.read()
        fcntl.flock(JOURNAL, fcntl.LOCK_EX)
        data = whole(JOURNAL)
        complete = data.rfind(b"\n") + 1
        if complete != len(data):
            os.ftruncate(JOURNAL, complete)
        # The journal is open with O_APPEND: the line lands after what the cut left.
        write_all(JOURNAL, line)
        flush(JOURNAL)
        return 0
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) == 2 else ""))
