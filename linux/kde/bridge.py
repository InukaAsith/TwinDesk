# SPDX-License-Identifier: GPL-3.0-only
"""Temporary KWin script, as in fm.js. One outstanding Next call, answered on demand."""
from collections import deque
from capture_path import capture_path
import json
import os
from pathlib import Path
import signal
import tempfile
from gi.repository import Gio, GLib, GLibUnix

KWIN = 'org.kde.KWin'
SCRIPTING = 'org.kde.kwin.Scripting'
XML = """<node><interface name="org.twindesk.Moves">
<method name="Event"><arg type="s" direction="in"/></method>
<method name="Next"><arg type="s" direction="out"/></method>
</interface></node>"""


class Bridge:
    def __init__(self):
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        self.loop = GLib.MainLoop()
        self.queue = deque()
        self.waiter = None
        self.stopping = False
        self.owner = self.bus.call_sync(
            'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
            'GetNameOwner', GLib.Variant('(s)', (KWIN,)), None, 0, 1500, None).unpack()[0]
        self.bus.register_object('/', Gio.DBusNodeInfo.new_for_xml(XML).interfaces[0],
                                 self.request, None, None)

    def request(self, conn, sender, path, iface, method, params, inv):
        if sender != self.owner:
            inv.return_dbus_error('org.freedesktop.DBus.Error.AccessDenied', 'KWin only')
        elif method == 'Event':
            value = params.unpack()[0]
            inv.return_value(None)
            if json.loads(value)['event'] == 'stopped':
                self.loop.quit()
            elif not self.stopping:
                print(value, flush=True)
        else:
            self.waiter = inv
            self.flush()

    def flush(self):
        if self.waiter and self.queue:
            self.waiter.return_value(GLib.Variant('(s)', (self.queue.popleft(),)))
            self.waiter = None

    def stop(self, *_):
        if not self.stopping:
            self.stopping = True
            self.queue.clear()
            self.queue.append('{"cmd":"stop"}')
            self.flush()
            GLib.timeout_add(900, self.loop.quit)
        return False

    def read(self, channel, condition):
        line = channel.readline()
        if not line or self.stopping:
            return self.stop()
        self.queue.append(line.strip())
        self.flush()
        return True

    def heartbeat(self):
        if self.waiter:
            self.queue.append('{}')
            self.flush()
        return True

    def load_input(self, remove=False):
        def call(iface, method, args):
            return self.bus.call_sync(self.owner, '/Plugins', iface, method, args,
                                      None, 0, 2000, None).unpack()
        iface = 'org.kde.KWin.Plugins'
        plugin = 'twindeskinput'
        loaded, = call('org.freedesktop.DBus.Properties', 'Get', GLib.Variant('(ss)', (iface, 'LoadedPlugins')))
        # KWin outlives TwinDesk. Resolve the versioned plugin link again before
        # the new bridge claims any windows, including on the first upgrade.
        args = GLib.Variant('(s)', (plugin,))
        if plugin in loaded:
            call(iface, 'UnloadPlugin', args)
            remaining, = call('org.freedesktop.DBus.Properties', 'Get', GLib.Variant('(ss)', (iface, 'LoadedPlugins')))
            if plugin in remaining:
                raise RuntimeError('KWin did not unload the input plugin')
        if remove:
            return
        ok, = call(iface, 'LoadPlugin', args)
        if not ok:
            raise RuntimeError('Install the TwinDesk input plugin built for your running KWin version')

        xml, = self.bus.call_sync(self.owner, '/TwinDeskInput', 'org.freedesktop.DBus.Introspectable',
                                  'Introspect', None, None, 0, 2000, None).unpack()
        if 'org.twindesk.Input' not in xml:
            raise RuntimeError('KWin input interface unavailable')

    def run(self):
        binary = capture_path(self.bus, self.owner)
        print(json.dumps({'event': 'backend', 'binary': str(binary)}), flush=True)
        self.load_input()
        def call(method, args):
            return self.bus.call_sync(self.owner, '/Scripting', SCRIPTING, method, args,
                                      None, 0, 2000, None)
        code = Path(__file__).with_name('kwin.js').read_text()
        name = 'twindesk-move-' + str(os.getpid())
        with tempfile.NamedTemporaryFile(mode='w', suffix='.js') as js:
            js.write(code.replace('@BUS@', self.bus.get_unique_name()))
            js.flush()
            sid, = call('loadScript', GLib.Variant('(ss)', (js.name, name))).unpack()
            if sid < 0:
                raise RuntimeError('KWin refused the script')
            try:
                self.bus.call_sync(self.owner, '/Scripting/Script%d' % sid,
                                   'org.kde.kwin.Script', 'run', None, None, 0, 2000, None)
                GLib.io_add_watch(GLib.IOChannel.unix_new(0), GLib.PRIORITY_DEFAULT,
                                  GLib.IO_IN | GLib.IO_HUP | GLib.IO_ERR, self.read)
                GLibUnix.signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, self.stop)
                GLib.timeout_add_seconds(5, self.heartbeat)
                Gio.bus_watch_name_on_connection(self.bus, self.owner, Gio.BusNameWatcherFlags.NONE,
                                                 None, lambda *_: self.loop.quit())
                self.loop.run()
            finally:
                call('unloadScript', GLib.Variant('(s)', (name,)))


if __name__ == '__main__':
    Bridge().run()
