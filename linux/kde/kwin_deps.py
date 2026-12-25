# SPDX-License-Identifier: GPL-3.0-only
"""Host packages for the KDE capture helper and the local KWin plugin build."""
from pathlib import Path
import platform
import subprocess
import sys


def query(*args):
    return subprocess.run(args, text=True, stdout=subprocess.PIPE, check=True, timeout=10).stdout


def arch_missing(packages):
    p = subprocess.run(['/usr/bin/pacman', '-T', *packages], text=True, capture_output=True, timeout=10)
    if p.returncode not in (0, 127):
        raise RuntimeError(p.stderr.strip() or 'pacman dependency check failed')
    absent = set(p.stdout.splitlines())
    return [name for name in packages if name in absent]


def debian_missing(packages):
    native = query('/usr/bin/dpkg', '--print-architecture').strip()
    # Query the database once. A foreign-arch library or residual config is insufficient.
    rows = query('/usr/bin/dpkg-query', '-W', '-f=${Package} ${Architecture} ${db:Status-Status}\n')
    installed = {name for name, arch, state in map(str.split, rows.splitlines())
                 if arch in (native, 'all') and state == 'installed'}
    return [name for name in packages if name not in installed]


def fedora_missing(packages):
    native = platform.machine()
    rows = query('/usr/bin/rpm', '-qa', '--qf', '%{NAME} %{ARCH}\n')
    installed = {name for name, arch in map(str.split, rows.splitlines()) if arch in (native, 'noarch')}
    return [name for name in packages if name not in installed]


class Packages:
    def __init__(self, runtime, build, missing, command):
        self.runtime = runtime
        self.build = build
        self.missing = missing
        self.command = command

    def install(self, prefix, names):
        if not names or not set(names).issubset(self.runtime + self.build):
            raise ValueError('Unexpected KWin dependencies')
        subprocess.run([*prefix, *self.command, *names], stdout=sys.stderr, check=True)


ARCH = Packages(
    ('python-gobject', 'gst-plugin-pipewire', 'gst-plugins-base'),
    ('cmake', 'gcc', 'ninja', 'extra-cmake-modules', 'libxtst', 'libxkbcommon',
     'qt6-base', 'qt6-declarative', 'wayland', 'libepoxy', 'libdrm', 'vulkan-headers'),
    arch_missing, ('/usr/bin/pacman', '-S', '--needed', '--noconfirm'))

DEBIAN = Packages(
    ('python3-gi', 'gstreamer1.0-pipewire', 'gstreamer1.0-plugins-base'),
    ('kwin-dev', 'cmake', 'g++', 'ninja-build', 'extra-cmake-modules', 'pkgconf',
     'libxkbcommon-dev', 'libxtst-dev', 'libwayland-dev', 'libdrm-dev', 'libvulkan-dev', 'qt6-base-dev'),
    debian_missing, ('/usr/bin/apt-get', '-y', '--no-remove', '--no-install-recommends', 'install'))

FEDORA = Packages(
    ('python3-gobject-base', 'pipewire-gstreamer', 'gstreamer1-plugins-base'),
    ('kwin-devel', 'cmake', 'gcc-c++', 'ninja-build', 'extra-cmake-modules', 'pkgconf-pkg-config',
     'libxkbcommon-devel', 'libXtst-devel', 'wayland-devel', 'libepoxy-devel', 'libdrm-devel', 'vulkan-headers'),
    fedora_missing, ('/usr/bin/dnf', '-y', '--setopt=install_weak_deps=False', 'install'))


def for_host():
    if Path('/run/ostree-booted').exists():
        return None
    distro = platform.freedesktop_os_release().get('ID')
    profile = {'debian': DEBIAN, 'fedora': FEDORA}.get(distro, ARCH)
    return profile if Path(profile.command[0]).is_file() else None
