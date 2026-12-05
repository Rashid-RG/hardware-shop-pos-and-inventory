"""Native flock inheritance for the installed update coordinator.

Both file descriptors are inherited, so the kernel retains the locks even
if the initiating desktop process disappears while its child is running.
No PID file is accepted as a substitute for an actual kernel lock.
"""
import contextlib
import fcntl
import os
from pathlib import Path
import stat

NAMES = ("maintenance.lock", "update.lock")

def verify_inherited_locks(state, fds):
    if len(fds) != 2 or len(set(fds)) != 2:
        raise ValueError("Two distinct native update locks required.")
    for name, fd in zip(NAMES, fds):
        if not isinstance(fd, int) or fd < 3:
            raise ValueError("Invalid inherited update lock.")
        file = Path(state) / name
        actual = os.fstat(fd)
        current = file.lstat()
        if (not stat.S_ISREG(actual.st_mode) or not stat.S_ISREG(current.st_mode)
                or actual.st_uid != os.getuid()
                or (actual.st_dev, actual.st_ino) != (current.st_dev, current.st_ino)):
            raise ValueError("Native update lock identity changed.")
        # Linux reports flock ownership on the inherited open file
        # description. Never try to acquire a replacement lock here.
        info = Path(f"/proc/self/fdinfo/{fd}").read_text()
        locks = [line.split() for line in info.splitlines() if line.startswith("lock:")]
        if not any(len(row) == 9 and row[2:5] == ["FLOCK", "ADVISORY", "WRITE"]
                   and row[6].split(":")[-1] == str(actual.st_ino)
                   and row[7:] == ["0", "EOF"] for row in locks):
            raise ValueError("Inherited exclusive native update lock unavailable.")
    return True

@contextlib.contextmanager
def native_update_mutex(state):
    state = Path(state)
    if state.resolve(strict=True) != state or state.stat().st_uid != os.getuid():
        raise ValueError("Owned installed update directory required.")
    with contextlib.ExitStack() as stack:
        descriptors = []
        for name in NAMES:
            fd = os.open(state/name, os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW, 0o600)
            stack.callback(os.close, fd)
            if not stat.S_ISREG(os.fstat(fd).st_mode) or os.fstat(fd).st_uid != os.getuid():
                raise ValueError("Invalid installed lock file.")
            fcntl.flock(fd, fcntl.LOCK_EX|fcntl.LOCK_NB)
            descriptors.append(fd)
        verify_inherited_locks(state, descriptors)
        yield tuple(descriptors)
