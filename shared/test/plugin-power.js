// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Power plugin (shared/plugins/power) and what it stands on: the power service (shared/plugin-power.js),
// a plugin's own messages (manifest messages, ctx.wire), settings taken from settings.json (migrate),
// buttons on devices in Overview (ctx.devices.actions), the network and shell services.
// Keep the display awake (#240), Lock together (#322) and Wake-on-LAN, as General and Overview had them.
// Run with: node shared/test/plugin-power.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const M = require('../plugin-model.js');
const { PluginHost } = require('../plugin-host.js');
const dgram = require('dgram');
const { powerService, escapePath, SAME_MS } = require('../plugin-power.js');
const { networkService, broadcastOf } = require('../plugin-network.js');
const { shellService } = require('../plugin-shell.js');
const Wake = require('../plugins/power/wake.js');
const { QUIET_MS } = require('../plugins/power/main.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-power-'));
const BUNDLED = path.join(tmp, 'bundled');
fs.mkdirSync(BUNDLED);
fs.cpSync(path.join(__dirname, '..', 'plugins', 'power'), path.join(BUNDLED, 'power'), { recursive: true });
const tick = () => new Promise((r) => setTimeout(r, 5));
const quiet = () => {};

// ---- the power service ----

function serviceTest() {
  const calls = [];
  let n = 0;
  const pm = new EventEmitter();
  const el = { powerSaveBlocker: { start: (k) => (calls.push(['start', k]), ++n), stop: (id) => calls.push(['stop', id]) }, powerMonitor: pm };
  let t = 1e6;
  const pw = powerService({ platform: 'mac', electron: el, log: quiet, now: () => t, lockNow: () => 'locked' });

  // Held while any holder wants it.
  pw.awake('a', true); pw.awake('b', true); pw.awake('a', false);
  assert.strictEqual(pw.awakeOn, true);
  pw.awake('b', false);
  assert.deepStrictEqual(calls, [['start', 'prevent-display-sleep'], ['stop', 1]]);

  // One lock told twice: once; nothing watched before the first onLock().
  assert.strictEqual(pm.listenerCount('lock-screen'), 0);
  const heard = [];
  const off = pw.onLock((how) => heard.push(how));
  pm.emit('lock-screen'); pm.emit('lock-screen');
  t += SAME_MS + 1;
  pm.emit('lock-screen');
  assert.deepStrictEqual(heard, ['system', 'system']);
  off();
  t += SAME_MS + 1;
  pm.emit('lock-screen');
  assert.strictEqual(heard.length, 2, 'off: not told');

  // Linux: logind's LockedHint for this session.
  assert.strictEqual(escapePath('2'), '_32');
  assert.strictEqual(escapePath('c1'), 'c1');
  assert.strictEqual(escapePath('12'), '_312');
  const out = new EventEmitter();
  let args = null;
  let killed = false;
  const lx = powerService({ platform: 'linux', electron: { powerMonitor: new EventEmitter() }, log: quiet, env: { XDG_SESSION_ID: '2' }, now: () => (t += 10000),
    spawn: (cmd, a) => { args = [cmd, ...a]; const p = new EventEmitter(); p.stdout = out; p.kill = () => { killed = true; }; return p; } });
  const locks = [];
  lx.onLock((how) => locks.push(how));
  assert.deepStrictEqual(args, ['gdbus', 'monitor', '--system', '--dest', 'org.freedesktop.login1', '--object-path', '/org/freedesktop/login1/session/_32']);
  out.emit('data', "/org/freedesktop/login1/session/_32: org.freedesktop.DBus.Properties.PropertiesChanged ('org.freedesktop.login1.Session', {'LockedHint': <false>}, @as [])\n");
  assert.deepStrictEqual(locks, [], 'unlocked: nothing');
  out.emit('data', "/org/freedesktop/login1/session/_32: org.freedesktop.DBus.Properties.PropertiesChanged ('org.freedesktop.login1.Session', {'LockedHint': <tr");
  out.emit('data', "ue>}, @as [])\n");
  assert.deepStrictEqual(locks, ['logind'], 'locked, even across two reads');
  lx.stop();
  assert.ok(killed);
  return pw.lock().then((r) => assert.strictEqual(r, 'locked'));
}

// ---- the manifest ----

function manifestTest() {
  const raw = JSON.parse(fs.readFileSync(path.join(BUNDLED, 'power', 'twindesk-plugin.json'), 'utf8'));
  const r = M.manifest(raw, { bundled: true });
  assert.ok(r.ok, r.why);
  assert.deepStrictEqual(r.m.messages, ['lock', 'wol']);
  assert.ok(r.m.needs.includes('messages') && r.m.needs.includes('power'));
  assert.strictEqual(r.m.default, true, 'on by default, as General had it');
  assert.ok(M.fit(r.m, 'linux', '3.3.4').ok);
  // Added by hand: not allowed to speak TwinDesk's own messages, or to lock.
  const mine = M.manifest(raw, { bundled: false }).m;
  assert.strictEqual(M.fit(mine, 'linux', '3.3.4').ok, false);
  for (const bad of [['plugin'], ['Lock'], ['a'], [3]]) assert.strictEqual(M.manifest({ ...raw, messages: bad }).ok, false, JSON.stringify(bad));
}

// ---- two computers and a phone on a fake mesh ----

function fakeMesh() {
  const nodes = new Map();
  const node = (id, osName) => {
    const n = { id, os: osName, handlers: new Map(), peer: new Map(), connected: new Set(), seen: [] };
    nodes.set(id, n);
    n.hub = {
      bus: {
        on: (t, fn) => { if (!n.handlers.has(t)) n.handlers.set(t, []); n.handlers.get(t).push(fn); },
        onPeer: (e, fn) => { if (!n.peer.has(e)) n.peer.set(e, []); n.peer.get(e).push(fn); },
        send: (to, m) => {
          if (!n.connected.has(to)) return false;
          const json = JSON.stringify(m);
          setImmediate(() => { const dst = nodes.get(to); dst.seen.push(JSON.parse(json)); for (const fn of dst.handlers.get(m.t) || []) fn(JSON.parse(json), id); });
          return true;
        },
        connectedIds: () => [...n.connected],
      },
      peers: () => [...n.connected].map((x) => ({ id: x, name: x.toUpperCase(), os: nodes.get(x).os, connected: true })),
    };
    return n;
  };
  const connect = (a, b) => {
    a.connected.add(b.id); b.connected.add(a.id);
    for (const fn of a.peer.get('welcome') || []) fn(b.id);
    for (const fn of b.peer.get('welcome') || []) fn(a.id);
  };
  const cut = (a, b) => {
    a.connected.delete(b.id); b.connected.delete(a.id);
    for (const fn of a.peer.get('closed') || []) fn(b.id);
    for (const fn of b.peer.get('closed') || []) fn(a.id);
  };
  return { node, connect, cut };
}

// A fake power service: whether it's held, its lock listeners, and the locks it was asked for.
function fakePower() {
  const holders = new Set();
  const fns = new Set();
  const f = {
    locks: 0,
    get held() { return holders.size > 0; },
    awake: (who, on) => { if (on) holders.add(who); else holders.delete(who); },
    onLock: (fn) => { fns.add(fn); return () => fns.delete(fn); },
    lock: async () => { f.locks += 1; },
    fire: (how = 'system') => { for (const fn of fns) fn(how); },
  };
  return f;
}

// Magic packets, as they'd leave: [port, host, mac] (dgram stubbed for the whole test).
const packets = [];
dgram.createSocket = () => {
  const sock = new EventEmitter();
  sock.bind = (fn) => setImmediate(fn);
  sock.setBroadcast = () => {};
  sock.send = (buf, port, host, cb) => { packets.push([port, host, buf.subarray(6, 12).toString('hex')]); setImmediate(cb); };
  sock.close = () => {};
  return sock;
};

function host(name, legacy, { system = 'linux', macs = ['aa:bb:cc:00:00:01'], shell } = {}) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  const power = fakePower();
  const network = { interfaces: () => [{ name: 'eth0', address: '192.168.1.5', netmask: '255.255.255.0', broadcast: '192.168.1.255', mac: macs[0] }], address: () => '192.168.1.5', macs: () => macs };
  shell = shell || { run: async () => '', admin: async () => '', ps: async () => '[]' };
  const h = new PluginHost({ system, version: '3.3.4', bundledDir: BUNDLED, dataDir: dir, services: { power, network, shell, name: () => name.toUpperCase(), legacy: () => legacy }, push: () => {}, log: quiet });
  h.power = power;
  return h;
}

async function pluginTest() {
  const net = fakeMesh();
  const a = net.node('a', 'linux'), b = net.node('b', 'win'), phone = net.node('p', 'android'), old = net.node('o', 'mac');
  // A had Always and Lock together on in General; B had the defaults with Lock together on.
  const A = host('a', { app: { keepAwake: true, keepAwakeAlways: true, lockTogether: true } });
  const B = host('b', { app: { keepAwake: true, lockTogether: true } });
  A.start(); A.attach({ hub: a.hub });
  B.start(); B.attach({ hub: b.hub });
  await tick();
  const view = (h) => h.view().list.find((p) => p.id === 'power');
  assert.ok(view(A).running, view(A).error || view(A).why);
  assert.strictEqual(view(A).bundled, true);
  assert.deepStrictEqual(view(A).values, { awake: 'always', lockTogether: true }, 'settings taken from settings.json');
  assert.deepStrictEqual(view(B).values, { awake: 'connected', lockTogether: true });
  const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'a', 'plugins.json'), 'utf8'));
  assert.deepStrictEqual(saved.settings.power, { awake: 'always', lockTogether: true });

  // Keep the display awake: Always holds it with nothing connected; While connected, only with a computer.
  assert.strictEqual(A.power.held, true);
  assert.strictEqual(B.power.held, false);
  net.connect(b, phone);
  assert.strictEqual(B.power.held, false, 'a phone isn’t a computer');
  net.connect(a, b);
  assert.strictEqual(B.power.held, true);

  // Lock together: A locks, B hears lock.now (the same message as before) and locks.
  A.power.fire();
  await tick();
  assert.strictEqual(B.power.locks, 1);
  assert.deepStrictEqual(phone.seen.filter((m) => m.t === 'lock.now'), [], 'not to phones');
  // B's own lock event that follows is that lock: not passed back.
  B.power.fire();
  await tick();
  assert.strictEqual(A.power.locks, 0, 'no loop');

  // A TwinDesk without plugins gets the plain message too.
  net.connect(a, old);
  A.power.fire('later');
  await tick();
  assert.deepStrictEqual(old.seen.filter((m) => m.t === 'lock.now'), [{ t: 'lock.now' }]);
  assert.strictEqual(B.power.locks, 2, 'and B, as before');
  // And its lock.now locks A.
  old.hub.bus.send('a', { t: 'lock.now' });
  await tick();
  assert.strictEqual(A.power.locks, 1);
  // A phone's lock.now doesn't.
  phone.hub.bus.send('b', { t: 'lock.now' });
  await tick();
  assert.strictEqual(B.power.locks, 2, 'not from a phone');

  // Off here: told, but doesn't lock.
  B.act({ do: 'setting', id: 'power', key: 'lockTogether', value: false });
  old.connected.add('b'); b.connected.add('o');
  old.hub.bus.send('b', { t: 'lock.now' });
  await tick();
  assert.strictEqual(B.power.locks, 2);

  // While connected: let go when the computer goes; Off: never.
  net.cut(a, b);
  assert.strictEqual(B.power.held, true, 'still connected to the old Mac');
  b.connected.delete('o'); old.connected.delete('b');
  for (const fn of b.peer.get('closed') || []) fn('o');
  assert.strictEqual(B.power.held, false);
  A.act({ do: 'setting', id: 'power', key: 'awake', value: 'off' });
  assert.strictEqual(A.power.held, false);
  A.act({ do: 'setting', id: 'power', key: 'awake', value: 'always' });
  assert.strictEqual(A.power.held, true);

  // Switched off: the display is let go and locks aren't heard.
  A.act({ do: 'set', id: 'power', on: false });
  assert.strictEqual(A.power.held, false);
  A.power.fire();
  await tick();
  assert.deepStrictEqual(old.seen.filter((m) => m.t === 'lock.now').length, 1);

  // Attached with a computer already connected (a main that starts its links first): told at once.
  const late = net.node('late', 'linux');
  net.connect(late, b);
  const L = host('late', { app: { keepAwake: true } });
  L.start();
  assert.strictEqual(L.power.held, false, 'not attached yet: no devices');
  L.attach({ hub: late.hub });
  assert.strictEqual(L.power.held, true, 'B is there: kept awake at once');
  await tick();
  assert.ok(b.seen.some((m) => m.t === 'wol.info'), 'and told how to wake it');
  L.stopAll();

  // Migrated once: settings.json isn't read again.
  const A2 = host('a', { app: { keepAwake: false, lockTogether: false } });
  A2.start();
  assert.deepStrictEqual(A2.view().list.find((p) => p.id === 'power').values, { awake: 'always', lockTogether: true });
  A2.stopAll();
  A.stopAll(); B.stopAll();
}

// ---- Wake-on-LAN ----

function networkTest() {
  assert.strictEqual(broadcastOf('192.168.1.5', '255.255.255.0'), '192.168.1.255');
  assert.strictEqual(broadcastOf('10.1.2.3', '255.255.0.0'), '10.1.255.255');
  const fakeOs = { networkInterfaces: () => ({
    lo: [{ family: 'IPv4', address: '127.0.0.1', netmask: '255.0.0.0', internal: true, mac: '00:00:00:00:00:00' }],
    wlan0: [{ family: 'IPv4', address: '10.0.0.7', netmask: '255.255.255.0', internal: false, mac: 'aa:aa:aa:aa:aa:aa' }],
    eth0: [{ family: 'IPv4', address: '192.168.1.5', netmask: '255.255.255.0', internal: false, mac: 'bb:bb:bb:bb:bb:bb' }, { family: 'IPv6', address: 'fe80::1', internal: false, mac: 'bb:bb:bb:bb:bb:bb' }],
  }) };
  const n = networkService({ os: fakeOs });
  assert.deepStrictEqual(n.interfaces().map((i) => i.name), ['wlan0', 'eth0'], 'IPv4, not internal');
  assert.strictEqual(n.address(), '192.168.1.5', 'wired first');
  assert.strictEqual(networkService({ os: fakeOs, address: () => '10.0.0.7' }).address(), '10.0.0.7', 'the one TwinDesk gives out');
  assert.deepStrictEqual(n.macs(), ['aa:aa:aa:aa:aa:aa', 'bb:bb:bb:bb:bb:bb']);
}

async function shellTest() {
  const calls = [];
  const execFile = (file, args, _o, cb) => { calls.push([file, ...args]); const fail = calls.length === 2; setImmediate(() => cb(fail ? Object.assign(new Error('x'), { code: 126 }) : null, 'out', '')); };
  const lx = shellService({ platform: 'linux', execFile });
  assert.strictEqual(await lx.admin('echo 1'), 'out');
  await assert.rejects(lx.admin('echo 2'), /cancelled/, 'pkexec declined');
  assert.deepStrictEqual(calls[0], ['pkexec', 'sh', '-c', 'echo 1']);
  const mc = shellService({ platform: 'mac', execFile: (file, args, _o, cb) => { calls.push([file, ...args]); cb(null, '', ''); } });
  await mc.admin('/usr/bin/pmset -a womp "1"');
  assert.deepStrictEqual(calls.at(-1), ['/usr/bin/osascript', '-e', 'do shell script "/usr/bin/pmset -a womp \\"1\\"" with administrator privileges']);
  const ps = { scriptAt: async (f, p) => `plain ${path.basename(f)} ${JSON.stringify(p)}`, scriptAtElevated: async () => { throw new Error('The operation was cancelled by the user'); } };
  const win = shellService({ platform: 'win', ps });
  assert.strictEqual(await win.ps('C:/x/wake-check.ps1', { A: 1 }), 'plain wake-check.ps1 {"A":1}');
  await assert.rejects(win.ps('C:/x/wake-set.ps1', {}, { admin: true }), /cancelled/);
  await assert.rejects(lx.ps('x.ps1'), /Windows/);
}

async function wakeTest() {
  const net = fakeMesh();
  const a = net.node('a', 'linux'), b = net.node('b', 'win'), old = net.node('o', 'mac');
  // A had learned how to wake the old Mac (settings.json, before the plugin).
  const A = host('wa', { app: {}, wake: { peers: { o: { name: 'Old Mac', os: 'mac', macs: ['AA:BB:CC:DD:EE:0F', 'bad'], address: '192.168.1.9', at: 5 } } } });
  const B = host('wb', { app: {} }, { macs: ['aa:bb:cc:00:00:02'] });
  A.start(); A.attach({ hub: a.hub });
  B.start(); B.attach({ hub: b.hub });
  await tick();
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'wa', 'plugin-data', 'power', 'wake.json'), 'utf8')).peers.o.macs, ['aa:bb:cc:dd:ee:0f'], 'taken from settings.json');

  // Overview: Wake on the old Mac while it isn't connected; the manager sees it too.
  let acts = A.view().devices.o;
  assert.deepStrictEqual(acts.map((x) => [x.plugin, x.op, x.label, x.when, x.busy, x.bundled]), [['power', 'wake', 'Wake', 'offline', false, true]]);
  assert.deepStrictEqual(A.deviceIds('wake'), ['o']);
  assert.strictEqual(A.deviceRun('nobody', 'wake'), false);
  assert.strictEqual(A.deviceRun('o', 'wake'), true);
  await tick(); await tick();
  assert.deepStrictEqual([...new Set(packets.map((x) => x[1]))].sort(), ['192.168.1.255', '192.168.1.9', '255.255.255.255']);
  assert.deepStrictEqual([...new Set(packets.map((x) => x[0]))].sort(), [7, 9]);
  assert.ok(packets.every((x) => x[2] === 'aabbccddee0f'), 'its MAC, 16 times after 6 × FF');
  acts = A.view().devices.o;
  assert.deepStrictEqual([acts[0].label, acts[0].busy, acts[0].hint, acts[0].vars], ['Waking…', true, 'Waking {name}…', { name: 'Old Mac' }]);
  assert.strictEqual(A.deviceRun('o', 'wake'), false, 'already waking');

  // Connecting: each side tells the other how to wake it (the same wol.info as before); kept, once.
  net.connect(a, b);
  await tick();
  assert.deepStrictEqual(b.seen.filter((m) => m.t === 'wol.info'), [{ t: 'wol.info', macs: ['aa:bb:cc:00:00:01'], address: '192.168.1.5' }]);
  assert.deepStrictEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(tmp, 'wb', 'plugin-data', 'power', 'wake.json'), 'utf8')).peers), ['a']);
  assert.strictEqual(B.view().devices.a[0].when, 'offline', 'shown only while it isn’t connected (the window decides)');
  net.cut(a, b);
  assert.strictEqual(B.view().devices.a[0].op, 'wake');
  // A TwinDesk without plugins tells us too; a phone's or a bad one is ignored.
  net.connect(b, old);
  old.hub.bus.send('b', { t: 'wol.info', macs: ['11:22:33:44:55:66'], address: '192.168.1.9' });
  await tick();
  assert.deepStrictEqual(old.seen.filter((m) => m.t === 'wol.info').length, 1, 'and is told');
  old.hub.bus.send('b', { t: 'wol.info', macs: ['nope'] });
  await tick();
  net.cut(b, old);
  assert.ok(B.view().devices.o, 'the old Mac can be woken');

  // This computer's own switch (the page), on a Mac: pmset's womp, changed with the password.
  const cmds = [];
  let womp = 0;
  const M1 = host('wm', { app: {} }, { system: 'mac', shell: { run: async (f, args) => { cmds.push([f, ...args]); return ` womp                 ${womp}
`; }, admin: async (script) => { cmds.push(['admin', script]); womp = 1; return ''; }, ps: async () => '' } });
  M1.start();
  await tick();
  const card = () => M1.view().list.find((p) => p.id === 'power').cards.find((c) => c.title === 'Wake from the network').rows[0];
  assert.deepStrictEqual([card().toggle.on, card().toggle.disabled, card().hint, card().vars.me], [false, false, 'Wake for network access. Asks for your password to change it', 'WM']);
  const r = await M1.act({ do: 'call', id: 'power', op: 'wakeOn', args: { on: true } });
  assert.ok(r.ok);
  assert.deepStrictEqual(cmds.filter((c) => c[0] === 'admin'), [['admin', '/usr/bin/pmset -a womp 1']]);
  assert.strictEqual(card().toggle.on, true);
  // Linux: the wired adapters that are up, from sysfs.
  const root = path.join(tmp, 'sys');
  for (const [n, up, wl, wake] of [['eth0', 'up', false, 'enabled'], ['wlan0', 'up', true, 'enabled'], ['eth1', 'down', false, 'disabled']]) {
    fs.mkdirSync(path.join(root, n, 'device', 'power'), { recursive: true });
    fs.writeFileSync(path.join(root, n, 'operstate'), up + '\n');
    fs.writeFileSync(path.join(root, n, 'device', 'power', 'wakeup'), wake + '\n');
    if (wl) fs.mkdirSync(path.join(root, n, 'wireless'));
  }
  fs.mkdirSync(path.join(root, 'lo'));
  assert.deepStrictEqual(Wake.linuxAdapters(root), [{ name: 'eth0', armed: true }]);
  // Windows: its scripts, only from its own folder.
  const psCalls = [];
  const W = host('ww', { app: {} }, { system: 'win', shell: { run: async () => '', admin: async () => '', ps: async (f, p, o) => { psCalls.push([path.relative(BUNDLED, f), p, o]); return '[{"name":"Ethernet","armed":true,"magic":"Enabled"}]'; } } });
  W.start();
  await tick();
  assert.deepStrictEqual(psCalls[0], [path.join('power', 'wake-check.ps1'), {}, { timeout: 30000 }]);
  assert.strictEqual(W.view().list.find((p) => p.id === 'power').cards[0].rows[0].toggle.on, true);
  await W.act({ do: 'call', id: 'power', op: 'wakeOn', args: { on: false } });
  assert.deepStrictEqual(psCalls[1], [path.join('power', 'wake-set.ps1'), { On: false }, { admin: true }]);

  for (const h of [A, B, M1, W]) h.stopAll();
}

async function wireTest() {
  // A plugin may only send and hear its own prefixes.
  const dir = path.join(tmp, 'wire');
  const pdir = path.join(dir, 'bundled', 'ww');
  fs.mkdirSync(pdir, { recursive: true });
  fs.writeFileSync(path.join(pdir, 'twindesk-plugin.json'), JSON.stringify({ id: 'ww', name: 'W', version: '1.0.0', default: true, messages: ['lock'] }));
  let err = [];
  fs.writeFileSync(path.join(pdir, 'main.js'), `exports.activate = (ctx) => { for (const t of ['clip.set', 'lockx.now', 'plugin.hi']) { try { ctx.wire.on(t, () => {}); } catch (e) { globalThis.__wireErr.push(t); } } try { ctx.wire.send('*', { t: 'clip.set' }); } catch (e) { globalThis.__wireErr.push('send'); } };`);
  globalThis.__wireErr = err;
  const h = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: path.join(dir, 'bundled'), dataDir: dir, services: {}, push: () => {}, log: quiet });
  h.start();
  assert.deepStrictEqual(err, ['clip.set', 'lockx.now', 'plugin.hi', 'send']);
  // Two plugins can't own the same prefix.
  const qdir = path.join(dir, 'bundled', 'xx');
  fs.mkdirSync(qdir);
  fs.writeFileSync(path.join(qdir, 'twindesk-plugin.json'), JSON.stringify({ id: 'xx', name: 'X', version: '1.0.0', default: true, messages: ['lock'] }));
  fs.writeFileSync(path.join(qdir, 'main.js'), 'exports.activate = () => {};');
  h.scan();
  const x = h.view().list.find((p) => p.id === 'xx');
  assert.strictEqual(x.ok, false);
  assert.match(x.why, /lock\.\* messages are W’s/);
  h.stopAll();
}

(async () => {
  await serviceTest();
  manifestTest();
  await pluginTest();
  networkTest();
  await shellTest();
  await wakeTest();
  await wireTest();
  assert.ok(QUIET_MS > SAME_MS);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('plugin-power: ok');
})().catch((e) => { console.error(e); process.exit(1); });
