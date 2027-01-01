// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ discovery against today's Linux and Windows one: the same devices say the same to both on this computer's own
// network, and what it found, answered, sent and to whom has to be the same.
// node engine/test/discovery.js <program> [seed]
'use strict';

const assert = require('assert');
const cp = require('child_process');
const dgram = require('dgram');
const path = require('path');
const [program, seed0 = String(Date.now() % 1e6)] = process.argv.slice(2);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const random = (n) => () => { n = (n + 0x6d2b79f5) | 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const M24 = '255.255.255.0';
// Three networks on the loopback one, a peer at each broadcast address hears what goes there.
const CABLE = ['Ethernet', '127.0.1.1', M24], WIFI = ['Wi-Fi', '127.0.2.1', M24], TAIL = ['Tailscale', '127.0.3.1', M24];
const ROUTES = 'x\n   0.0.0.0   0.0.0.0   192.0.2.7   192.0.2.9  25\n  0.0.0.0  0.0.0.0  0.1.2.3 x\n 0.0.0.0 0.0.0.0 On-link 1\n 0.0.0.0 0.0.0.0 127.0.0.77 1\n0.0.0.0 0.0.0.0 192.0.2.7 9\n';
let nextPort = 21000 + (process.pid % 300) * 100;

class Run {
  constructor(sys, native, set) { Object.assign(this, { sys, native, set: { udp: nextPort++, standard: 0, ifaces: [CABLE, WIFI], gateways: '', rc: false, ...set }, said: [], heard: {}, socks: [], wakes: [] }); if (!set.other) this.set.standard = this.set.udp; else this.set.standard = nextPort++; }
  async begin() {
    const a = [this.sys, JSON.stringify(this.set)];
    this.p = this.native ? cp.spawn(program, a) : cp.spawn(process.execPath, [path.join(__dirname, 'finder.js'), ...a]);
    this.err = '';
    this.p.stderr.on('data', (d) => { this.err += d; });
    this.exit = new Promise((ok) => this.p.on('close', (code) => ok(code)));
    require('readline').createInterface({ input: this.p.stdout }).on('line', (l) => { this.said.push(JSON.parse(l)); this.wake(); });
  }
  wake() { for (const w of this.wakes.splice(0)) w(); }
  op(op, more) { this.p.stdin.write(`${JSON.stringify({ op, ...more })}\n`); }
  // Someone at an address; note: what they hear counts, in the order it came (a beacon or probe heard again isn't noted twice).
  async peer(address, port = this.set.udp, note = true) {
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const name = `${address} ${port === this.set.udp ? 'ours' : port === this.set.standard ? 'standard' : 'own'}`, l = this.heard[name] = this.heard[name] || [];
    s.all = [];
    s.on('message', (b, from) => {
      const t = String(b), from2 = from.port === this.set.udp ? 'ours' : from.port === this.set.standard ? 'standard' : from.port;
      s.all.push(t);
      if (note && !l.some((x) => x[0] === t)) l.push([t, from2]);
      this.wake();
    });
    await new Promise((ok) => s.bind(port, address, ok));
    s.say = (m, to = '127.0.0.1', at = this.set.udp) => s.send(Buffer.isBuffer(m) ? m : JSON.stringify(m), at, to);
    this.socks.push(s);
    return s;
  }
  async until(what, test, ms = 9000) {
    for (const end = Date.now() + ms; ; ) {
      const x = test();
      if (x) return x;
      if (Date.now() > end) throw new Error(`no ${what}; ${this.native ? 'cpp' : 'js'}: ${JSON.stringify(this.said.slice(-3))} ${this.err}`);
      await Promise.race([sleep(50), new Promise((ok) => this.wakes.push(ok))]);
    }
  }
  on(times = 1) { return this.until('start', () => this.said.filter((x) => x[0] === 'change' && x[2].on).length >= times); }
  // Everything this one said has been read: it answers.
  async read() { // asked from a door of its own: a device may be asking too
    if (!this.door) this.door = await this.peer('127.0.0.50', nextPort++, false);
    const n = this.door.all.length;
    this.door.say({ t: 'probe', v: 1, id: 'sync' });
    await this.until('answer', () => this.door.all.length > n);
  }
  async ask(op, more) { const n = this.said.length; this.op(op, more); return this.until(op, () => this.said.slice(n).find((x) => x[0] === (op === 'ask' ? 'asked' : op === 'stop' ? 'stopped' : op))); }
  async end() {
    this.p.stdin.end();
    const code = await this.exit;
    for (const s of this.socks) s.close();
    assert.strictEqual(code, 0, this.err);
  }
}

const dev = (id, more) => ({ t: 'beacon', v: 1, id, name: `Dev ${id}`, os: 'win', port: 47800, fp: 'AA:BB', role: 'host', ...more });
const SCENES = {
  // What goes out and where, what's answered, invites both ways.
  async talk(r) {
    for (const [, a] of [CABLE, WIFI]) await r.peer(a.replace(/1$/, '255'));
    if (r.set.gateways) await r.peer('127.0.0.77'); // refused as a gateway: hears nothing
    const p = await r.peer('127.0.1.5', r.set.udp), q = await r.peer('127.0.2.6', nextPort++);
    r.op('start');
    await r.on();
    p.say({ t: 'probe', v: 1, id: 'p' });
    q.say({ t: 'probe', v: 1, id: 'q' });
    await r.until('answers', () => p.all.length && q.all.length);
    p.say(dev('p')); await r.read(); await r.ask('list');
    p.say({ ...dev('p'), t: 'invite' }); await r.read(); await r.ask('get', { a: 'p' });
    r.op('clear', { a: 'p' }); await r.ask('list');
    r.op('clear', { a: 'nobody' });
    r.op('invite', { a: '127.0.1.5' }); r.op('invite', { a: '127.0.1.5', auto: true });
    r.op('self', { a: 'cd', port: 5 }); r.op('probe', { a: '127.0.1.5' }); await r.ask('list');
    await r.until('invites', () => p.all.filter((x) => x.includes('"invite"')).length === 2 && p.all.some((x) => x.includes('"probe"')));
    r.op('invite', { a: '240.0.0.1' }); // nobody can be there
    await r.read(); await r.ask('stop'); // stopped: silent
    p.all.length = 0; p.say({ t: 'probe', v: 1, id: 'p' }); await sleep(300);
    assert.strictEqual(p.all.length, 0);
    r.op('start'); await r.on(1); await r.until('it speaks again', () => { p.say({ t: 'probe', v: 1, id: 'p' }); return p.all.length; });
  },
  // Another port chosen in Settings: heard and spoken on both.
  other: Object.assign(async (r) => {
    const [a, b] = [await r.peer('127.0.1.255'), await r.peer('127.0.1.255', r.set.standard)];
    const p = await r.peer('127.0.1.5', nextPort++), old = await r.peer('127.0.1.6', nextPort++);
    r.op('start'); await r.on();
    await r.until('both', () => a.all.length > 1 && b.all.length > 1);
    p.say(dev('p')); await r.read(); await r.ask('list');
    await r.until('the standard one', () => { old.say({ t: 'probe', v: 1, id: 'old' }, '127.0.0.1', r.set.standard); return old.all.length; });
    old.say(dev('old'), '127.0.0.1', r.set.standard); await r.until('old', () => r.said.some((x) => x[0] === 'change' && x[1].some((d) => d.id === 'old')));
  }, { set: { other: true } }),
  // Someone asked at their address.
  async ask(r) {
    const p = await r.peer('127.0.1.5'), q = await r.peer('127.0.2.5');
    r.op('start'); await r.on();
    p.on('message', (b) => { if (JSON.parse(b).t === 'probe') p.say(dev('p')); });
    let n = 0;
    q.on('message', (b) => { if (JSON.parse(b).t === 'probe' && ++n > 1) q.say(dev('q')); }); // the first is lost
    await r.ask('ask', { a: '127.0.1.5' });
    await r.ask('ask', { a: '127.0.2.5' });
    await r.ask('ask', { a: '127.0.1.99' }); // nobody
    for (const a of ['', 'name', '1.2.3', '1.2.3.256', '1.2.3.4.5']) await r.ask('ask', { a });
    await r.ask('list');
  },
  // Quiet for 10 s: gone; a cable pulled out: Wi-Fi's address. Beacons and probes go on meanwhile.
  async stale(r) {
    const b = await r.peer('127.0.1.255'), c = await r.peer('127.0.1.5'), w = await r.peer('127.0.2.5'), t = await r.peer('127.0.3.5'), x = await r.peer('127.0.9.9');
    r.op('ifaces', { l: [TAIL, WIFI, CABLE] });
    r.op('start'); await r.on();
    for (const s of [t, x, w, c, t]) { s.say(dev('both')); await r.read(); }
    c.say(dev('gone')); c.say({ ...dev('asks'), t: 'invite' }); await r.read(); await r.ask('list');
    const since = r.said.length, more = setInterval(() => w.say(dev('both')), 1500);
    try {
      await r.until('the end', () => r.said.slice(since).some((e) => e[0] === 'change' && e[1].length === 1 && (r.sys !== 'windows' || e[1][0].routes.length === 1)), 15000);
    } finally { clearInterval(more); }
    await new Promise((d) => setTimeout(d, 200)); // the last beat's probe comes after what it lets go of
    const beats = b.all.filter((m) => m.includes('"beacon"')).length, probes = b.all.filter((m) => m.includes('"probe"')).length;
    assert(beats >= 5 && beats <= 9 && probes === 2, `${beats} beacons, ${probes} probes`);
  },
  // Refresh forgets, but not who asked for us; Bluetooth's own.
  async refresh(r) {
    const p = await r.peer('127.0.1.5');
    r.op('near', { l: [{ id: 'b1', name: 'éa', address: 'ble:1', os: 'win' }, { id: 'p', name: 'x', address: 'ble:2' }, { id: 'me', name: 'me', address: 'ble:3' }, { id: 'b2', name: 'Eb', address: 'ble:4', invited: 1 }] });
    r.op('start'); await r.on();
    p.say(dev('p')); p.say({ ...dev('i'), t: 'invite' }); await r.read(); await r.ask('list');
    for (const a of ['p', 'b1', 'me', 'zz']) await r.ask('get', { a });
    r.op('invite', { a: 'ble:1' }); r.op('invite', { a: 'ble:1', auto: true }); r.op('invite', { a: 'ble:none' }); r.op('clear', { a: 'i' }); r.op('clear', { a: 'b2' }); await r.ask('list');
    p.say({ ...dev('i'), t: 'invite' }); await r.read();
    const n = p.all.length;
    r.op('refresh'); await r.ask('list'); await sleep(700); await r.read();
    assert(p.all.length >= n);
  },
  // Another program has the port.
  async held(r) {
    const s = dgram.createSocket('udp4');
    await new Promise((ok) => s.bind(r.set.udp, '0.0.0.0', ok));
    r.op('start');
    await r.until('its word', () => r.said.some((x) => x[0] === 'change'));
    await new Promise((ok) => s.close(ok));
    await r.on();
  },
  // Which network an address is on and what it runs through, on all three systems.
  async lan(r, any) {
    const pick = (l) => l[Math.floor(any() * l.length)];
    const names = ['en0', 'en1', 'bridge0', 'eth0', 'wlan0', 'lo', 'enp3s0', 'usb0', 'Ethernet 2', 'Wi-Fi', 'vEthernet (WLAN)', 'LAN', 'Lancer', 'WLAN', '以太网', '无线', 'Thunderbolt Bridge', 'Беспроводная сеть', 'Подключение по локальной сети', 'x'];
    const kinds = ['Wi-Fi', 'AirPort', 'Ethernet', 'Thunderbolt Bridge', 'Thunderbolt Ethernet Slot 1', 'USB 10/100/1000 LAN', 'iPhone USB', 'Bluetooth PAN', 'Ethernet Bridge', 'Thunderbolt(TM) Networking', 'Intel(R) Wi-Fi 6', 'Realtek PCIe GbE', '802.11ac', ''];
    for (let k = 0; k < 250; k++) {
      const l = [...new Set(Array.from({ length: Math.floor(any() * 5) }, () => pick(names)))].map((n) => [n, pick(['10.0.1.2', '10.0.2.2', '169.254.3.4', '192.168.1.5']), pick([M24, '255.255.0.0', '255.0.0.0', '0.0.0.0'])]);
      const ports = Array.from({ length: 6 }, () => `Hardware Port: ${pick(kinds)}\nDevice: ${pick(names.slice(0, 6))}${pick(['', ' x'])}\nEthernet Address: 00:11\n`).join(pick(['\n', '']));
      const own = Array.from({ length: Math.floor(any() * 9) }, () => [pick([...names, 'docker0', 'br-1a', 'BR-x', 'xbr-1', 'veth12', 'myveth', 'vEthernet (WSL)', 'virbr0', 'VMnet8', 'VirtualBox Host-Only', 'Tailscale', 'ztabc', 'utun3', 'tun0', 'tap0', 'wifitap', 'Hyper-V']), pick(['10.0.1.2', '10.9.8.7', '172.15.0.1', '172.16.0.1', '172.31.255.1', '172.32.0.1', '192.168.1.5', '192.169.1.5', '169.254.0.5', '169.254.1.0', '169.254.254.255', '169.254.255.1', '8.8.8.8', '100.64.0.1', '100.63.0.1', '100.127.9.9', '100.128.0.1', 'fd7a:115c:a1e0::1', 'fd7a:115c:a1e0::2', 'fd7b::1']), M24]);
      const first = own.map((x) => x[0]);
      own.sort((a, b) => first.indexOf(a[0]) - first.indexOf(b[0])); // the system tells them adapter by adapter
      await r.ask('lan', { l, ports, own, a: pick(['10.0.1.9', '::ffff:10.0.2.9', '169.254.3.9', '127.0.0.1', '192.168.1.1', '8.8.8.8', '', 'name', '10.0.1.256']), names: Object.fromEntries(l.map(([n]) => [n, pick(kinds)])) });
    }
  },
  pure: Object.assign(async (r, any) => {
    const pick = (l) => l[Math.floor(any() * l.length)];
    const names = ['eth0', 'enp3s0', 'wlan0', 'wlp2s0', 'docker0', 'br-12', 'tailscale0', 'usb0', 'tun0', 'veth9', 'ppp0', 'eno1', 'Ethernet', 'Ethernet 2', 'Wi-Fi', 'WiFi 3', 'vEthernet (WSL)', 'VirtualBox Host-Only Network', 'My VPN', 'Bluetooth Network Connection', 'LAN'];
    for (let k = 0; k < 150; k++) {
      const l = Array.from({ length: Math.floor(any() * 6) }, () => [pick(names), `10.0.${Math.floor(any() * 3)}.${1 + Math.floor(any() * 250)}`, pick([M24, '255.255.0.0', '255.255.255.252'])]);
      const line = () => [pick(names), pick(['00000000', '0000A8C0']), '0100A8C0', pick(['0003', '0001', '0002', '1']), '0', '0', pick(['100', '600', '0', '20', 'x']), pick(['00000000', '00FFFFFF']), '0', '0', '0'].join(pick(['\t', '  '])) + pick(['', ' ']);
      const port = () => pick([0, 80, 443, 53, 22, 1023, 1024, 8080, 47800, 47801, 47803, 5353, 6000, 65535, 65536, -5, 1.5, '9000', ' 9001 ', '', 'x', null, true, 50000]);
      await r.ask('pure', { l, peer: pick(['', '10.0.1.9', 'x']), prefer: pick(['', ...names]), def: pick(['', ...names]), app: { tcpPort: port(), udpPort: port(), onePort: pick([true, false, 1]) }, routes: ['Iface\tDestination', ...Array.from({ length: Math.floor(any() * 5) }, line), ''].join('\n') });
    }
  }, { set: { gateways: ROUTES } }),
};
// Devices saying anything, whole and broken, from many addresses.
async function anything(r, any) {
  const pick = (l) => l[Math.floor(any() * l.length)];
  const peers = [];
  for (const a of ['127.0.1.5', '127.0.1.40', '127.0.2.5', '127.0.3.7', '127.0.9.9']) peers.push(await r.peer(a, r.set.udp, false));
  r.op('start'); await r.on();
  const names = ['Zed', 'zed', 'Ångström', 'angstrom', 'Mac mini', 'mac-mini', 'macmini', '10', '9', 'Éa', 'eb', 'Ea', '😀😀', 'x'.repeat(130), '😀'.repeat(70), 'Straße', 'strasse', '日本', 'ñu', 'nz', '_a', '(b)', '', 5, null];
  for (let k = 0; k < 90; k++) {
    const os = pick(['win', 'mac', 'linux', 'other', 3, undefined, 'android', 'ios']), phone = os === 'android' || os === 'ios';
    const m = { t: pick(['beacon', 'beacon', 'beacon', 'invite', 'probe', 'x', undefined]), v: pick([1, 1, 1, 1, 1, 1, 1, 1, 2, '1', true]), id: pick(['a', 'b', 'c', 'd', 'e', 'f', 'me', '', 7, null, undefined]), name: phone ? pick(names.slice(0, 20)) : pick(names), os, port: pick([47800, 47800, 0, -1, 65535, 65536, 80.5, '80', undefined, null]), fp: pick(['AA:bb', '', undefined, 0, 12, ['A', 1], { a: 1 }, true]), free: pick([1, 0, true, undefined]), tv: pick([1, '1', undefined]) };
    let b = Buffer.from(JSON.stringify(any() < 0.05 ? [m] : m));
    if (any() < 0.12) { b = Buffer.from(b); for (let n = 1 + Math.floor(any() * 3); n--;) b[Math.floor(any() * b.length)] = Math.floor(any() * 256); }
    if (any() < 0.04) b = b.subarray(0, Math.floor(any() * b.length));
    try { const x = JSON.parse(b); if (['android', 'ios'].includes(x.os) && typeof x.name !== 'string') b = Buffer.from(JSON.stringify(m)); } catch { /* broken: fine */ } // a phone without a name: today's list() throws
    const p = pick(peers);
    p.say(b); await r.read();
    if (any() < 0.1) { r.op('ifaces', { l: pick([[CABLE, WIFI], [WIFI, TAIL], [CABLE, WIFI, TAIL], [TAIL]]) }); await r.ask('list'); }
    if (any() < 0.08) { r.op('clear', { a: pick(['a', 'b', 'c']) }); await r.ask('list'); }
    if (any() < 0.03) { r.op('refresh'); await r.ask('list'); }
    if (k % 6 === 0) { await r.ask('list'); await r.ask('get', { a: pick(['a', 'b', 'c', 'd']) }); }
  }
}

(async () => {
  let bad = 0, done = 0, said = 0;
  const all = [];
  for (const sys of ['linux', 'windows', 'mac']) {
    for (const [n, f] of Object.entries(SCENES)) all.push([n, sys, f, f.set || (n === 'talk' ? { gateways: ' 0.0.0.0 0.0.0.0 127.0.0.77 1', rc: true } : {}), Number(seed0)]);
    for (let k = 0; k < 8; k++) all.push([`random ${Number(seed0) + k}`, sys, anything, {}, Number(seed0) + k]);
  }
  await Promise.all(all.map(async ([n, sys, f, set, seed]) => {
    for (let turn = 1; ; turn++) try { // what's gone after 10 s, by the clock: a busy machine can miss it once, not three times
      const runs = [new Run(sys, false, set), new Run(sys, true, set)];
      await Promise.all(runs.map(async (r) => { await r.begin(); try { await f(r, random(seed)); } finally { await r.end(); } }));
      const [a, b] = runs.map((r) => JSON.parse(JSON.stringify([r.said, r.heard]).replaceAll(`Port ${r.set.udp} `, 'Port N ').replace(/\\ud83d"/g, '"')));
      for (let k = 0; k < Math.max(a[0].length, b[0].length); k++) if (JSON.stringify(a[0][k]) !== JSON.stringify(b[0][k])) throw new Error(`${k}: after ${JSON.stringify(a[0][k - 1])}\n    js  ${JSON.stringify(a[0][k])}\n    cpp ${JSON.stringify(b[0][k])}`);
      for (const at of Object.keys(a[1])) assert.strictEqual(JSON.stringify(b[1][at]), JSON.stringify(a[1][at]), `heard at ${at}:\n js  ${JSON.stringify(a[1][at])}\n cpp ${JSON.stringify(b[1][at])}`);
      done++; said += a[0].length;
      break;
    } catch (e) { if (['stale', 'ask', 'tie'].includes(n) && turn < 3) { console.log(`     ${n} ${sys}: again, ${String(e.message).slice(0, 80)}`); continue; } bad++; console.log(`FAIL ${n} ${sys}: ${e.message}`); break; }
  }));
  console.log(`discovery: ${done} of ${all.length} runs the same with both, ${said} things said (seed ${seed0})`);
  process.exit(bad ? 1 : 0);
})();
