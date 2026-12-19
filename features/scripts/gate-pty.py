"""The gate of a decision on a real pseudo-terminal (journal §333).

Starts features/scripts/gate-probe.ts with a new pseudo-terminal as its controlling terminal and standard streams.
Once the probe says READY, it types each text of `before` and waits for its echo (the line discipline has it), then
signals the probe, which drops what the terminal holds and asks; it types each text of `after` once the gate asked,
waiting for each echo, and prints, as JSON, the decision the probe read, how many times it asked again, and whether
the terminal's modes are those it had before the gate. A pseudo-terminal that cannot be had refuses by
GATE_PTY_UNAVAILABLE (exit 3); a probe that does not answer by GATE_PTY_TIMEOUT (exit 4): never a silent pass.
"""

import fcntl
import json
import os
import select
import signal
import sys
import termios
import time


def echoed(text):
    """What the terminal echoes of `text` in its usual mode: each line feed as a carriage return and a line feed."""
    return text.replace("\n", "\r\n").encode()


class Probe:
    def __init__(self, master):
        self.master = master
        self.out = bytearray()

    def until(self, marker, start, deadline=30):
        """Reads the probe's terminal until `marker` appears at or after `start`; its end."""
        end = time.monotonic() + deadline
        while True:
            found = self.out.find(marker, start)
            if found >= 0:
                return found + len(marker)
            left = end - time.monotonic()
            ready = select.select([self.master], [], [], max(left, 0))[0] if left > 0 else []
            if not ready:
                raise TimeoutError(marker.decode())
            try:
                chunk = os.read(self.master, 4096)
            except OSError:
                chunk = b""
            if not chunk:
                raise TimeoutError(marker.decode())
            self.out.extend(chunk)

    def type(self, text, start):
        os.write(self.master, text.encode())
        return self.until(echoed(text), start)


def main():
    node, script, case = sys.argv[1], sys.argv[2], json.loads(sys.argv[3])
    try:
        master, slave = os.openpty()
    except OSError as error:
        print(f"GATE_PTY_UNAVAILABLE: {error}")
        return 3
    pid = os.fork()
    if pid == 0:
        os.close(master)
        os.setsid()
        fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
        for fd in (0, 1, 2):
            os.dup2(slave, fd)
        os.execv(node, [node, "--import", "tsx", script])
    probe = Probe(master)
    try:
        at = probe.until(b"READY\r\n", 0)
        modes = termios.tcgetattr(slave)
        for text in case["before"]:
            at = probe.type(text, at)
        os.kill(pid, signal.SIGUSR2)
        at = probe.until(b"ASK>\r\n", at)
        for text in case["after"]:
            at = probe.type(text, at)
        end = probe.until(b"\r\n", probe.until(b"RESULT=", at))
        result = json.loads(probe.out[probe.out.rfind(b"RESULT=", 0, end) + 7 : end - 2])
        print(
            json.dumps(
                {
                    "decision": result,
                    "asked_again": probe.out.count(b"ASK-AGAIN>"),
                    "modes_restored": termios.tcgetattr(slave) == modes,
                }
            )
        )
        return 0
    except TimeoutError as marker:
        print(f"GATE_PTY_TIMEOUT: {marker}: {probe.out.decode('utf8', 'replace')!r}")
        return 4
    finally:
        try:
            os.kill(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        os.waitpid(pid, 0)


if __name__ == "__main__":
    sys.exit(main())
