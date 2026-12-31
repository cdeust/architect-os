"""Looks for a token in the arguments and the environment every process was started with; exits 1 once it is found.

The tests of the project of features/sandbox/upstream-check-secrets.feature. The token is written in this file and never in
an argument: the search would find itself. macOS gives both by the sysctl KERN_PROCARGS2, Linux by /proc.
"""

import ctypes
import os
import sys

TOKEN = b"@TOKEN@"
KERN_ARGMAX, KERN_PROCARGS2, CTL_KERN = 8, 49, 1
PID_MAX = 99999  # bsd/sys/proc_internal.h


def macos():
    library = ctypes.CDLL(None)
    maximum = ctypes.c_int()
    size = ctypes.c_size_t(ctypes.sizeof(maximum))
    library.sysctl((ctypes.c_int * 2)(CTL_KERN, KERN_ARGMAX), 2, ctypes.byref(maximum), ctypes.byref(size), None, 0)
    buffer = ctypes.create_string_buffer(maximum.value or 1048576)
    for pid in range(1, PID_MAX + 1):
        size = ctypes.c_size_t(len(buffer))
        name = (ctypes.c_int * 3)(CTL_KERN, KERN_PROCARGS2, pid)
        if library.sysctl(name, 3, buffer, ctypes.byref(size), None, 0) == 0:
            yield ctypes.string_at(buffer, size.value)


def linux():
    for pid in filter(str.isdigit, os.listdir("/proc")):
        for part in ("cmdline", "environ"):
            try:
                with open(f"/proc/{pid}/{part}", "rb") as file:
                    yield file.read()
            except OSError:
                pass  # Another account, or a process that has just ended.


read = [text for text in (macos() if sys.platform == "darwin" else linux()) if text]
found = any(TOKEN in text for text in read)
print(f"searched {'some' if read else 'no'} processes: token {'found' if found else 'absent'}")
sys.exit(1 if found or not read else 0)
