# SPDX-License-Identifier: GPL-3.0-only
"""Run as the desktop user. Only package installation and the final file swap use polkit."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

import kwin_deps
import plugin_store as store

HERE = Path(__file__).resolve().parent
SOURCE = HERE / 'input'
KEYS = HERE.parents[1] / 'linux-helper/src'
PACKAGES = kwin_deps.for_host()


def build_id(version):
    h = hashlib.sha256(version.encode())
    for path in (SOURCE / 'CMakeLists.txt', SOURCE / 'input.cpp', SOURCE / 'input.json',
                 KEYS / 'keys.c', KEYS / 'helper.h'):
        h.update(hashlib.sha256(path.read_bytes()).digest())
    return h.hexdigest()


def matches(binary, version):
    if not binary.is_file() or binary.stat().st_size > store.MAX_BYTES:
        return False
    iid = ('org.kde.kwin.PluginFactoryInterface' + version).encode()
    return re.search(re.escape(iid) + rb'(?![.0-9])', binary.read_bytes()) is not None


def disk_version(directory):
    library = directory.parents[3] / 'libkwin.so.6'
    if library.is_file():
        match = re.fullmatch(r'libkwin\.so\.(\d+\.\d+\.\d+)', library.resolve().name)
        if match:
            return match[1]
    return None


def classify(directory, version, key):
    link = directory / store.PLUGIN
    target = store.owned_target(link)
    managed = bool(target)
    disk = disk_version(directory)
    if disk and disk != version:
        state = 'logout'
    elif not link.is_symlink() and not link.exists():
        state = 'missing'
    elif not managed:
        state = 'external' if matches(link, version) else 'conflict'
    elif target.split('/')[1] != key or not matches(link, version):
        state = 'update'
    elif hashlib.sha256(link.read_bytes()).hexdigest() != link.resolve().stem:
        state = 'update'
    else:
        state = 'installed'
    return dict(state=state, version=version, managed=managed)


def version_status(version, rebuild):
    text = '.'.join(map(str, version))
    if version < (6, 6, 0) or version >= (7, 0, 0):
        return dict(state='unsupported', version=text)
    result = classify(store.plugin_dir(), text, build_id(text))
    result['experimental'] = version >= (6, 9, 0)
    if PACKAGES and result['state'] not in ('conflict', 'logout'):
        required = PACKAGES.runtime
        if result['state'] in ('missing', 'update') or (rebuild and result['state'] == 'installed'):
            required += PACKAGES.build
        deps = PACKAGES.missing(required)
        if deps:
            result.update(state='deps', packages=deps)
    return result


def inspect(rebuild=False):
    from capture_path import running_version
    try:
        from gi.repository import Gio
    except ImportError:
        # Use disk metadata only to prepare a single dependency transaction.
        # Only the live session can authorize a build or report a usable plugin.
        if not PACKAGES:
            raise
        disk = disk_version(store.plugin_dir())
        if disk:
            result = version_status(tuple(map(int, disk.split('.'))), rebuild)
            if result['state'] in ('deps', 'unsupported', 'conflict'):
                return result
        else:
            deps = PACKAGES.missing(PACKAGES.runtime)
            if deps:
                return dict(state='deps', packages=deps)
        raise
    version = running_version(Gio.bus_get_sync(Gio.BusType.SESSION, None), 'org.kde.KWin')
    return version_status(version, rebuild)


def compile_plugin(version):
    if os.geteuid() == 0:
        raise RuntimeError('Build the plugin as your desktop user')
    for tool in ('cmake', 'ninja', 'c++'):
        if not shutil.which(tool):
            raise RuntimeError('Missing build tool: ' + tool)
    with tempfile.TemporaryDirectory(prefix='twindesk-kwin-') as tmp:
        for cmd in (['cmake', '-S', str(SOURCE), '-B', tmp, '-G', 'Ninja', '-DCMAKE_BUILD_TYPE=Release'],
                    ['cmake', '--build', tmp, '--parallel', '2']):
            p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180)
            if p.returncode:
                raise RuntimeError(p.stdout[-1800:])
        binary = Path(tmp) / store.PLUGIN
        if not matches(binary, version):
            raise RuntimeError('The KWin development files do not match this session')
        return binary.read_bytes()


def deploy(prefix, version, data, verify):
    # The AppImage's FUSE mount is inaccessible to root. Only the fixed installer
    # and the compiled bytes cross the privilege boundary, never a source path.
    args = [*prefix, '/usr/bin/python3', '-I', '-S', '-c', (HERE / 'plugin_store.py').read_text(),
            build_id(version), str(len(data))]
    with subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
        try:
            child.stdin.write(data)
            child.stdin.flush()
            if child.stdout.readline() != b'staged\n':
                raise RuntimeError('Installation cancelled or failed')
            verify()
            child.stdin.write(b'commit\n')
            child.stdin.flush()
        finally:
            child.stdin.close()
        if child.wait(timeout=25):
            raise RuntimeError('Plugin transaction failed')


def manage(action, prefix):
    current = inspect(rebuild=action in ('install', 'deps'))
    if action == 'check' or (action == 'install' and current['state'] == 'deps'):
        return current
    if action == 'deps' and current['state'] == 'deps':
        PACKAGES.install(prefix, current['packages'])
        # A partial gi namespace may already be cached from the initial check.
        # Recheck as the desktop user with the newly installed Python packages.
        check = [sys.executable, '-E', '-s', '-B', str(HERE / 'component.py'), 'check', '[]']
        return json.loads(subprocess.check_output(check, text=True, timeout=15))
    remove = action == 'remove'
    if remove and current.get('managed'):
        data = b''
    elif action == 'install' and current['state'] in ('missing', 'update', 'installed'):
        data = compile_plugin(current['version'])
    else:
        raise RuntimeError('Plugin state changed. Check again.')
    if inspect() != current:
        raise RuntimeError('KWin changed during the build. Check again.')
    from bridge import Bridge
    bridge = Bridge()
    deploy(prefix, current['version'], data, lambda: bridge.load_input(remove=remove))
    return inspect()


if __name__ == '__main__':
    try:
        print(json.dumps(manage(sys.argv[1], json.loads(sys.argv[2]))))
    except (ImportError, RuntimeError, OSError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
