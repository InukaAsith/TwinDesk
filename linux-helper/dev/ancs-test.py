#!/usr/bin/env python3
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# ancs.c against a pretend BlueZ and iPhone, on a bus of its own (no Bluetooth needed):
#   dev/ancs-test.py          builds dev/ancs-stub.c with ble.c and ancs.c, then runs every case
# Needs gcc, libglib2.0-dev, dbus-daemon and python3-dbus. It shows that the helper asks BlueZ for the right things
# in the right order, not that a real iPhone agrees. $ANCS_BIN: a stub built already.
import base64, json, os, queue, subprocess, sys, tempfile, threading, time
import dbus, dbus.lowlevel, dbus.mainloop.glib, dbus.service
from gi.repository import GLib

HERE = os.path.dirname(os.path.abspath(__file__))
PROPS, OM = 'org.freedesktop.DBus.Properties', 'org.freedesktop.DBus.ObjectManager'
HCI = '/org/bluez/hci0'
ANCS = '7905f431-b5ce-4e99-a40f-4b1e122d00d0'
PHONE = 'b7f30006-2c4e-4d1a-9a57-3e8c2f6d0a91'
NS, CP, DS = '9fbf120d-6301-42d9-8c58-25e699a21dbd', '69d1d8f3-45e1-49a8-9821-9bbdfdaad9d9', '22eac6e9-24d6-4bb5-be44-b36ace7c7bfb'
KEY = '0123456789abcdef'

if 'DBUS_SYSTEM_BUS_ADDRESS' not in os.environ:
    d = subprocess.Popen(['dbus-daemon', '--session', '--print-address', '--nofork'], stdout=subprocess.PIPE, text=True)
    os.environ['DBUS_SYSTEM_BUS_ADDRESS'] = d.stdout.readline().strip()
    try: sys.exit(subprocess.call([sys.executable, *sys.argv]))
    finally: d.kill()

dbus.mainloop.glib.DBusGMainLoop(set_as_default=True)
dbus.mainloop.glib.threads_init()
bus = dbus.SystemBus()
name = dbus.service.BusName('org.bluez', bus)
objs, log = {}, []  # path -> Obj; what the helper asked for
agent = {}


class Err(dbus.DBusException):
    def __init__(self, n, t=''): super().__init__(t or n); self._dbus_error_name = 'org.bluez.Error.' + n


class Obj(dbus.service.Object):
    def __init__(self, path, ifaces):
        super().__init__(bus, path); self.p, self.i = path, ifaces; objs[path] = self
        root.InterfacesAdded(path, ifaces)
    @dbus.service.method(PROPS, 'ss', 'v')
    def Get(self, i, n):
        if n not in self.i.get(i, {}): raise Err('InvalidArgs')
        return self.i[i][n]
    @dbus.service.method(PROPS, 's', 'a{sv}')
    def GetAll(self, i): return self.i.get(i, {})
    @dbus.service.method(PROPS, 'ssv', '')
    def Set(self, i, n, v): log.append((n, v)); self.put(i, n, v)
    @dbus.service.signal(PROPS, 'sa{sv}as')
    def PropertiesChanged(self, i, c, inv): pass
    def put(self, i, n, v): self.i[i][n] = v; self.PropertiesChanged(i, {n: v}, [])
    # Adapter
    @dbus.service.method('org.bluez.Adapter1', 'a{sv}', '')
    def SetDiscoveryFilter(self, f): log.append(('filter', list(map(str, f['UUIDs']))))
    @dbus.service.method('org.bluez.Adapter1')
    def StartDiscovery(self): log.append('StartDiscovery')
    @dbus.service.method('org.bluez.Adapter1')
    def StopDiscovery(self): log.append('StopDiscovery')
    # Advertising: reads the object back before it answers, as BlueZ does
    @dbus.service.method('org.bluez.LEAdvertisingManager1', 'oa{sv}', '', sender_keyword='s', async_callbacks=('ok', 'no'))
    def RegisterAdvertisement(self, path, o, s, ok, no):
        def got(props): log.append(('advert', {str(k): v for k, v in props.items()})); ok()
        bus.call_async(s, path, PROPS, 'GetAll', 's', ('org.bluez.LEAdvertisement1',), got, no)
    @dbus.service.method('org.bluez.LEAdvertisingManager1', 'o', '')
    def UnregisterAdvertisement(self, path): log.append('advert off')
    # Agents
    @dbus.service.method('org.bluez.AgentManager1', 'os', '', sender_keyword='s')
    def RegisterAgent(self, p, c, s): log.append(('agent', str(c))); agent.update(at=(s, p))
    @dbus.service.method('org.bluez.AgentManager1', 'o', '')
    def RequestDefaultAgent(self, p): log.append('default agent')
    @dbus.service.method('org.bluez.AgentManager1', 'o', '')
    def UnregisterAgent(self, p): log.append('agent off'); agent.clear()
    # A device
    @dbus.service.method('org.bluez.Device1', async_callbacks=('ok', 'no'))
    def Pair(self, ok, no):
        log.append('Pair')
        if agent.get('decline'): return no(Err('AuthenticationFailed'))
        def yes(*a):
            self.put('org.bluez.Device1', 'Paired', True)
            self.put('org.bluez.Device1', 'Address', 'A1:B2:C3:D4:E5:F6')  # its own, once it's paired
            ok()
        bus.call_async(*agent['at'], 'org.bluez.Agent1', 'RequestConfirmation', 'ou', (self.p, 12345), yes, lambda e: no(Err('AuthenticationRejected')))
    @dbus.service.method('org.bluez.Device1')
    def CancelPairing(self): log.append('CancelPairing')
    # A characteristic
    @dbus.service.method('org.bluez.GattCharacteristic1')
    def StartNotify(self): log.append('notify ' + self.i['org.bluez.GattCharacteristic1']['UUID'][:8])
    @dbus.service.method('org.bluez.GattCharacteristic1')
    def StopNotify(self): pass
    @dbus.service.method('org.bluez.GattCharacteristic1', 'a{sv}', 'ay')
    def ReadValue(self, o):
        if state['dead']: raise Err('Failed', 'Not connected')
        return dbus.ByteArray(b'iPhone')
    @dbus.service.method('org.bluez.GattCharacteristic1', 'aya{sv}', '', byte_arrays=True)
    def WriteValue(self, v, o): log.append(('write', self.i['org.bluez.GattCharacteristic1']['UUID'][:8], bytes(v)))


class Root(dbus.service.Object):
    @dbus.service.method(OM, '', 'a{oa{sa{sv}}}')
    def GetManagedObjects(self): return {p: o.i for p, o in objs.items()}
    @dbus.service.signal(OM, 'oa{sa{sv}}')
    def InterfacesAdded(self, p, i): pass


state = {'dead': False}
root = Root(bus, '/')
Obj('/org/bluez', {'org.bluez.AgentManager1': {'x': 1}})
hci = Obj(HCI, {'org.bluez.Adapter1': {'Powered': True, 'Pairable': False, 'Discoverable': False}, 'org.bluez.LEAdvertisingManager1': {'ActiveInstances': dbus.Byte(0)}})


def device(mac, **p):
    d = {'Address': mac, 'AddressType': 'public', 'Alias': 'iPhone', 'Icon': 'phone', 'Paired': False, 'Connected': False, 'ServicesResolved': False, 'UUIDs': dbus.Array([], 's')}
    return Obj(HCI + '/dev_' + mac.replace(':', '_'), {'org.bluez.Device1': {**d, **p}})


loop = GLib.MainLoop()
threading.Thread(target=loop.run, daemon=True).start()
def on_bus(f):  # everything on the bus happens on its loop
    q = queue.Queue()
    def go():
        try: q.put((f(), None))
        except Exception as e: q.put((None, e))
    GLib.idle_add(go); r, e = q.get(timeout=10)
    if e: raise e
    return r
def ask(method, sig, *args):  # BlueZ asks the agent: True taken, False refused
    q = queue.Queue()
    on_bus(lambda: bus.call_async(*agent['at'], 'org.bluez.Agent1', method, sig, args, lambda *a: q.put(True), lambda e: q.put(False)))
    return q.get(timeout=5)


exe = os.environ.get('ANCS_BIN')
if not exe:
    exe = os.path.join(tempfile.mkdtemp(), 'stub')
    glib = subprocess.check_output(['pkg-config', '--cflags', '--libs', 'gio-2.0'], text=True).split()
    subprocess.check_call(['gcc', '-g', '-Wall', '-Wextra', '-std=gnu11', '-DHAVE_BLE', '-I', HERE + '/../src', HERE + '/ancs-stub.c', *[HERE + f'/../src/{f}.c' for f in ('ble', 'ancs', 'json')],
                           '-Wl,--wrap=ble_phone_info', '-o', exe, *glib, '-pthread'])
h = subprocess.Popen([exe], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1)
events = queue.Queue()
threading.Thread(target=lambda: [events.put(json.loads(l)) for l in h.stdout], daemon=True).start()
def send(cmd, **k): h.stdin.write(json.dumps({'cmd': cmd, **k}, separators=(',', ':')) + '\n')
def want(ev, t=8, **k):
    end = time.time() + t
    while time.time() < end:
        try: e = events.get(timeout=max(0.01, end - time.time()))
        except queue.Empty: break
        if e.get('event') == ev and all(e.get(a) == b for a, b in k.items()): return e
        if e.get('event') == ev and ev == 'ancs.bond' and e['state'] in ('failed', 'done'): raise AssertionError(e)
    raise AssertionError(f'no {ev} {k}; asked: {log}')
def soon(f, t=5):
    end = time.time() + t
    while time.time() < end:
        if on_bus(f): return
        time.sleep(0.05)
    raise AssertionError(f'never: {log}')
def adapter(k): return bool(hci.i['org.bluez.Adapter1'][k])
def case(n): print('·', n, flush=True); log.clear()


case('what the adapter can do, and which paired devices are iPhones')
send('ancsCaps'); e = want('ancs.caps'); assert e['radio'] and e['le'] and e['central'] and e['selfBond'], e
on_bus(lambda: device('11:11:11:11:11:11', Paired=True, Icon='audio-headphones', Modalias='bluetooth:v004Cp2014', Alias='AirPods'))
on_bus(lambda: device('22:22:22:22:22:22', Paired=True, Alias='Pixel', Modalias='bluetooth:v00E0p1200'))
on_bus(lambda: device('33:33:33:33:33:33', Paired=True, Alias='My "phone"', Modalias='bluetooth:v004Cp7809', Connected=True))
send('ancsFind'); e = want('ancs.found'); assert e['devices'] == [{'addr': '333333333333', 'name': 'My "phone"', 'bond': True, 'on': True}], e

case('without the app: paired from the iPhone, a stranger refused, the adapter as it was after')
send('ancsBond', key='', watch=True); want('ancs.bond', state='looking')
ad = next(x[1] for x in log if x[0] == 'advert')
assert bytes(ad['ManufacturerData'][0xffff]) == b'\x50\xb0\x13\xf0' and bytes(ad['ServiceData']['9999']) == b'\x9e\x85\x39\x96', ad
assert ('agent', 'DisplayYesNo') in log and 'default agent' in log and adapter('Pairable') and adapter('Discoverable')
kb = on_bus(lambda: device('44:44:44:44:44:44', Icon='input-keyboard'))
assert not ask('RequestConfirmation', 'ou', kb.p, 1), 'a keyboard'
ip = on_bus(lambda: device('55:55:55:55:55:55', Connected=True))
assert not ask('RequestAuthorization', 'o', ip.p), 'no number, no pairing'
assert ask('RequestConfirmation', 'ou', ip.p, 4321); want('ancs.bond', state='pairing', pin='004321', name='iPhone')
other = on_bus(lambda: device('66:66:66:66:66:66'))
assert not ask('RequestConfirmation', 'ou', other.p, 2), 'a second phone'
assert not ask('AuthorizeService', 'os', ip.p, '0000110d-0000-1000-8000-00805f9b34fb'), 'its sound stays on the iPhone'
assert ask('AuthorizeService', 'os', ip.p, '00001132-0000-1000-8000-00805f9b34fb'), 'messages'
on_bus(lambda: ip.put('org.bluez.Device1', 'Paired', True))
want('ancs.bond', state='done', addr='555555555555')
soon(lambda: 'agent off' in log and 'advert off' in log and not adapter('Pairable') and not adapter('Discoverable'))
assert ('Trusted', True) in log and 'Pair' not in log

case('without the app: closed again, nothing left behind')
send('ancsBond', key='', watch=True); want('ancs.bond', state='looking'); send('ancsBondStop')
soon(lambda: 'agent off' in log and 'advert off' in log and not adapter('Pairable') and not adapter('Discoverable'))

case('with the app: the one with our key, not another')
os_info = lambda key: json.dumps({'name': 'Test phone', 'bond': key})
open(os.environ.get('ANCS_INFO', '/tmp/ancs-info'), 'w').write(os_info('ffffffffffffffff'))
send('ancsBond', key=KEY, watch=False); want('ancs.bond', state='looking')
assert ('filter', [PHONE]) in log and 'default agent' not in log and not adapter('Pairable')
app = on_bus(lambda: device('7A:77:77:77:77:77', AddressType='random', Icon='', Alias='7A-77', RSSI=dbus.Int16(-40), UUIDs=dbus.Array([PHONE], 's')))
time.sleep(1); assert 'Pair' not in log, "somebody else's iPhone"
open(os.environ.get('ANCS_INFO', '/tmp/ancs-info'), 'w').write(os_info(KEY))
time.sleep(4); on_bus(lambda: app.put('org.bluez.Device1', 'RSSI', dbus.Int16(-41)))
want('ancs.bond', state='pairing', pin='012345', name='Test phone')
want('ancs.bond', state='done', addr='a1b2c3d4e5f6', name='Test phone')
assert log.index('StopDiscovery') < log.index('Pair'), log
ctrl = on_bus(lambda: Obj(app.p + '/service0001/char0002', {'org.bluez.GattCharacteristic1': {'UUID': 'b7f30003-2c4e-4d1a-9a57-3e8c2f6d0a91'}}))
soon(lambda: ('write', 'b7f30003', b'{"op":"bonded","k":"%s"}' % KEY.encode()) in log)

case('with the app: declined on the iPhone')
on_bus(lambda: app.put('org.bluez.Device1', 'Paired', False))
send('ancsBond', key=KEY, watch=False); want('ancs.bond', state='looking'); on_bus(lambda: agent.update(decline=True))
on_bus(lambda: app.put('org.bluez.Device1', 'RSSI', dbus.Int16(-42)))
want('ancs.bond', state='failed', why='declined'); soon(lambda: 'agent off' in log)

case('its switches: asked for by hand, on the air until its time is over')
send('ancsAsk'); soon(lambda: any(x[0] == 'advert' and list(x[1].get('SolicitUUIDs', [])) == [ANCS] for x in log))
send('ancsStop'); time.sleep(.5); assert 'advert off' not in log, log
send('ancsBond', key='', watch=True); want('ancs.bond', state='looking'); assert 'advert off' in log, 'never while it pairs'
send('ancsBondStop'); soon(lambda: 'agent off' in log)

case('the link: asks, the iPhone connects, notifications both ways, the link goes')
send('ancsStart', addr='555555555555', notif=True, call=True, media=False, battery=True)
soon(lambda: any(x[0] == 'advert' for x in log))
ad = next(x[1] for x in log if x[0] == 'advert'); assert list(ad['SolicitUUIDs']) == [ANCS] and ad['MinInterval'] == 20, ad
state['dead'] = True
def chars():
    ip.i['org.bluez.Battery1'] = {'Percentage': dbus.Byte(80)}
    for i, u in enumerate((NS, CP, DS, '00002a00-0000-1000-8000-00805f9b34fb')): Obj(f'{ip.p}/service0010/char{i:04}', {'org.bluez.GattCharacteristic1': {'UUID': u}})
    ip.put('org.bluez.Device1', 'ServicesResolved', True)
on_bus(chars); time.sleep(1); assert not any(str(x).startswith('notify') for x in log), 'a kept service is not a link'
state['dead'] = False
want('ancs.ready', addr='555555555555'); e = want('ancs.data', uuid='00002a19-0000-1000-8000-00805f9b34fb'); assert base64.b64decode(e['data']) == b'\x50'
assert [x for x in log if str(x).startswith('notify')] == ['notify 22eac6e9', 'notify 9fbf120d'], log
soon(lambda: 'advert off' in log)
on_bus(lambda: objs[ip.p + '/service0010/char0000'].put('org.bluez.GattCharacteristic1', 'Value', dbus.ByteArray(b'\0\1\2\3\4\5\6\7')))
e = want('ancs.data', uuid=NS); assert base64.b64decode(e['data']) == bytes(range(8))
send('ancsWrite', uuid=CP, data=base64.b64encode(b'\x00hi').decode()); soon(lambda: ('write', '69d1d8f3', b'\x00hi') in log)
on_bus(lambda: ip.put('org.bluez.Device1', 'ServicesResolved', False)); want('ancs.closed')

case('Bluetooth off, and leaving in the middle of a pairing')
on_bus(lambda: hci.put('org.bluez.Adapter1', 'Powered', False))
send('ancsCaps'); assert not want('ancs.caps')['radio']
send('ancsBond', key='', watch=True); want('ancs.bond', state='failed', why='radio')
on_bus(lambda: hci.put('org.bluez.Adapter1', 'Powered', True))
send('ancsBond', key='', watch=True); want('ancs.bond', state='looking')
h.stdin.close(); assert h.wait(timeout=5) == 0; soon(lambda: not adapter('Pairable') and not adapter('Discoverable'))
print('ancs: ok')
