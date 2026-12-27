#!/usr/bin/env python3
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# An iPhone's messages in pbap.c (mapList, mapSend) against a pretend obexd, on a bus of its own:
#   gcc -DHAVE_BLE -Isrc dev/map-stub.c src/pbap.c src/json.c $(pkg-config --cflags --libs gio-2.0) -o map; MAP_BIN=./map dev/map-test.py
# Needs dbus-daemon and python3-dbus. It shows that obexd is asked for the right things, not that a real iPhone agrees.
import base64, json, os, stat, subprocess, sys, tempfile, threading
import dbus, dbus.mainloop.glib, dbus.service
from gi.repository import GLib

if 'MAP_TEST' not in os.environ:
    d = subprocess.Popen(['dbus-daemon', '--session', '--print-address', '--nofork'], stdout=subprocess.PIPE, text=True)
    with tempfile.TemporaryDirectory() as run:
        env = dict(os.environ, MAP_TEST='1', XDG_RUNTIME_DIR=run, DBUS_SESSION_BUS_ADDRESS=d.stdout.readline().strip())
        try: sys.exit(subprocess.call([sys.executable, *sys.argv], env=env))
        finally: d.kill()

dbus.mainloop.glib.DBusGMainLoop(set_as_default=True)
dbus.mainloop.glib.threads_init()
bus = dbus.SessionBus()
O, S, T = 'org.bluez.obex', '/org/bluez/obex/client/session0', '/org/bluez/obex/client/session0/transfer1'
PROPS = 'org.freedesktop.DBus.Properties'
log, how = [], {}


class Err(dbus.DBusException):
    def __init__(self, t): super().__init__(t); self._dbus_error_name = 'org.bluez.obex.Error.Failed'


class Transfer(dbus.service.Object):
    @dbus.service.signal(PROPS, 'sa{sv}as')
    def PropertiesChanged(self, i, c, inv): pass


class Session(dbus.service.Object):
    @dbus.service.method(PROPS, 's', 'a{sv}')
    def GetAll(self, i):
        if how.get('gone'): raise Err('no such session')
        return {'Target': 'x'}
    @dbus.service.method(O + '.MessageAccess1', 's')
    def SetFolder(self, f): log.append(('folder', str(f)))
    @dbus.service.method(O + '.MessageAccess1', 'sa{sv}', 'a{oa{sv}}')
    def ListMessages(self, f, o):
        log.append(('list', str(f), int(o['MaxCount']), o['MaxCount'].__class__.__name__))
        if how.get('here') and f: raise Err('Internal Server Error')
        return {dbus.ObjectPath(S + '/message1'): {'Sender': 'Amma', 'SenderAddress': '+94771234567', 'Subject': 'On my "way" 👍\n', 'Timestamp': '20261227T100000', 'Read': True}, dbus.ObjectPath(S + '/message2'): {'Subject': 'x'}}
    @dbus.service.method(O + '.MessageAccess1', 'ssa{sv}', 'oa{sv}')
    def PushMessage(self, f, to, o):
        log.append(('push', open(f, 'rb').read(), str(to), dict(o), stat.S_IMODE(os.stat(os.path.dirname(f)).st_mode)))
        if how.get('no'): raise Err('Forbidden')
        GLib.timeout_add(50, lambda: transfer.PropertiesChanged(O + '.Transfer1', {'Status': how.get('end', 'complete')}, []))
        return dbus.ObjectPath(T), {'Status': 'queued'}


class Client(dbus.service.Object):
    @dbus.service.method(O + '.Client1', 'sa{sv}', 'o')
    def CreateSession(self, mac, o):
        log.append(('session', str(mac), str(o['Target'])))
        if how.get('refuse'): raise Err('OBEX Connect failed with 0x43')
        return dbus.ObjectPath(S)
    @dbus.service.method(O + '.Client1', 'o')
    def RemoveSession(self, p): log.append('removed')


name = dbus.service.BusName(O, bus)
client, session, transfer = Client(bus, '/org/bluez/obex'), Session(bus, S), Transfer(bus, T)
loop = GLib.MainLoop()
threading.Thread(target=loop.run, daemon=True).start()
p = subprocess.Popen([os.environ['MAP_BIN']], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
n = 0


def ask(cmd, msg=None, **h):
    global n
    n += 1; how.clear(); how.update(h); log.clear()
    p.stdin.write(json.dumps({'cmd': cmd, 'id': n, 'n': n, 'name': 'iPhone', 'addr': 'a1b2c3d4e5f6', **({'msg': base64.b64encode(msg).decode()} if msg is not None else {})}, separators=(',', ':')) + '\n')
    p.stdin.flush()
    r = json.loads(p.stdout.readline())
    assert r.pop('n') == n
    assert not [f for f in os.listdir(os.environ['XDG_RUNTIME_DIR']) if 'twindesk' in f], 'the file is gone'
    return r


threading.Timer(60, lambda: (print('timeout'), os._exit(1))).start()
r = ask('mapList')
assert r == {'event': 'map.list', 'items': [{'who': 'Amma', 'from': '+94771234567', 'text': 'On my "way" 👍\n', 'at': '20261227T100000'}, {'who': '', 'from': '', 'text': 'x', 'at': ''}]}, r
assert log == [('session', 'A1:B2:C3:D4:E5:F6', 'map'), ('folder', 'telecom/msg'), ('list', 'inbox', 60, 'UInt16'), 'removed'], log
r = ask('mapList', here=True)
assert r['event'] == 'map.list' and log[2:6] == [('list', 'inbox', 60, 'UInt16'), ('folder', 'inbox'), ('list', '', 60, 'UInt16'), 'removed'], (r, log)
assert ask('mapList', refuse=True) == {'event': 'map.failed', 'maybe': False, 'why': 'refused'}
msg = ('BEGIN:BMSG\r\n' + 'හරි 👍 ' * 900).encode()
assert ask('mapSend', msg) == {'event': 'map.sent'}
assert log == [('session', 'A1:B2:C3:D4:E5:F6', 'map'), ('folder', 'telecom/msg'), ('push', msg, 'telecom/msg/outbox', {'Charset': 'utf8'}, 0o700), 'removed'], log
assert ask('mapSend', msg, no=True) == {'event': 'map.failed', 'maybe': False, 'why': 'refused'}
assert ask('mapSend', msg, end='error') == {'event': 'map.failed', 'maybe': False, 'why': 'refused'}
assert ask('mapSend', msg, end='error', gone=True) == {'event': 'map.failed', 'maybe': True, 'why': 'away'}
assert ask('mapSend', b'') == {'event': 'map.failed', 'maybe': False, 'why': 'empty'} and not log
p.stdin.close(); p.wait(5)
print('map: ok', flush=True)
os._exit(0)
