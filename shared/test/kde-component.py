# SPDX-License-Identifier: GPL-3.0-only
"""No system writes, desktop input, system bus or administrator access."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'linux/kde'))
import component
import kwin_deps
import capture_path
import plugin_store as store


def accept():
    pass


def reject():
    raise RuntimeError('verification failed')


class DependencyTest(unittest.TestCase):
    def test_host_manager_and_immutable_system(self):
        with patch.object(kwin_deps.platform, 'freedesktop_os_release') as release, \
                patch.object(Path, 'is_file', return_value=True), patch.object(Path, 'exists') as immutable:
            immutable.return_value = False
            for distro, expected in [('debian', kwin_deps.DEBIAN), ('fedora', kwin_deps.FEDORA),
                                     ('manjaro', kwin_deps.ARCH)]:
                release.return_value = {'ID': distro}
                self.assertIs(kwin_deps.for_host(), expected)
            immutable.return_value = True
            self.assertIsNone(kwin_deps.for_host())

    def test_debian_ignores_foreign_arch_and_unconfigured_packages(self):
        rows = ('cmake amd64 installed\nkwin-dev i386 installed\nninja-build amd64 config-files\n'
                'extra-cmake-modules all installed\npython3-gi amd64 unpacked\n')
        with patch.object(kwin_deps, 'query', side_effect=['amd64', rows]):
            self.assertEqual(kwin_deps.DEBIAN.missing(
                ['cmake', 'kwin-dev', 'ninja-build', 'extra-cmake-modules', 'python3-gi']),
                ['kwin-dev', 'ninja-build', 'python3-gi'])

    def test_fedora_native_and_noarch(self):
        with patch.object(kwin_deps.platform, 'machine', return_value='aarch64'), \
                patch.object(kwin_deps, 'query', return_value='cmake aarch64\nkwin-devel x86_64\ntools noarch\n'):
            self.assertEqual(kwin_deps.FEDORA.missing(['cmake', 'kwin-devel', 'tools']), ['kwin-devel'])

    def test_arch_dependency_check_distinguishes_missing_and_failure(self):
        with patch.object(kwin_deps.subprocess, 'run') as run:
            run.return_value = Mock(returncode=127, stdout='gcc\n')
            self.assertEqual(kwin_deps.ARCH.missing(['cmake', 'gcc']), ['gcc'])
            run.return_value = Mock(returncode=1, stderr='cannot query package database')
            with self.assertRaisesRegex(RuntimeError, 'package database'):
                kwin_deps.ARCH.missing(['cmake'])

    def test_recheck_after_install_uses_a_fresh_unprivileged_process(self):
        deps = {'state': 'deps', 'packages': ['python3-gobject-base']}
        with patch.object(component, 'PACKAGES', kwin_deps.FEDORA), patch.object(component, 'inspect', return_value=deps), \
                patch.object(kwin_deps.subprocess, 'run') as run, \
                patch.object(component.subprocess, 'check_output', return_value='{"state":"missing"}') as check:
            self.assertEqual(component.manage('deps', ['pkexec']), {'state': 'missing'})
            run.assert_called_once_with(['pkexec', *kwin_deps.FEDORA.command, *deps['packages']],
                                        stdout=sys.stderr, check=True)
            args = check.call_args.args[0]
            self.assertEqual(args[0], sys.executable)
            self.assertEqual(args[-2:], ['check', '[]'])
            self.assertNotIn('pkexec', args)

    def test_only_install_known_packages_and_propagate_failure(self):
        for profile in (kwin_deps.ARCH, kwin_deps.DEBIAN, kwin_deps.FEDORA):
            with self.subTest(manager=profile.command[0]), patch.object(kwin_deps.subprocess, 'run') as run:
                with self.assertRaises(ValueError):
                    profile.install(['pkexec'], ['--unexpected-option'])
                run.assert_not_called()
                run.side_effect = OSError('authorization failed')
                names = [profile.runtime[0], profile.build[0]]
                with self.assertRaisesRegex(OSError, 'authorization failed'):
                    profile.install(['pkexec'], names)
                run.assert_called_once_with(['pkexec', *profile.command, *names], stdout=sys.stderr, check=True)


class ComponentTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.directory = self.root / 'qt6/plugins/kwin/plugins'
        self.directory.mkdir(parents=True)
        self.link = self.directory / store.PLUGIN
        self.version = '6.8.4'
        self.key = 'a' * 64
        self.data = b'org.kde.kwin.PluginFactoryInterface6.8.4'

    def status(self):
        return component.classify(self.directory, self.version, self.key)['state']

    def stage(self, data, verify=accept):
        store.transaction(self.directory, self.key, data, verify)

    def test_bootstrap_uses_disk_only_for_dependencies(self):
        packages = kwin_deps.DEBIAN
        library = self.root / 'libkwin.so.6'
        with patch.dict(sys.modules, {'gi.repository': None}), patch.object(store, 'plugin_dir', return_value=self.directory), \
                patch.object(component, 'PACKAGES', packages), patch.object(packages, 'missing', side_effect=list) as missing:
            for version, state in [('6.3.6', 'unsupported'), ('7.0.0', 'unsupported'), ('6.7.4', 'deps')]:
                library.unlink(missing_ok=True)
                target = self.root / ('libkwin.so.' + version)
                target.touch()
                library.symlink_to(target)
                self.assertEqual(component.inspect()['state'], state)
            missing.assert_called_once_with(packages.runtime + packages.build)
            missing.side_effect = None
            missing.return_value = []
            with self.assertRaises(ImportError):
                component.inspect()

    def test_ready_plugin_only_requires_build_tools_for_repair(self):
        packages = kwin_deps.FEDORA
        with patch.object(component, 'PACKAGES', packages), patch.object(store, 'plugin_dir', return_value=self.directory), \
                patch.object(component, 'classify', return_value={'state': 'installed'}), \
                patch.object(packages, 'missing', return_value=[]) as missing:
            component.version_status((6, 8, 4), False)
            missing.assert_called_once_with(packages.runtime)
            component.version_status((6, 8, 4), True)
            missing.assert_called_with(packages.runtime + packages.build)

    def test_install_update_and_remove(self):
        self.assertEqual(self.status(), 'missing')
        with self.assertRaisesRegex(RuntimeError, 'verification'):
            self.stage(self.data, reject)
        self.assertFalse(self.link.is_symlink())
        self.stage(self.data)
        self.assertEqual(self.status(), 'installed')
        first = self.link.resolve()
        self.key = 'b' * 64
        self.assertEqual(self.status(), 'update')
        with self.assertRaisesRegex(RuntimeError, 'verification'):
            self.stage(self.data + b'-new', reject)
        self.assertEqual(self.link.resolve(), first)
        self.stage(self.data + b'-new')
        self.assertFalse(first.exists())
        with self.assertRaisesRegex(RuntimeError, 'verification'):
            self.stage(b'', reject)
        self.assertEqual(self.status(), 'installed')
        self.stage(b'')
        self.assertEqual(self.status(), 'missing')

    def test_repair_rolls_back_same_target(self):
        self.stage(self.data)
        self.link.write_bytes(b'corrupt')
        with self.assertRaisesRegex(RuntimeError, 'verification'):
            self.stage(self.data, reject)
        self.assertEqual(self.link.read_bytes(), b'corrupt')
        self.stage(self.data)
        self.assertEqual(self.status(), 'installed')

    def test_package_manager_and_version_changes(self):
        other = self.root / 'external.so'
        other.write_bytes(self.data)
        self.link.symlink_to(other)
        self.assertEqual(self.status(), 'external')
        for data in [b'', self.data]:
            with self.assertRaisesRegex(RuntimeError, 'outside'):
                self.stage(data)
        other.write_bytes(self.data + b'0')
        self.assertEqual(self.status(), 'conflict')
        library = self.root / 'libkwin.so.6.8.5'
        library.touch()
        (self.root / 'libkwin.so.6').symlink_to(library)
        self.assertEqual(self.status(), 'logout')

    def test_old_desktop_entry_is_repaired_before_first_drag(self):
        entry = self.root / 'applications/org.twindesk.capture.desktop'
        entry.parent.mkdir()
        key = 'X-KDE-Wayland-Interfaces'
        protocol = 'zkde_screencast_unstable_v1'
        entry.write_text(f'{key}={protocol};\n')
        source = self.root / 'mounted-helper'
        source.write_bytes(b'capture')
        with patch.object(capture_path.subprocess, 'run', side_effect=[
                Mock(returncode=1), Mock(returncode=0)]) as probe, patch.object(capture_path.time, 'sleep'):
            binary = capture_path.register_capture(source, self.root)
        values = dict(line.split('=', 1) for line in entry.read_text().splitlines() if '=' in line)
        self.assertEqual(values[key].split(','), [protocol])
        self.assertEqual(values['Exec'], f'"{binary}"')
        self.assertEqual(probe.call_count, 2)
        self.assertEqual(probe.call_args.args[0], [str(binary), '--check'])

    def test_permanent_capture_failure_is_reported(self):
        failure = Mock(returncode=127, stderr='missing library')
        with patch.object(capture_path.subprocess, 'run', return_value=failure) as probe:
            with self.assertRaisesRegex(RuntimeError, 'missing library'):
                capture_path.wait_for_capture(self.root / 'helper')
        probe.assert_called_once()

    def test_refuse_symlinked_store(self):
        (self.directory / '.twindesk').symlink_to(self.root)
        with self.assertRaisesRegex(RuntimeError, 'Unsafe'):
            self.stage(self.data)
        self.assertFalse((self.root / self.key).exists())


if __name__ == '__main__':
    unittest.main()
