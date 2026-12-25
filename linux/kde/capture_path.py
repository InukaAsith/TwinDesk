# SPDX-License-Identifier: GPL-3.0-only
"""KWin 6.6 and 6.7 require a desktop entry for the capture helper."""
from pathlib import Path
import re
import subprocess
import tempfile
import time
import os

HERE = Path(__file__).parent


def install(path, data, mode):
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.is_symlink() and path.is_file() and path.stat().st_mode & 0o777 == mode and path.read_bytes() == data:
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        tmp.write(data)
        os.fchmod(tmp.fileno(), mode)
    os.replace(tmp.name, path)


def running_version(bus, owner):
    report, = bus.call_sync(owner, '/KWin', 'org.kde.KWin', 'supportInformation', None,
                            None, 0, 2000, None).unpack()
    match = re.search(r'^KWin version: (\d+)\.(\d+)\.(\d+)', report, re.M)
    version = tuple(map(int, match.groups())) if match else ()
    if not version:
        raise RuntimeError('Could not read the running KWin version')
    return version


def capture_path(bus, owner):
    version = running_version(bus, owner)
    if version < (6, 6, 0) or version >= (7, 0, 0):
        raise RuntimeError('Move windows requires KWin Wayland 6.6 or newer in the 6.x series')
    source = HERE / 'kde-capture'
    if version >= (6, 8, 0):
        return source
    from gi.repository import GLib
    return register_capture(source, Path(GLib.get_user_data_dir()))


def wait_for_capture(binary):
    # KService updates its desktop index asynchronously. Probe from the exact
    # executable KWin will authorize, before allowing the first drag.
    deadline = time.monotonic() + 3
    delay = 0.1
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise RuntimeError('KWin did not register the TwinDesk capture helper')
        probe = subprocess.run([str(binary), '--check'], capture_output=True,
                               text=True, timeout=remaining)
        if probe.returncode == 0:
            return
        if probe.returncode != 1 or time.monotonic() + delay >= deadline:
            raise RuntimeError(probe.stderr.strip() or 'KWin capture check failed')
        time.sleep(delay)
        delay = min(delay * 2, 0.5)


def register_capture(source, root):
    # AppImage mounts change on every launch. KWin matches the desktop
    # service against the canonical helper path, not Electron's path.
    binary = root / 'twindesk' / 'kde-capture'
    if any(c in str(binary) for c in '"\n\r%\\`$'):
        raise RuntimeError('Cannot register KDE capture in this data directory')
    install(binary, source.read_bytes(), 0o700)
    # KService parses this property as a comma-separated list. A trailing
    # semicolon becomes part of the protocol name and KWin rejects it.
    desktop = f"""[Desktop Entry]
Type=Application
Name=TwinDesk Window Capture
NoDisplay=true
Exec="{binary}"
X-KDE-Wayland-Interfaces=zkde_screencast_unstable_v1
"""
    install(root / 'applications' / 'org.twindesk.capture.desktop', desktop.encode(), 0o600)
    wait_for_capture(binary)
    return binary
