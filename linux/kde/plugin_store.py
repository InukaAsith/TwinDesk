# SPDX-License-Identifier: GPL-3.0-only
"""Small privileged transaction. No user paths, build commands or session bus access."""
import fcntl
import hashlib
import os
from pathlib import Path
import re
import select
import sys
import tempfile

PLUGIN = 'twindeskinput.so'
MAX_BYTES = 8 * 1024 * 1024
# Fixed system locations only. Never install through the user's QT_PLUGIN_PATH.
LIB_DIRS = ('lib', 'lib64', 'lib/x86_64-linux-gnu', 'lib/aarch64-linux-gnu')


def plugin_dir():
    for lib in LIB_DIRS:
        directory = Path('/usr') / lib / 'qt6/plugins/kwin/plugins'
        if directory.is_dir():
            return directory.resolve()
    raise RuntimeError('KWin Qt 6 plugin directory not found')


def owned_target(link):
    if not link.is_symlink():
        return None
    target = os.readlink(link)
    return target if re.fullmatch(r'\.twindesk/[0-9a-f]{64}/[0-9a-f]{64}\.so', target) else None


def switch(link, target):
    if target is None:
        link.unlink()
        return
    with tempfile.TemporaryDirectory(dir=link.parent) as tmp:
        new = Path(tmp) / PLUGIN
        new.symlink_to(target)
        os.replace(new, link)


def discard(link, target):
    path = link.parent / target
    path.unlink(missing_ok=True)
    if not any(path.parent.iterdir()):
        path.parent.rmdir()


def transaction(directory, key, data, confirm):
    link = directory / PLUGIN
    previous = owned_target(link)
    if previous is None and (link.is_symlink() or link.exists() or not data):
        raise RuntimeError('This plugin is managed outside TwinDesk')
    if not re.fullmatch('[0-9a-f]{64}', key):
        raise ValueError('Invalid build ID')
    store = directory / '.twindesk'
    for path in [store] + ([store / key] if data else []) + ([(directory / previous).parent] if previous else []):
        if path == store or data:
            path.mkdir(mode=0o755, exist_ok=True)
        if path.is_symlink() or not path.is_dir() or path.stat().st_uid != os.geteuid() or path.stat().st_mode & 0o022:
            raise RuntimeError('Unsafe plugin directory')
    target = None
    if data:
        target = '.twindesk/' + key + '/' + hashlib.sha256(data).hexdigest() + '.so'
        with tempfile.NamedTemporaryFile(dir=store / key, delete=False) as out:
            out.write(data)
            os.fchmod(out.fileno(), 0o644)
    # A repair can replace a corrupted file at the very same hash path.
    backup = None
    try:
        if data:
            if target == previous and (directory / target).is_file():
                backup = out.name + '.old'
                os.link(directory / target, backup, follow_symlinks=False)
            os.replace(out.name, directory / target)
        switch(link, target)
        confirm()
    except BaseException:
        if backup and os.path.lexists(backup):
            os.replace(backup, directory / previous)
        if target != previous:
            if previous or link.is_symlink():
                switch(link, previous)
            if target:
                discard(link, target)
        raise
    finally:
        if data:
            Path(out.name).unlink(missing_ok=True)
        if backup:
            Path(backup).unlink(missing_ok=True)
    if previous and previous != target:
        discard(link, previous)


def confirm():
    print('staged', flush=True)
    if not select.select([sys.stdin], [], [], 20)[0] or sys.stdin.buffer.readline(8) != b'commit\n':
        raise RuntimeError('KWin verification failed. Restored previous installation.')


def main():
    if os.geteuid() != 0:
        raise RuntimeError('Administrator authorization required')
    key, size = sys.argv[1:]
    size = int(size)
    if not 0 <= size <= MAX_BYTES:
        raise ValueError('Invalid plugin size')
    data = sys.stdin.buffer.read(size)
    if len(data) != size or (size and not data.startswith(b'\x7fELF')):
        raise ValueError('Incomplete plugin')
    directory = plugin_dir()
    lock = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        transaction(directory, key, data, confirm)
    finally:
        os.close(lock)


if __name__ == '__main__':
    main()
