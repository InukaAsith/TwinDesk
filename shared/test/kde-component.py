# SPDX-License-Identifier: GPL-3.0-only
"""No system writes, desktop input, system bus or administrator access."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'linux/kde'))
import component
import capture_path
import plugin_store as store


def accept():
    pass


def reject():
    raise RuntimeError('verification failed')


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
