// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// iosnet.cpp against shared/iosnet.js, byte for byte with a usbmuxd and apps that answer as they like; wired.cpp and its PhoneHop against
// {linux,mac}/mesh/wired.js, mac/wired.js (one device) and shared/phonehop.js, with an adb that answers as it likes. node wired.js <program> [scenes] [seed]
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const F = require('./fakenet.js');
const [bin, count = '200', seed = '1'] = process.argv.slice(2);
const { int, pick, chance } = F.random(seed);
const ROOT = path.join(__dirname, '../../..');
const cp = require('child_process'), realNet = { connect: require('net').connect, createServer: require('net').createServer };
F.fakeClock(); F.fakeNet();
const { N, clock } = F;
const plain = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);
let said = [], env = {}, kind = '', js = null, secrets = 0, asks = 0, waits = new Map(), polls = 0;
const say = (...l) => { said.push(plain(l)); };
N.say = say;
console.log = ((log) => (...a) => { if (!/^\[(wired|ios)/.test(String(a[0]))) log(...a); })(console.log);
console.error = () => {};
// Node's socket says it's closed; pipe as Node's does it, without a full one.
const connect = require('net').connect;
require('net').connect = (to) => {
  const c = connect(to);
  c.pipe = (d) => { c.on('data', (b) => d.write(b)); c.on('end', () => d.end()); return d; };
  return c;
};
crypto.randomBytes = (n) => Buffer.from(String(++secrets).padStart(n * 2, '0'), 'hex');
const what = new Map(); // what each was
const wait = (fn) => new Promise((ok) => { waits.set(++asks, (r) => ok(fn ? fn(r) : r)); what.set(asks, said[said.length - 1]); });
const usbadb = Object.assign(new EventEmitter(), { present: () => { say('present'); return wait(); } });
usbadb.setMaxListeners(0);
const ICE = () => ({ iceServers: [{ urls: 'turn:127.0.0.1:47802?transport=tcp', username: 'td', credential: 'x' }], iceTransportPolicy: 'relay' });
class TurnThread { start() { say('relay'); return wait().then((ok) => { if (!ok) throw new Error('taken'); }); } ice() { return ICE(); } stop() {} }
const load = Module._load;
Module._load = function (name, from, ...rest) {
  if (from && /[/\\](linux|mac)[/\\](mesh[/\\])?wired\.js$/.test(from.filename)) { if (name.endsWith('/usbadb.js')) return usbadb; if (name.endsWith('/turn.js')) return { TurnThread }; }
  return load.call(this, name, from, ...rest);
};
const { IosNet } = require(path.join(ROOT, 'shared/iosnet.js'));
const KINDS = ['linux/mesh/wired.js', 'mac/mesh/wired.js', 'mac/wired.js'].map((f) => ({ f, one: f === 'mac/wired.js', Wired: require(path.join(ROOT, f)).Wired }));
let today = KINDS[0];
const phoneHop = require(path.join(ROOT, 'shared/phonehop.js'));
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'td-hop-'));

let files = 0, myName = '';
const sessions = new Map();
const ctxs = () => env.phones.map((p) => {
  const c = sessions.get(p.n) || { deviceId: p.id, os: p.os, name: 'Pixel' };
  sessions.set(p.n, c);
  c.address = p.address; c.transport = p.ble ? 'ble' : 'ip'; c.n = p.n;
  Object.defineProperty(c, 'ice', { configurable: true, get: () => (p.ice ? {} : null), set: (v) => { if (v) say('give', p.n, v); } });
  return c;
});
const make = () => {
  if (kind === 'cable') {
    files = 0; myName = '';
    js = new IosNet({ getId: () => 'me-id', getName: () => myName, allowed: (p) => p === 47800 || p === 47802 || (files && p === files) });
    js.on('change', () => say('change'));
  } else {
    sessions.clear();
    phoneHop._setDir(folder);
    const peer = new EventEmitter();
    let first = false; // adb for a linked Android phone, as with one device; today's mesh starts it for an iPhone too
    peer.all = () => { const only = first; first = false; return ctxs().filter((c) => c.os === 'android' || (!only && c.os === 'ios')); }; peer.ctxOf = (id) => ctxs().find((c) => c.deviceId === id) || null;
    const run = (a, o) => { say('adb', a.join(' '), o.timeout); return wait((r) => ({ out: '', err: '', ...r })); };
    js = new today.Wired({
      adb: { get available() { return env.adb; }, devices: () => { say('devices'); return wait(); }, run, shell: (s, c, o) => run(['-s', s, 'shell', c], o) },
      raw: { port: 47800, get current() { return ctxs()[0] || null; } }, peer, getId: () => 'me-id', getName: () => env.name, hasPhone: () => env.paired,
    });
    js.on('change', () => say('change')); js.peer = peer;
    const hops = js._hopIce; js._hopIce = function () { hops.call(js); first = !today.one && env.adb && !js.polling; };
  }
};

const cpp = F.program(bin, 'wired', seed);
let scene = 0, steps = 0, total = 0, log = [];
const did = {};
async function step(...l) {
  steps++; log.push(l); if (log.length > 25) log.shift();
  said = [];
  const [w, a, b] = l;
  let value = null;
  if (w === 'new') { if (js) js.stop(); await F.settle(); F.reset(); clock.timers = []; clock.now = b; secrets = asks = 0; waits.clear(); kind = a; said = []; make(); }
  else if (w === 'pass') await F.pass(a);
  else if (w === 'answer') { const fn = waits.get(a); waits.delete(a); fn(b); }
  else if (kind === 'cable') {
    if (w === 'name') myName = a; else if (w === 'ports') files = a; else if (w === 'ask') js.askLink(a).then((r) => say('linked', b, r)); else if (w === 'end') js.stop(); else F.step(l);
  } else if (w === 'poll') js._poll().catch(() => {});
  else if (w === 'said') js.peer.emit('t:phone.wired', { nonce: b }, { deviceId: a, name: 'Pixel' });
  else if (w === 'knows') value = js.knows(a); else if (w === 'toCable') value = js.toCable(a); else if (w === 'connect') value = js.connect(a); else if (w === 'relay') js.relay(); else if (w === 'iceFor') value = js._iceFor(ctxs()[a]);
  await F.settle(); await F.settle(); await F.settle();
  const view = kind === 'cable' ? js.view.devices : [...env.phones.map((p) => [js.serialOf(p.id) || '', js.cableSerial(p.id) || '']), js.wired];
  const got = await cpp.ask({ step: l, env });
  // What's closed for good and what's said of it may swap places within a step.
  const key = (x) => { const e = (y) => y[0] === 'destroy'; return [x.filter((y) => !e(y)), x.filter(e).map((y) => y.join()).sort()]; };
  const W = { said: key(plain(said)), value: plain(value), view: plain(view) }, G = { said: key(got.said), value: got.value, view: got.view };
  for (const x of said) { total++; did[x[0]] = (did[x[0]] || 0) + 1; }
  if (w !== 'end' && JSON.stringify(sorted(W)) !== JSON.stringify(sorted(G))) {
    console.log(`FAIL wired: ${kind === 'cable' ? kind : today.f}, scene ${scene}, step ${steps}, seed ${seed}: ${JSON.stringify(l).slice(0, 600)}\n  js  ${JSON.stringify(sorted(W)).slice(0, 2500)}\n  c++ ${JSON.stringify(sorted(G)).slice(0, 2500)}\n  env ${JSON.stringify(env)}\n${log.slice(0, -1).map((x) => `    ${JSON.stringify(x).slice(0, 300)}`).join('\n')}`);
    process.exit(1);
  }
}

// ---- usbmuxd ----
const xml = (o) => { const v = (x) => (typeof x === 'number' ? `<integer>${x}</integer>` : typeof x === 'object' ? `<dict>${Object.entries(x).map(([k, y]) => `<key>${k}</key>${v(y)}`).join('\n\t')}</dict>` : x === '' ? '<string/>' : `<string>${String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</string>`); return `<?xml version="1.0"?>\n<!DOCTYPE plist>\n<plist version="1.0">\n${v(o)}\n</plist>\n`; };
const framed = (o, len) => { const b = Buffer.from(typeof o === 'string' ? o : xml(o)), h = Buffer.alloc(16); h.writeUInt32LE(len === undefined ? 16 + b.length : len, 0); h.writeUInt32LE(1, 4); h.writeUInt32LE(8, 8); return Buffer.concat([h, b]); };
const serials = ['00008110-0011AA22BB33CC44', 'abcdef0123456789abcdef0123456789abcdef01', 'S&<x>'];
async function cable() {
  await step('new', 'cable', 1.75e12 + int(0, 1e9));
  const live = () => [...N.socks.values()].filter((s) => !s.destroyed), role = new Map();
  let askN = 0;
  const send = async (s, buf) => { if (chance(0.15) && buf.length > 3) { const k = int(1, buf.length - 1); await step('data', s.id, buf.subarray(0, k).toString('hex')); buf = buf.subarray(k); } await step('data', s.id, buf.toString('hex')); };
  for (let k = int(30, 90); k--;) {
    const all = live(), s = all.length ? pick(all) : null;
    const p = int(0, 99);
    if (s && !s.open && p < 45) { await step('open', s.id); }
    else if (s && s.open && p < 70) {
      const ofLocal = s.local, r = role.get(s.id);
      if (ofLocal) await pick([() => send(s, Buffer.from('x'.repeat(int(1, 3000)))), () => step('over', s.id), () => step('close', s.id, pick(['', 'ECONNRESET']))])();
      else if (r === 'port') await pick([() => send(s, Buffer.from(pick(['OPEN 47800\n', 'OPEN 47800\nGET /', 'OPEN 47802\r\n', 'OPEN 49000\n', 'OPEN 22\n', 'OPEN 47820000\n', 'hello\n', 'x'.repeat(210), 'LINKED abcdefgh-1 Ann%C3%A9%20iPhone\n', 'LINKED abcdefgh\n', 'LINKED abc x\n', 'LINKED abcdefgh %E9%\n', 'NO\n', 'OP']))), () => send(s, Buffer.from('OPEN 47800\nmore')), () => step('close', s.id, ''), () => step('over', s.id)])();
      else if (r === 'listen' || !r && s.said === 'Listen') {
        role.set(s.id, 'listen');
        const m = pick([{ MessageType: 'Attached', DeviceID: int(1, 4), Properties: { ConnectionType: chance(0.85) ? 'USB' : 'Network', SerialNumber: pick(serials), LocationID: 0 } }, { MessageType: 'Attached', DeviceID: int(1, 4), Properties: { ConnectionType: 'USB', SerialNumber: pick(serials) } }, { MessageType: 'Detached', DeviceID: int(1, 4) }, { MessageType: 'Result', Number: 0 }, { MessageType: 'Attached' }, 'rubbish <dict><key>MessageType', '<dict><array><integer>x</integer><true/></array><key>a</key><data>AA</data></dict>']);
        if (chance(0.04)) await step('data', s.id, framed('x', pick([3, 5e6])).toString('hex')); else await send(s, chance(0.2) ? Buffer.concat([framed(m), framed({ MessageType: 'Detached', DeviceID: 2 })]) : framed(m));
      } else if (s.said === 'Connect') {
        const ok = chance(0.75), b = framed({ MessageType: 'Result', Number: ok ? 0 : 3 });
        if (ok) role.set(s.id, 'port');
        const more = ok && chance(0.1) ? Buffer.concat([b, Buffer.from(pick(['OP', 'OPEN 47800\n']))]) : b;
        await step('data', s.id, more.toString('hex'));
      }
    } else if (p < 74 && s) await step('close', s.id, pick(['', 'ECONNREFUSED']));
    else if (p < 80) await step('ask', pick([...serials, serials[0].toLowerCase().replace('-', ''), 'none']), ++askN);
    else if (p < 82) await step('name', pick(['', 'Büro Mac', 'a b'])); else if (p < 84) await step('ports', pick([0, 49000]));
    else await step('pass', pick([1, 200, 4000, 4000, 60000, 180000]));
  }
  await step('end');
  js = null;
}
// Which conversation it is: from what was written on it.
const saying = N.say;
N.say = (...l) => { saying(...l); const s = N.socks.get(l[1]); if (l[0] === 'tcp' && s) s.local = l[2] === '127.0.0.1' && l[3] !== 27015; if (l[0] === 'write' && s && !s.said) { const m = /<string>(Listen|Connect)</.exec(Buffer.from(l[2], 'hex').toString()); if (m) s.said = m[1]; } };

// ---- adb ----
let sessionN = 0;
async function wiredScene() {
  const S = ['R5CT', 'emulator-5554', '10.0.0.9:5555', 'adb-X._adb-tls-connect._tcp', 'PIX9'];
  const phone = (id) => ({ id, n: ++sessionN, os: chance(0.85) ? 'android' : 'ios', address: pick(['127.0.0.1', '::1', '10.0.0.5', '10.0.0.6', '::ffff:10.0.0.7']), ble: chance(0.15), ice: chance(0.4) });
  const note = () => { const f = path.join(folder, 'phone-hop.json'); if (chance(0.3)) { fs.rmSync(f, { force: true }); return; } fs.writeFileSync(f, pick([JSON.stringify({ v: 1, via: ['10.0.0.6', '10.0.0.7', 'x', '300.1.1.1'], at: ['192.168.1.4', '192.168.1.5'], turn: 47900, until: clock.now + 1e9 }), JSON.stringify({ v: 1, via: ['10.0.0.6'], at: ['1.2.3.4'], turn: 1, until: 5 }), '{', JSON.stringify({ v: 2 }), JSON.stringify({ v: 1, via: ['10.0.0.6'], at: [], turn: 7, until: 9e15 })])); fs.utimesSync(f, ++polls, polls); };
  clock.now = 1.75e12 + int(0, 1e9); note();
  // One phone session at a time where that decides: today's looks only at the server's current one.
  today = KINDS[(scene >> 1) % KINDS.length];
  env = { adb: true, paired: today.one || chance(0.9), name: pick(['Büro', "Ann's", '']), folder, phones: chance(0.8) ? [phone('p1')] : [] };
  await step('new', 'wired', clock.now);
  let plugged = chance(0.8) ? [{ serial: S[0], state: 'device' }] : [];
  for (let k = int(30, 80); k--;) {
    const p = int(0, 99), open = [...waits.keys()];
    if (chance(0.06)) env = { ...env, phones: chance(0.85) ? [phone(pick(['p1', 'p1', 'p2']))] : [], adb: chance(0.95) };
    if (chance(0.05)) plugged = Array.from({ length: int(0, 3) }, () => ({ serial: pick(S), state: pick(['device', 'device', 'device', 'unauthorized', 'offline']) })).filter((d, i, l) => l.findIndex((x) => x.serial === d.serial) === i);
    if (open.length && p < 78) {
      const n = pick(open), q = what.get(n);
      let a = true;
      if (/devices/.test(q[0])) a = plugged; else if (q[0] === 'present') a = chance(0.8); else if (q[0] === 'relay') a = chance(0.85);
      else if (chance(0.06)) a = { code: 1, err: 'error: closed\n' };
      else if (/pm path/.test(q[1])) a = { code: 0, out: chance(0.85) ? 'package:/data/app/x.apk\n' : '' };
      else if (/getprop/.test(q[1])) a = { code: 0, out: pick(['5555\n', '5555\n', '\n']) };
      else if (/--list/.test(q[1])) a = { code: 0, out: pick(['', '', 'UsbFfs tcp:31417 tcp:31417\nUsbFfs tcp:47800 tcp:47800\n', 'UsbFfs tcp:40001 tcp:47802\n', 'UsbFfs tcp:5 tcp:478000\r\n']) };
      else if (/ reverse tcp:0 /.test(q[1])) a = { code: 0, out: '41234\n' }; else if (/ reverse /.test(q[1])) a = { code: chance(0.8) ? 0 : 1, err: 'cannot bind' };
      else if (/broadcast/.test(q[1])) a = { code: 0, out: chance(0.9) ? 'Broadcasting: …\nBroadcast completed: result=0\n' : 'Exception' }; else a = { code: 0 };
      await step('answer', n, a);
    } else if (p < 82) await step('poll');
    else if (p < 86) await step('said', pick(['p1', 'p2', '']), pick(['0000000000000001', '0000000000000002', '', null, 1]));
    else if (p < 88) await step('knows', pick(['0000000000000001', '', 5, '0000000000000003']));
    else if (p < 90) await step(pick(['toCable', 'connect']), pick(['p1', 'p2']));
    else if (p < 91) await step('relay');
    else if (p < 93 && env.phones.length) await step('iceFor', 0);
    else { note(); await step('poll'); await step('pass', pick([500, 1500, 2000, 6000, 16000])); }
  }
}

// Once for real: a session's server that says 3 MB and hears 3 MB at once, the app slow to read.
async function real() {
  const big = Buffer.alloc(3e6, 'computer'), far = Buffer.alloc(3e6, 'phone. ');
  const listen = (fn) => new Promise((ok) => { const s = realNet.createServer(fn); s.listen(0, '127.0.0.1', () => ok(s)); });
  let heard = [], got = [], opened = false, done;
  const over = new Promise((ok) => { done = ok; });
  const server = await listen((c) => { c.on('error', () => {}); c.on('data', (b) => heard.push(b)); c.write(big); });
  const mux = await listen((c) => {
    let buf = Buffer.alloc(0), port = false, line = '';
    c.on('error', () => {});
    c.on('data', (d) => {
      if (port === 'joined') { got.push(d); c.pause(); F.realTimeout(() => c.resume(), 1); return; }
      if (port) { line += d; if (!line.includes('\n') || opened) return; opened = true; port = 'joined'; if (line !== 'TDUSB1 me-id Mac\n') done(`hello: ${line}`); c.write('OPEN 47800\n'); c.write(far); return; }
      buf = Buffer.concat([buf, d]);
      if (buf.length < 16 || buf.length < buf.readUInt32LE(0)) return;
      const text = buf.toString();
      if (/>Listen</.test(text)) { c.write(framed({ MessageType: 'Result', Number: 0 })); c.write(framed({ MessageType: 'Attached', DeviceID: 7, Properties: { ConnectionType: 'USB', SerialNumber: 'x' } })); }
      else { port = true; c.write(framed({ MessageType: 'Result', Number: /<integer>7</.test(text) && text.includes(`<integer>${(47820 & 255) << 8 | 47820 >> 8}<`) ? 0 : 3 })); }
    });
  });
  const child = cp.spawn(bin, [String(mux.address().port), String(server.address().port)], { stdio: ['pipe', 'inherit', 'inherit'] });
  const look = () => { const a = Buffer.concat(heard), b = Buffer.concat(got); if (a.length >= far.length && b.length >= big.length) return done(a.equals(far) && b.equals(big) ? '' : 'other bytes'); F.realTimeout(look, 20); };
  look(); F.realTimeout(() => done(`only ${Buffer.concat(heard).length} and ${Buffer.concat(got).length} bytes came`), 15000);
  const why = await over, code = await new Promise((ok) => { child.on('exit', ok); child.stdin.end('\n'); });
  if (why || code) { console.log(`FAIL wired for real: ${why || `ended with ${code}`}`); process.exit(1); }
}

(async () => {
  for (scene = 1; scene <= Number(count); scene++) { log = []; env = {}; await (scene % 2 ? cable() : wiredScene()); }
  fs.rmSync(folder, { recursive: true, force: true });
  cpp.end();
  await real();
  console.log(`wired: ${count} scenes the same, and once for real, ${steps} steps, ${total} things done (seed ${seed}): ${JSON.stringify(did)}`);
  process.exit(0);
})();
