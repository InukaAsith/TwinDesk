// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/perf.js and its side in shared/devctl.js: the phone's PC performance widget. An answer to each
// ask and nothing by itself, only to a phone, one reading for asks that come together, speeds from the
// counters, what isn't known left out. And the player's position for Now playing (pcmedia.js, pcnow.js).
// Run with: node shared/test/perf.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { Perf, linuxNet, linuxGpu, macNet, macGpu } = require('../perf.js');
const { DevCtl } = require('../devctl.js');

(async () => {
  // ---- a reading ----
  let t = 1000000;
  let reads = 0;
  const waits = [];
  const counts = [
    { idle: 0, all: 0, net: { down: 0, up: 0 }, gpu: null, ram: 0.5, temp: null },
    { idle: 50, all: 100, net: { down: 1200, up: 600 }, gpu: 0.25, ram: 0.6, temp: 61.4 },
    { idle: 140, all: 200, net: { down: 11200, up: 600 }, gpu: 0.25, ram: 0.6, temp: null },
    { idle: 240, all: 300, net: { down: 5, up: 5 }, gpu: null, ram: 1.4, temp: null },
  ];
  const p = new Perf({
    now: () => t, wait: async (ms) => { waits.push(ms); t += ms; }, counters: async () => counts[Math.min(reads++, counts.length - 1)],
    disk: async () => ({ used: 5, total: 10 }), battery: () => ({ battery: 80, charging: true }),
  });
  const [a, b] = await Promise.all([p.get(), p.get()]);
  assert.strictEqual(a, b, 'asked twice at once: one reading');
  assert.deepStrictEqual(waits, [600], 'the first: two readings a moment apart');
  assert.deepStrictEqual({ ...a, memTotal: 0 }, { ram: 0.6, memTotal: 0, cpu: 0.5, gpu: 0.25, temp: 61, net: { down: 2000, up: 1000 }, disk: { used: 5, total: 10 }, battery: 80, charging: true });
  t += 500;
  assert.strictEqual(await p.get(), a, 'again within two seconds: the same');
  t += 9500;
  const c = await p.get();
  assert.deepStrictEqual(c.net, { down: 1000, up: 0 }, 'bytes a second since the last');
  assert.ok(Math.abs(c.cpu - 0.1) < 1e-9);
  assert.ok(!('temp' in c), 'not known: left out');
  t += 10000;
  const d = await p.get();
  assert.ok(!('net' in d) && !('gpu' in d), 'counters that went back: no speed');
  assert.strictEqual(d.ram, 1, 'kept to 0–1');
  t += 10 * 60000;
  await p.get();
  assert.strictEqual(waits.length, 2, 'long since the last ask: read twice again');

  // ---- the platforms' counters ----
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tdperf-'));
  const put = (f, v) => { const at = path.join(root, f); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, v); };
  put('class/net/eth0/device/x', ''); put('class/net/eth0/statistics/rx_bytes', '100\n'); put('class/net/eth0/statistics/tx_bytes', '7\n');
  put('class/net/tun0/statistics/rx_bytes', '100\n'); put('class/net/tun0/statistics/tx_bytes', '7\n');
  assert.deepStrictEqual(linuxNet(path.join(root, 'class/net')), { down: 100, up: 7 }, 'real adapters only');
  assert.strictEqual(linuxNet(path.join(root, 'none')), null);
  assert.strictEqual(await linuxGpu(root), null, 'no card known');
  put('class/drm/card1/device/gpu_busy_percent', '42\n'); put('class/drm/card1-DP-1/device/gpu_busy_percent', '99\n');
  assert.strictEqual(await linuxGpu(root), 0.42);
  fs.rmSync(root, { recursive: true, force: true });
  assert.deepStrictEqual(macNet([
    'Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll',
    'lo0        16384 <Link#1>                        12345     0    9999999    12345     0    9999999     0',
    'en0        1500  <Link#11>   a1:b2:c3:d4:e5:f6     1000     0     500000      800     0      70000     0',
    'en0        1500  192.168.1     192.168.1.7         1000     -     500000      800     -      70000     -',
    'en5*       1500  <Link#12>                            0     0         10        0     0         20     0',
    'utun3      1380  <Link#20>                          500     0     400000      300     0      50000     0',
  ].join('\n')), { down: 500010, up: 70020 }, 'each adapter once, no loopback or VPN');
  assert.strictEqual(macNet(''), null);
  assert.strictEqual(macGpu('"PerformanceStatistics" = {"In use system memory"=1,"Device Utilization %"=37,"Renderer Utilization %"=90}'), 0.37);
  assert.strictEqual(macGpu(''), null);

  // ---- asked for over the session ----
  const side = (peerOs, perf) => {
    const ev = new EventEmitter();
    const sent = [];
    const s = { ev, sent, link: { on: (e, fn) => ev.on(e, fn), send: (m) => sent.push(m), current: { os: peerOs, deviceId: 'x' } } };
    s.d = new DevCtl({ link: s.link, local: { can: () => ({}), state: async () => ({}), stop() {} }, version: '3.4.0', ...(perf ? { perf } : {}) });
    return s;
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const loaded = () => Object.keys(require.cache).filter((k) => /shared[\\/]perf\.js$/.test(k)).length;
  delete require.cache[require.resolve('../perf.js')];
  const phone = side('android', { helper: () => null }), pc = side('win', { helper: () => null }), without = side('android', null);
  for (const s of [phone, pc, without]) s.ev.emit('welcome');
  await wait(20);
  assert.strictEqual(phone.sent[0].perf, 1, 'dev.state offers it');
  assert.ok(!('perf' in without.sent[0]));
  for (const s of [pc, without]) s.ev.emit('perf.ask', { t: 'perf.ask' });
  await wait(50);
  assert.strictEqual(loaded(), 0, 'not asked by a phone: not even loaded');
  assert.ok(![...phone.sent, ...pc.sent, ...without.sent].some((m) => m.t === 'perf'), 'nothing by itself, nothing to a computer');
  phone.ev.emit('perf.ask', { t: 'perf.ask' });
  for (let i = 0; i < 100 && !phone.sent.some((m) => m.t === 'perf'); i++) await wait(100);
  const got = phone.sent.filter((m) => m.t === 'perf');
  assert.strictEqual(got.length, 1, 'one ask, one answer');
  assert.ok(got[0].ram > 0 && got[0].ram <= 1 && got[0].memTotal > 0);
  await wait(300);
  assert.strictEqual(phone.sent.filter((m) => m.t === 'perf').length, 1);
  for (const s of [phone, pc, without]) s.d.stop();

  // ---- where the player is ----
  const { PcMedia } = require('../web/pcmedia.js');
  const { PcNow } = require('../pcnow.js');
  const P = require('../protocol.js');
  const m = new PcMedia({ key() {}, platform: 'none' });
  let times = 0, changes = 0;
  m.on('time', () => times++); m.on('change', () => changes++);
  const song = (o) => m._set({ title: 'A', artist: 'B', playing: true, duration: 200, ...o }, '');
  song({ position: 10 });
  assert.deepStrictEqual([changes, times], [1, 0]);
  assert.strictEqual(m.time().position, 10);
  song({ position: 10 }); song({ position: 10.4 });
  assert.deepStrictEqual([changes, times], [1, 0], 'the same place, or where it should be: no news');
  song({ position: 90 });
  assert.deepStrictEqual([changes, times], [1, 1], 'a seek is');
  song({ position: 60, posAge: 30.2 });
  assert.strictEqual(times, 1, 'said 30 s ago, so where it should be');
  song({ position: null });
  assert.strictEqual(m.time(), null, 'a player that doesn’t say');
  assert.deepStrictEqual(Object.keys(m.state()).sort(), ['album', 'app', 'artist', 'playing', 'title'], 'state() as before');
  const server = new EventEmitter();
  server.current = { os: P.OS.ANDROID };
  const out = [];
  server.sendToClient = (x) => out.push(x);
  const n = new PcNow({ server, key() {}, platform: 'none' });
  n.media.active = () => {};
  server.emit(`t:${P.T.PC_MEDIA_WANT}`, { on: true }, server.current);
  n.media._set({ title: 'A', playing: true, position: 12, duration: 100 }, '');
  const last = out.pop();
  assert.strictEqual(last.pos, 12); assert.strictEqual(last.dur, 100); assert.ok(last.age >= 0 && last.age < 1000);
  console.log('perf ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
